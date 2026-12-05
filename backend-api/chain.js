// Read-only view of the contracts this server is configured for (the entry of
// ../testnet/deployments.json for NETWORK). The server never asks a browser
// who it is allowed to be: what an account may read or write here is decided
// from what the Accounts and Auctions contracts say about it.
const fs = require("fs");
const path = require("path");
const { ethers } = require("ethers");
const { currentDeployment } = require("./db");

const OPEN = 2; // Auctions.TenderStatus.Open

let connection = null;

function connect() {
  if (connection) return connection;
  const deployment = currentDeployment();
  if (!deployment) throw new Error("No deployment found for this network");
  const abis = JSON.parse(
    fs.readFileSync(path.join(__dirname, "..", "project_code", "contractAbis.json"), "utf8")
  );
  const provider = new ethers.JsonRpcProvider(
    process.env.RPC_URL || deployment.rpcUrl,
    deployment.chainId,
    { staticNetwork: true }
  );
  connection = {
    deployment,
    accounts: new ethers.Contract(deployment.accountsAddress, abis.Accounts, provider),
    auctions: new ethers.Contract(deployment.auctionsAddress, abis.Auctions, provider),
  };
  return connection;
}

// Every tender, as the contract returns them. A page asks for trip records
// several times while it loads, so one answer serves the requests of the
// next few seconds.
const CACHE_MS = 3000;
let cached = { at: 0, tenders: null };

async function allTenders({ fresh = false } = {}) {
  if (!fresh && cached.tenders && Date.now() - cached.at < CACHE_MS) return cached.tenders;
  const tenders = Array.from(await connect().auctions.getAllTenders());
  cached = { at: Date.now(), tenders };
  return tenders;
}

// One tender, or null if the contract has none with this id. A tender that
// was posted a moment ago may not have reached the node that answers yet
// (public endpoints answer from several nodes): wait for it a little.
async function tenderById(tenderId, { waitMs = 0 } = {}) {
  for (const until = Date.now() + waitMs; ; ) {
    const tenders = await allTenders({ fresh: true });
    if (tenderId < tenders.length) return tenders[tenderId];
    if (Date.now() >= until) return null;
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
}

const sameAccount = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

// The ids of the tenders whose trip record this account is shown:
//
//   * the tenders it posted (the hirer wrote the record);
//   * if it is a registered provider that is not suspended: every tender that
//     can still be bid on, because a provider has to know where the trip
//     starts and what it requires to price it;
//   * if it is a registered provider: the tenders it has bid on, and the
//     tenders it won, which it has to carry out.
//
// Nobody else is shown a record: not a delivery verifier, not an
// administrator, not a provider looking at a tender it can no longer bid on.
async function tendersReadableBy(account) {
  const { accounts, auctions } = connect();
  const [tenders, isProvider, suspendedUntil] = await Promise.all([
    allTenders(),
    accounts.isAmbulance(account),
    auctions.suspendedUntil(account),
  ]);
  const now = BigInt(Math.floor(Date.now() / 1000));
  const canBid = isProvider && now >= suspendedUntil;
  const readable = new Set();
  for (const tender of tenders) {
    const details = tender.details;
    const mine = sameAccount(details.tenderPoster, account);
    const bidOrWon =
      isProvider &&
      (sameAccount(details.tenderAccepter, account) ||
        Array.from(details.bidders).some((bidder) => sameAccount(bidder, account)));
    const biddable = canBid && Number(tender.status) === OPEN && now < details.auctionDate;
    if (mine || bidOrWon || biddable) readable.add(Number(tender.tenderId));
  }
  return readable;
}

module.exports = { connect, allTenders, tenderById, tendersReadableBy, sameAccount };
