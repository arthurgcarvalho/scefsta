// Carries a deployment's data over to a redeployed pair of contracts.
//
// The contracts have no import function, and should not have one: an
// administrator able to write tenders, bids and winners into the contract
// could write any history it liked. So the data are carried over the only way
// the contract allows, by doing it all again: every account is registered
// again, and every tender is posted again by its hirer, bid on by the same
// providers in the same order with the same amounts, awarded, and delivered,
// reclaimed, retracted or left open as it was.
//
//   node migrate.js <net> snapshot [--db <old database>]
//       BEFORE redeploying: reads the contracts in deployments.json (tenders,
//       bids, registered accounts, reveal policy and records) into
//       migration/<net>.json, and writes migration/<net>-e2e-trips.json.
//   node deploy.js <net>
//   node migrate.js <net> database --db <old database>
//       starts the new backend database with the users of the old one
//   node e2e.js <net> migration/<net>-e2e-trips.json
//       the first five tenders of every deployment are an e2e run; running it
//       again re-creates them (and tests the new contracts)
//   node migrate.js <net> replay [--db <old database>] [--tenders <n>]
//       registers the accounts and replays tenders 5, 6, ... in order, so that
//       every tender keeps its id. If it is interrupted, run it again soon:
//       it picks up the tenders it was on, as long as their bidding and
//       reveal periods have not run out in the meantime. With --tenders, it
//       stops after that many more tenders (a network where the deployer
//       cannot pay for all of them at once); the next run carries on.
//       Before a group of tenders is posted, each account that sends in it is
//       given what it needs from the deployer, or nothing is posted.
//   node migrate.js <net> database --db <old database>
//       adds the trip records and the bidders' sealed-bid nonces
//   node migrate.js <net> verify
//       compares the new contracts with the snapshot
//
// What cannot be carried over: the times (a replayed tender has the dates of
// its replay, except that a tender still open keeps its deadlines) and
// whatever the old contract held about the trip in the clear, which the new
// one does not hold at all. Each replayed tender carries a commitment to its
// old trip record (pick-up address and level of care), sealed with the
// record's old nonce where it had one; the record goes to the backend
// database (trip-record.js).
//
// "snapshot" reads the contracts of the morning of 3 December 2026: level of
// care on chain, pick-up address in the old backend database behind a
// commitment, which is why it needs --db. A snapshot taken earlier, of the
// contracts of 12 November 2026 (address and a severity on chain), is
// replayed as it is; its severities become levels of care (LEVEL_OF_CARE_FOR).
//
// A sealed bid that was never opened is copied as it is: a commitment covers
// the tender id and the bidder, not the contract, so on the new contract it
// can still be opened by whoever holds its nonce, and by nobody else.
const fs = require("fs");
const path = require("path");
const { DatabaseSync } = require("node:sqlite");
const {
  JsonRpcProvider,
  Wallet,
  Contract,
  ZeroAddress,
  getAddress,
  formatEther,
  AbiCoder,
  keccak256,
} = require("ethers");
const { getNetwork, feeOverrides } = require("./networks");
const { loadAccounts } = require("./accounts");
const { compile } = require("./compile");
const { commitmentOf, sealedBid, nonceToHex } = require("./sealed-bid");
const { newTrip, journaledTrips, tripCommitmentOf, LEVELS_OF_CARE } = require("./trip-record");
const { syncDatabase } = require("./sync-db");

const DIR = path.join(__dirname, "migration");
const STATUS = ["Closed", "InProgress", "Open", "Retracted", "Reclaimed", "Unawarded"];
const E2E_TENDERS = 5;

// The Auctions contract deployed on the morning of 2026-12-03, whose tenders
// held the level of care in the clear next to a commitment to the pick-up
// address alone
const OLD_AUCTIONS_ABI = [
  `function getAllTenders() view returns (tuple(
     tuple(address tenderPoster, address tenderAccepter, uint256 postDate, uint256 auctionDate,
           uint256 revealDate, uint256 dueDate, uint256 deliveryDate, uint8 levelOfCare,
           bytes32 tripCommitment, address[] allowedHospitals, uint256 maxBid,
           address[] bidders, uint256 finalBid) details,
     uint8 status, uint256 tenderId)[])`,
  "function bids(uint256, address) view returns (bytes32 commitment, uint248 amount, bool revealed)",
  "function getFailedReveals(address) view returns (uint256[])",
  "function suspendedUntil(address) view returns (uint256)",
  "function failedRevealLimit() view returns (uint256)",
  "function failedRevealWindow() view returns (uint256)",
  "function suspensionPeriod() view returns (uint256)",
];

// that contract's commitment: keccak256(abi.encode(street, city, state, zipCode, nonce))
const oldTripCommitmentOf = (place, nonce) =>
  keccak256(
    AbiCoder.defaultAbiCoder().encode(
      ["string", "string", "string", "string", "uint256"],
      [place.address, place.city, place.state, String(place.zipcode), nonce]
    )
  );

// The tenders of 2026-11-12 said how severe the patient's condition was; a
// trip record says which level of care the trip requires. The more severe,
// the higher.
const LEVEL_OF_CARE_FOR = { Low: 1, Medium: 2, High: 3, Critical: 4 }; // anything else: 0
const levelOfCareFor = (severity) => LEVEL_OF_CARE_FOR[severity] || 0;
// the level of care of a tender in a snapshot, of either kind
const levelOf = (old) => (old.levelOfCare === undefined ? levelOfCareFor(old.severity) : old.levelOfCare);

// How fast a network takes transactions decides how long the replayed
// auctions have to stay open: all the bids of a wave of tenders have to be in
// before its bidding periods end, one bidder position at a time.
//   wave       tenders replayed together
//   chunkTime  seconds for one account's chunk of transactions to be mined
//   margin     seconds to spare in a bidding period
//   reveal     length of the reveal periods, in seconds
//   delivery   shortest delivery time of a tender that is delivered on time
// On Amoy the scripts send only while the base fee is near its floor (see
// networks.js), and on some days the blocks are full, and the fee several
// times that, for six or seven minutes in every fifteen: each period there is
// long enough to sit one such stretch out.
const PACE = {
  sepolia: { wave: 16, chunkTime: 30, margin: 150, reveal: 270, delivery: 900, poll: 4000 },
  amoy: { wave: 8, chunkTime: 8, margin: 900, reveal: 900, delivery: 1800, poll: 1500 },
  fuji: { wave: 32, chunkTime: 8, margin: 90, reveal: 150, delivery: 900, poll: 1500 },
};
// Gas of each call, rounded up, to work out what a wave costs an account
// before any of it is sent (the calls are sent with 1.3 times their estimate
// as the limit, and the node wants limit × highest fee offered in the account)
const GAS = {
  postTender: 420000n,
  secretBid: 140000n,
  revealBid: 105000n,
  determineWinner: 110000n, // every bid revealed
  determineWinnerFailedReveal: 220000n, // per bid left sealed, on top
  verifyDelivery: 135000n,
  reclaimTender: 70000n,
  retractTender: 62000n,
  registration: 120000n,
  transfer: 21000n,
};
const SHORT_DELIVERY = 30; // seconds: tenders that end up overdue
const CHUNK = 16; // transactions one account has waiting at a time

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const lower = (address) => address.toLowerCase();
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const snapshotFile = (name) => path.join(DIR, `${name}.json`);
const tripsFile = (name) => path.join(DIR, `${name}-e2e-trips.json`);
const stateFile = (name) => path.join(DIR, `${name}-replay.json`);
const option = (flag) => {
  const index = process.argv.indexOf(flag);
  return index > 0 ? process.argv[index + 1] : undefined;
};

function connect(net) {
  return new JsonRpcProvider(net.rpcUrl, net.chainId, { staticNetwork: true, batchMaxCount: 20 });
}

// Several attempts, over about two minutes: a public endpoint drops a request
// now and then, limits a busy client for a while, and can answer from a node
// that has not seen the latest block yet.
async function retry(call, attempts = 12) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await call();
    } catch (error) {
      if (attempt >= attempts) throw error;
      await sleep(Math.min(1500 * attempt, 15000));
    }
  }
}

// every account this machine has the key of, by address
function keyring() {
  const stored = loadAccounts();
  const keys = {};
  const names = {};
  const add = (name, account) => {
    if (!account) return;
    keys[lower(account.address)] = account.privateKey;
    names[lower(account.address)] = name;
  };
  for (const [role, account] of Object.entries(stored.roles || {})) add(role, account);
  if (stored.bench) {
    add("bench.hirer", stored.bench.hirer);
    add("bench.verifier", stored.bench.verifier);
    (stored.bench.providers || []).forEach((account, i) => add(`bench.p${i + 1}`, account));
  }
  return { stored, keys, names };
}

// sealed-bid nonces the old backend database holds, by "tender id/bidder"
function knownNonces(dbFile) {
  const known = {};
  if (!dbFile) return known;
  const db = new DatabaseSync(dbFile, { readOnly: true });
  // (databases of before 2026-12-04 keep a bid under its tender's id + 1)
  const tender = hasColumn(db, "Salts", "tenderId") ? "tenderId" : "patientId - 1";
  for (const row of db.prepare(`SELECT walletId, ${tender} AS tender, saltVal, bidVal FROM Salts`).all()) {
    known[`${row.tender}/${lower(row.walletId)}`] = { bid: BigInt(row.bidVal), nonce: BigInt(row.saltVal) };
  }
  db.close();
  return known;
}

const hasColumn = (db, table, column, schema = "main") =>
  db.prepare(`PRAGMA ${schema}.table_info(${table})`).all().some((c) => c.name === column);

// The trip records behind the commitments of the contract of 2026-12-03, by
// commitment: from the backend database of that contract (tenders posted
// through the Dapp are nowhere else) and from the journal the scripts kept.
function oldTripRecords(dbFile, networkName, auctionsAddress) {
  const records = new Map();
  for (const [commitment, record] of journaledTrips(networkName, auctionsAddress)) {
    records.set(commitment, { place: record.place, nonce: record.nonce });
  }
  if (dbFile) {
    const db = new DatabaseSync(dbFile, { readOnly: true });
    const rows = db
      .prepare("SELECT address, city, state, zipcode, tripNonce, tripCommitment FROM Patients WHERE tripNonce IS NOT NULL")
      .all();
    for (const row of rows) {
      records.set(lower(row.tripCommitment), {
        place: { address: row.address, city: row.city, state: row.state, zipcode: String(row.zipcode) },
        nonce: row.tripNonce,
      });
    }
    db.close();
  }
  return records;
}

// ---------------------------------------------------------------- snapshot

async function snapshot(net) {
  const deployment = readJson(path.join(__dirname, "deployments.json"))[net.name];
  const provider = connect(net);
  const artifacts = compile();
  const auctions = new Contract(deployment.auctionsAddress, OLD_AUCTIONS_ABI, provider);
  const accounts = new Contract(deployment.accountsAddress, artifacts.Accounts.abi, provider);
  const { stored, names } = keyring();

  const block = await provider.getBlock("latest");
  const raw = await auctions.getAllTenders({ blockTag: block.number });
  const oldRecords = oldTripRecords(option("--db"), net.name, deployment.auctionsAddress);
  const tenders = [];
  for (const tender of raw) {
    const d = tender.details;
    // the pick-up address is not on chain: it is taken from the record that
    // opens the tender's commitment, and only if it does open it
    const record = oldRecords.get(lower(d.tripCommitment));
    const opens = !!record && oldTripCommitmentOf(record.place, record.nonce) === d.tripCommitment;
    const bids = [];
    for (const bidder of d.bidders) {
      const bid = await retry(() => auctions.bids(tender.tenderId, bidder, { blockTag: block.number }));
      bids.push({ bidder, commitment: bid.commitment, amount: String(bid.amount), revealed: bid.revealed });
    }
    tenders.push({
      id: Number(tender.tenderId),
      status: STATUS[Number(tender.status)],
      poster: d.tenderPoster,
      accepter: d.tenderAccepter,
      postDate: Number(d.postDate),
      auctionDate: Number(d.auctionDate),
      revealDate: Number(d.revealDate),
      dueDate: Number(d.dueDate),
      deliveryDate: Number(d.deliveryDate),
      place: opens ? record.place : null,
      nonce: opens ? record.nonce : null,
      levelOfCare: Number(d.levelOfCare),
      allowedHospitals: [...d.allowedHospitals],
      maxBid: String(d.maxBid),
      finalBid: String(d.finalBid),
      bids,
    });
  }

  // every address that could hold a role: the ones in accounts.json, the ones
  // the tenders name, and the users of the old backend database
  const candidates = new Set([deployment.deployer, ...Object.keys(names)].map(lower));
  for (const tender of tenders) {
    for (const address of [tender.poster, ...tender.allowedHospitals, ...tender.bids.map((b) => b.bidder)]) {
      candidates.add(lower(address));
    }
  }
  const dbFile = option("--db");
  if (dbFile) {
    const db = new DatabaseSync(dbFile, { readOnly: true });
    for (const row of db.prepare("SELECT walletId FROM Users").all()) candidates.add(lower(row.walletId));
    db.close();
  }
  const registered = {};
  const records = {};
  for (const address of candidates) {
    const at = { blockTag: block.number };
    const [admin, initiator, ambulance, hospital, failed, until] = await retry(() =>
      Promise.all([
        accounts.isAdmin(address, at),
        accounts.isInitiator(address, at),
        accounts.isAmbulance(address, at),
        accounts.isHospital(address, at),
        auctions.getFailedReveals(address, at),
        auctions.suspendedUntil(address, at),
      ])
    );
    if (admin || initiator || ambulance || hospital) {
      registered[getAddress(address)] = { admin, initiator, ambulance, hospital };
    }
    if (failed.length > 0 || until > 0n) {
      records[getAddress(address)] = { failedReveals: failed.map(Number), suspendedUntil: Number(until) };
    }
  }

  const at = { blockTag: block.number };
  const policy = (
    await Promise.all([auctions.failedRevealLimit(at), auctions.failedRevealWindow(at), auctions.suspensionPeriod(at)])
  ).map(String);

  // The first five tenders of a deployment are an e2e run (A to E, in that
  // order) if they ended the way that run ends
  const first = tenders.slice(0, E2E_TENDERS);
  const late = (t) => t.deliveryDate > t.dueDate;
  const isE2e =
    first.length === E2E_TENDERS &&
    first.every((t) => lower(t.poster) === lower(stored.roles.initiator.address)) &&
    first[0].status === "Closed" && !late(first[0]) &&
    first[1].status === "Reclaimed" &&
    first[2].status === "Retracted" &&
    first[3].status === "Closed" && late(first[3]) &&
    first[4].status === "Unawarded";

  const result = {
    network: net.name,
    takenAt: new Date(block.timestamp * 1000).toISOString(),
    block: block.number,
    accountsAddress: deployment.accountsAddress,
    auctionsAddress: deployment.auctionsAddress,
    deployer: deployment.deployer,
    policy,
    firstFiveAreE2e: isE2e,
    registered,
    records,
    tenders,
  };
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(snapshotFile(net.name), JSON.stringify(result, null, 1) + "\n");
  if (isE2e) {
    fs.writeFileSync(
      tripsFile(net.name),
      JSON.stringify(first.map((t) => ({ place: t.place, levelOfCare: levelOf(t) })), null, 1) + "\n"
    );
  }

  const count = (list, key) => {
    const counts = {};
    for (const item of list) counts[key(item)] = (counts[key(item)] || 0) + 1;
    return Object.entries(counts).map(([k, n]) => `${k} ${n}`).join(", ");
  };
  const name = (address) => names[lower(address)] || (lower(address) === lower(deployment.deployer) ? "superAdmin" : address.slice(0, 10));
  console.log(`${net.label}: Auctions ${deployment.auctionsAddress} at block ${block.number} (${result.takenAt})`);
  console.log(`  ${tenders.length} tenders: ${count(tenders, (t) => t.status)}`);
  console.log(`  posted by: ${count(tenders, (t) => name(t.poster))}`);
  console.log(`  bids: ${tenders.reduce((n, t) => n + t.bids.length, 0)}, of which revealed ${tenders.reduce((n, t) => n + t.bids.filter((b) => b.revealed).length, 0)}; most on one tender: ${Math.max(0, ...tenders.map((t) => t.bids.length))}`);
  console.log(`  levels of care: ${count(tenders, (t) => LEVELS_OF_CARE[t.levelOfCare])}`);
  const unopened = tenders.filter((t) => !t.place).map((t) => t.id);
  console.log(
    unopened.length === 0
      ? `  trip records: every tender's commitment is opened by a record of ${option("--db") ? path.basename(option("--db")) : "the journal"}`
      : `  ✗ NO TRIP RECORD opens the commitment of tender(s) ${unopened.join(", ")}: they cannot be replayed`
  );
  console.log(`  registered accounts: ${Object.entries(registered).map(([a, r]) => `${name(a)}[${Object.keys(r).filter((k) => r[k]).join("+")}]`).join(" ")}`);
  console.log(`  reveal policy: ${policy.join(" / ")}; records: ${Object.entries(records).map(([a, r]) => `${name(a)} ${r.failedReveals.length} failed${r.suspendedUntil ? ", suspended once" : ""}`).join("; ") || "none"}`);
  console.log(`  first five tenders are an e2e run: ${isE2e}`);
  for (const t of tenders.filter((t) => t.status === "Open" || t.status === "InProgress")) {
    const day = (seconds) => new Date(seconds * 1000).toISOString().slice(0, 16);
    console.log(`  #${t.id} ${t.status}: bidding until ${day(t.auctionDate)}, reveal until ${day(t.revealDate)}, due ${day(t.dueDate)}; bids ${t.bids.map((b) => name(b.bidder) + (b.revealed ? "*" : "")).join(",") || "none"}`);
  }
  console.log(`Saved ${path.relative(__dirname, snapshotFile(net.name))}`);
}

// ------------------------------------------------------------------ replay

// The newest block in which this run saw one of its transactions mined. A
// public endpoint answers from several nodes, and the one that takes the next
// request may not have that block yet: state read from it would be the state
// before the transaction. Reads that decide what to send next name a block
// that is not older (see allTenders in replay).
let minedUpTo = 0;

// One account's transactions, numbered by this script rather than by the
// node, so that a batch sent together is mined in the order it was built in.
class Sender {
  constructor(privateKey, net, provider, label) {
    this.wallet = new Wallet(privateKey, provider);
    this.net = net;
    this.provider = provider;
    this.label = label;
    this.nonce = null;
  }

  get address() {
    return this.wallet.address;
  }

  // Sends the calls ([contract, method, args, overrides] each) in order and
  // waits until all are mined. A call that cannot be made stops the script
  // before anything of its chunk is sent.
  async batch(calls, what) {
    for (let start = 0; start < calls.length; start += CHUNK) {
      const chunk = calls.slice(start, start + CHUNK);
      if (this.nonce === null) {
        this.nonce = await retry(() => this.provider.getTransactionCount(this.address, "pending"));
      }
      const price = await retry(() => feeOverrides(this.net, this.provider));
      // The gas of each call is estimated against the latest block, where the
      // other calls of the chunk have not happened yet; they are independent
      // of one another (different tenders), so that changes nothing.
      const prepared = await Promise.all(
        chunk.map(async ([contract, method, args, overrides = {}]) => {
          const connected = contract.connect(this.wallet);
          const gas = await retry(() => connected[method].estimateGas(...args, overrides));
          return { connected, method, args, overrides, gasLimit: (gas * 13n) / 10n };
        })
      );
      const first = this.nonce;
      this.nonce += chunk.length;
      const sent = await Promise.all(
        prepared.map(({ connected, method, args, overrides, gasLimit }, i) =>
          retry(async () => {
            try {
              return await connected[method](...args, { ...overrides, ...price, gasLimit, nonce: first + i });
            } catch (error) {
              // the node may have taken the transaction although the request failed
              if (/already known|nonce too low|replacement/i.test(String(error.message))) {
                if ((await this.provider.getTransactionCount(this.address, "pending")) > first + i) return null;
              }
              throw error;
            }
          })
        )
      );
      for (let i = 0; i < sent.length; i++) {
        if (sent[i]) {
          const receipt = await retry(() => sent[i].wait(1, 900000));
          if (receipt.status !== 1) throw new Error(this.label + ": " + prepared[i].method + " failed (" + sent[i].hash + ")");
          minedUpTo = Math.max(minedUpTo, receipt.blockNumber);
        } else {
          while ((await retry(() => this.provider.getTransactionCount(this.address, "latest"))) <= first + i) await sleep(2000);
          minedUpTo = Math.max(minedUpTo, await retry(() => this.provider.getBlockNumber()));
        }
      }
    }
    if (what && calls.length) console.log("    " + this.label + ": " + calls.length + " × " + what);
  }

  // Sends the network's currency to an account and waits until it is there.
  async transfer(to, value) {
    if (this.nonce === null) {
      this.nonce = await retry(() => this.provider.getTransactionCount(this.address, "pending"));
    }
    const price = await retry(() => feeOverrides(this.net, this.provider));
    const tx = await this.wallet.sendTransaction({ to, value, ...price, gasLimit: GAS.transfer, nonce: this.nonce });
    this.nonce++;
    const receipt = await retry(() => tx.wait(1, 900000));
    if (receipt.status !== 1) throw new Error(this.label + ": transfer failed (" + tx.hash + ")");
    minedUpTo = Math.max(minedUpTo, receipt.blockNumber);
  }
}

// each sender's batch, all senders at once
const sendAll = (sender, callsBySender, what) =>
  Promise.all(Object.entries(callsBySender).map(([address, calls]) => sender(address).batch(calls, what)));

async function replay(net) {
  const pace = PACE[net.name];
  const snap = readJson(snapshotFile(net.name));
  const deployment = readJson(path.join(__dirname, "deployments.json"))[net.name];
  if (lower(deployment.auctionsAddress) === lower(snap.auctionsAddress)) {
    throw new Error('deployments.json still names the old contracts; run "node deploy.js ' + net.name + '" first');
  }
  const provider = connect(net);
  provider.pollingInterval = pace.poll;
  const artifacts = compile();
  const auctions = new Contract(deployment.auctionsAddress, artifacts.Auctions.abi, provider);
  const accounts = new Contract(deployment.accountsAddress, artifacts.Accounts.abi, provider);
  const { stored, keys, names } = keyring();
  const nonces = knownNonces(option("--db"));
  const name = (address) => names[lower(address)] || address.slice(0, 10);

  const senders = {};
  const sender = (address) => {
    const key = lower(address);
    if (!keys[key]) throw new Error("No key for " + address);
    return (senders[key] = senders[key] || new Sender(keys[key], net, provider, name(address)));
  };
  const admin = new Sender(stored.deployers[net.name].privateKey, net, provider, "superAdmin");
  const chainTime = async () => (await retry(() => provider.getBlock("latest"))).timestamp;
  const waitUntil = async (timestamp, label) => {
    let announced = false;
    for (;;) {
      const time = await chainTime();
      if (time > timestamp) return;
      if (!announced) console.log("    … " + (timestamp - time) + "s until " + label);
      announced = true;
      await sleep(Math.min(Math.max(timestamp - time, 1) * 1000, 15000));
    }
  };
  // a node that does not have the block yet refuses, and the call is repeated
  // (a plain array: the list ethers returns throws when asked for a tender
  // beyond its end, and after a partial replay the snapshot has such tenders)
  const allTenders = () =>
    retry(async () => Array.from(await auctions.getAllTenders({ blockTag: Math.max(minedUpTo, await provider.getBlockNumber()) })), 20);
  const statusOf = (tender) => STATUS[Number(tender.status)];
  const isLate = (old) => old.deliveryDate > old.dueDate;
  // an open tender whose bidding period is still running is left to run
  const farAhead = (date, time) => date > time + 1800;
  // the facility that confirms a delivery: one this machine has the key of
  const facilityOf = (old) => {
    const allowed = old.allowedHospitals.find((hospital) => keys[lower(hospital)]);
    if (!allowed) throw new Error("No key for a facility allowed on tender " + old.id);
    return lower(allowed);
  };
  // Ends awarded tenders (snapshot entries, in progress on the new contract)
  // the way they ended before: a delivery confirmed in time, a late one, or
  // the payment reclaimed.
  const settle = async (list, current) => {
    const delivery = (old) => [auctions, "verifyDelivery", [old.id]];
    await sendAll(sender, groupBy(list.filter((old) => old.status === "Closed" && !isLate(old)), facilityOf, delivery), "delivery confirmed");
    const overdue = list.filter((old) => old.status === "Reclaimed" || (old.status === "Closed" && isLate(old)));
    if (overdue.length === 0) return;
    await waitUntil(Math.max(...overdue.map((old) => Number(current[old.id].details.dueDate))), "the short deliveries are overdue");
    await sendAll(sender, groupBy(overdue.filter((old) => old.status === "Closed"), facilityOf, delivery), "late delivery confirmed");
    await sendAll(
      sender,
      groupBy(overdue.filter((old) => old.status === "Reclaimed"), (old) => lower(old.poster), (old) => [auctions, "reclaimTender", [old.id]]),
      "payment reclaimed"
    );
  };

  console.log(net.label + ": replaying the " + snap.tenders.length + " tenders of " + snap.auctionsAddress + " on " + deployment.auctionsAddress);

  // 1. the registered accounts
  const roleCalls = [];
  for (const [address, roles] of Object.entries(snap.registered)) {
    if (lower(address) === lower(snap.deployer)) continue; // the superAdmin of both
    for (const [role, isRole, add] of [
      ["admin", "isAdmin", "addAdmin"],
      ["initiator", "isInitiator", "addInitiator"],
      ["ambulance", "isAmbulance", "addAmbulance"],
      ["hospital", "isHospital", "addHospital"],
    ]) {
      if (roles[role] && !(await retry(() => accounts[isRole](address)))) roleCalls.push([accounts, add, [address]]);
    }
  }
  await admin.batch(roleCalls, "account registered");

  // The wave of tenders being replayed is kept in a file, with the nonces of
  // its sealed bids, so that an interrupted run can be picked up where the
  // chain shows it stopped.
  const file = stateFile(net.name);
  let state = fs.existsSync(file) ? readJson(file) : {};
  if (lower(state.auctionsAddress || "") !== lower(deployment.auctionsAddress)) state = { auctionsAddress: deployment.auctionsAddress, wave: null };
  const save = () => fs.writeFileSync(file, JSON.stringify(state, null, 1) + "\n");
  let resumed = !!state.wave;

  // 2. no provider is to be suspended half-way for the failed reveals being
  // replayed: the limit is out of reach until the end
  const policy = async () =>
    (await retry(() => Promise.all([auctions.failedRevealLimit(), auctions.failedRevealWindow(), auctions.suspensionPeriod()]))).map(String);
  const RELAXED = ["1000000", snap.policy[1], snap.policy[2]];
  let tenders = await allTenders();
  if (snap.firstFiveAreE2e && tenders.length < Math.min(E2E_TENDERS, snap.tenders.length)) {
    throw new Error('Run "node e2e.js ' + net.name + " " + path.relative(__dirname, tripsFile(net.name)) + '" first: it re-creates tenders 0 to 4');
  }
  if ((state.wave || tenders.length < snap.tenders.length) && (await policy()).join() !== RELAXED.join()) {
    await admin.batch([[auctions, "setRevealPolicy", RELAXED]], "reveal policy relaxed for the replay");
  }

  // What a wave costs each account that sends in it, at the highest fee the
  // script offers. The deployer gives every account that holds less the
  // difference; if it cannot, the script stops here, before any tender of
  // the wave exists (a tender whose bidders ran out of gas money half-way
  // would end differently than it did, and keep its id).
  const fundWave = async (list) => {
    const price = await retry(() => feeOverrides(net, provider));
    const data = price.maxFeePerGas ? null : await retry(() => provider.getFeeData());
    const fee = price.maxFeePerGas ?? data.maxFeePerGas ?? data.gasPrice;
    const gas = {};
    const value = {};
    const add = (address, amount) => (gas[lower(address)] = (gas[lower(address)] || 0n) + amount);
    for (const o of list) {
      add(o.poster, GAS.postTender + (o.status === "Retracted" ? GAS.retractTender : 0n) + (o.status === "Reclaimed" ? GAS.reclaimTender : 0n));
      value[lower(o.poster)] = (value[lower(o.poster)] || 0n) + BigInt(o.maxBid);
      for (const bid of o.bids) add(bid.bidder, GAS.secretBid + (bid.revealed ? GAS.revealBid : 0n));
      if (o.status === "Retracted" || o.status === "Open") continue;
      add(admin.address, GAS.determineWinner + BigInt(o.bids.filter((bid) => !bid.revealed).length) * GAS.determineWinnerFailedReveal);
      if (o.status === "Closed") add(facilityOf(o), GAS.verifyDelivery);
    }
    const need = (address) => ((gas[address] || 0n) * 13n * fee) / 10n + (value[address] || 0n);
    const short = [];
    for (const address of Object.keys(gas)) {
      if (address === lower(admin.address)) continue;
      const balance = await retry(() => provider.getBalance(address));
      if (balance < need(address)) short.push([address, need(address) - balance]);
    }
    const handedOut = short.reduce((sum, [, amount]) => sum + amount, 0n);
    // the deployer's own calls, the transfers, and the reveal policy at the end
    const own = need(lower(admin.address)) + (BigInt(short.length) * GAS.transfer + GAS.registration) * fee;
    const held = await retry(() => provider.getBalance(admin.address));
    if (held < handedOut + own) {
      throw new Error(
        `The deployer holds ${formatEther(held)} ${net.currency}; tenders ${list[0].id} to ${list[list.length - 1].id} need ` +
          `${formatEther(handedOut + own)} there. None of them was posted.`
      );
    }
    for (const [address, amount] of short) {
      await admin.transfer(address, amount);
      console.log("    " + name(address) + ": given " + formatEther(amount) + " " + net.currency + " for its transactions");
    }
  };

  // 3. the tenders, a wave at a time
  const limit = option("--tenders") === undefined ? Infinity : Number(option("--tenders"));
  // (0: no more tenders, only finish what is there and compare)
  if (!(limit >= 0)) throw new Error("--tenders takes the number of tenders to replay in this run");
  let taken = 0;
  for (;;) {
    tenders = await allTenders();
    if (!state.wave) {
      if (tenders.length >= snap.tenders.length) break;
      const next = snap.tenders.slice(tenders.length, tenders.length + Math.min(pace.wave, limit - taken));
      if (next.length === 0) break;
      console.log("\n  tenders " + next[0].id + " to " + next[next.length - 1].id + ": gas money");
      await fundWave(next);
      taken += next.length;
      state.wave = next.map((old) => {
        if (!old.place) throw new Error("The snapshot has no trip record for tender " + old.id);
        // the same record, sealed with the nonce it had (a tender of 2026-11-12,
        // whose address was in the clear, had none and gets a fresh one)
        const trip = newTrip(net.name, deployment.auctionsAddress, old.place, levelOf(old), { tenderId: old.id }, old.nonce || null);
        const bids = old.bids.map((bid) => {
          const known = nonces[old.id + "/" + lower(bid.bidder)];
          if (known && commitmentOf(old.id, bid.bidder, known.bid, known.nonce) === bid.commitment) {
            return { ...bid, nonce: nonceToHex(known.nonce) }; // the bid as it was
          }
          if (!bid.revealed) return { ...bid, nonce: null }; // copied sealed
          const sealed = sealedBid(old.id, bid.bidder, BigInt(bid.amount));
          return { ...bid, commitment: sealed.commitment, nonce: nonceToHex(sealed.nonce) };
        });
        return { id: old.id, commitment: trip.commitment, bids };
      });
      save();
    }
    const wave = state.wave;
    const old = (w) => snap.tenders[w.id];
    console.log("\n  tenders " + wave[0].id + " to " + wave[wave.length - 1].id + (resumed ? " (picked up again)" : ""));
    const rounds = Math.max(0, ...wave.map((w) => w.bids.length));

    // posts: consecutive tenders of one hirer go out together, in order
    const unposted = wave.filter((w) => w.id >= tenders.length);
    if (unposted.length > 0) {
      if (unposted[0].id !== tenders.length) throw new Error("The new contract has " + tenders.length + " tenders; tender " + unposted[0].id + " cannot be next");
      const now = await chainTime();
      // long enough for the posts and for one round of bids per bidder position
      const bidding = Math.ceil(wave.length / CHUNK) * pace.chunkTime * (rounds + 1) + pace.margin;
      const args = (w) => {
        const o = old(w);
        const biddingTime = o.status === "Open" && farAhead(o.auctionDate, now) ? o.auctionDate - now : bidding;
        const closes = now + biddingTime;
        // an open tender keeps its reveal deadline if that is still ahead
        const revealTime = o.status === "Open" && o.revealDate > closes + pace.reveal ? o.revealDate - closes : pace.reveal;
        const revealed = closes + revealTime;
        let deliveryTime = Math.max(o.dueDate - o.revealDate, pace.delivery);
        if (o.status === "Reclaimed" || (o.status === "Closed" && isLate(o))) {
          deliveryTime = SHORT_DELIVERY; // has to be overdue before it can end as it did
        } else if (o.status === "Open" || o.status === "InProgress") {
          // the same due date if it is still ahead, otherwise overdue as it was
          deliveryTime = o.dueDate > revealed + 900 ? o.dueDate - revealed : SHORT_DELIVERY;
        }
        return [biddingTime, revealTime, deliveryTime, w.commitment, o.allowedHospitals];
      };
      for (let start = 0; start < unposted.length; ) {
        let end = start;
        while (end < unposted.length && lower(old(unposted[end]).poster) === lower(old(unposted[start]).poster)) end++;
        await sender(old(unposted[start]).poster).batch(
          unposted.slice(start, end).map((w) => [auctions, "postTender", args(w), { value: BigInt(old(w).maxBid) }]),
          "tender posted"
        );
        start = end;
      }
      const last = wave[wave.length - 1].id;
      for (let attempt = 0; attempt < 30; attempt++) {
        tenders = await allTenders();
        if (tenders.length > last) break;
        await sleep(pace.poll);
      }
    }
    for (const w of wave) {
      if (!tenders[w.id] || tenders[w.id].details.tripCommitment !== w.commitment) {
        throw new Error("Tender " + w.id + " did not get its id on the new contract");
      }
    }
    const date = (w, field) => Number(tenders[w.id].details[field]);

    // sealed bids, one bidder position at a time, so that each tender lists
    // its bidders in the original order
    let placed = 0;
    for (let position = 0; position < rounds; position++) {
      const calls = {};
      for (const w of wave) {
        const bid = w.bids[position];
        if (!bid || position < tenders[w.id].details.bidders.length || statusOf(tenders[w.id]) !== "Open") continue;
        (calls[lower(bid.bidder)] = calls[lower(bid.bidder)] || []).push([auctions, "secretBid", [w.id, bid.commitment]]);
        placed++;
      }
      await sendAll(sender, calls);
    }
    if (placed) console.log("    " + placed + " sealed bids placed");
    tenders = await allTenders();
    for (const w of wave) {
      const listed = [...tenders[w.id].details.bidders].map(lower).join();
      if (listed !== w.bids.map((bid) => lower(bid.bidder)).join()) {
        throw new Error("Tender " + w.id + " does not list its bidders as before; bidding may have closed before all bids were in");
      }
    }

    // retractions, while bidding is open
    await sendAll(
      sender,
      groupBy(
        wave.filter((w) => old(w).status === "Retracted" && statusOf(tenders[w.id]) === "Open"),
        (w) => lower(old(w).poster),
        (w) => [auctions, "retractTender", [w.id]]
      ),
      "tender retracted"
    );

    // reveals, for the tenders whose bidding period ends within this run
    let time = await chainTime();
    const settled = wave.filter((w) => old(w).status !== "Retracted" && !farAhead(date(w, "auctionDate"), time));
    if (settled.length > 0) {
      await waitUntil(Math.max(...settled.map((w) => date(w, "auctionDate"))), "the bidding periods end");
      const calls = {};
      let revealing = 0;
      for (const w of settled) {
        if (statusOf(tenders[w.id]) !== "Open") continue;
        for (const bid of w.bids) {
          if (!bid.revealed) continue;
          if (resumed && (await retry(() => auctions.bids(w.id, bid.bidder))).revealed) continue;
          (calls[lower(bid.bidder)] = calls[lower(bid.bidder)] || []).push([auctions, "revealBid", [w.id, BigInt(bid.amount), BigInt(bid.nonce)]]);
          revealing++;
        }
      }
      await sendAll(sender, calls);
      if (revealing) console.log("    " + revealing + " bids revealed");
    }

    // winners, for every tender that had its winner determined
    const determined = settled.filter((w) => old(w).status !== "Open");
    if (determined.length > 0) {
      await waitUntil(Math.max(...determined.map((w) => date(w, "revealDate"))), "the reveal periods end");
      tenders = await allTenders();
      await admin.batch(
        determined.filter((w) => statusOf(tenders[w.id]) === "Open").map((w) => [auctions, "determineWinner", [w.id]]),
        "winner determined"
      );
      tenders = await allTenders();
      // deliveries and reclaimed payments
      await settle(determined.map(old).filter((o) => statusOf(tenders[o.id]) === "InProgress"), tenders);
    }

    tenders = await allTenders();
    for (const w of wave) {
      if (statusOf(tenders[w.id]) !== old(w).status) console.log("    ✗ tender " + w.id + " is " + statusOf(tenders[w.id]) + ", was " + old(w).status);
    }
    state.wave = null;
    save();
    resumed = false;
  }

  // 4. anything a wave did not get to, on a run that was interrupted or that
  // read the chain a block too early: winners not yet determined (the reveals
  // are in), deliveries not yet confirmed, payments not yet reclaimed
  tenders = await allTenders();
  const time = await chainTime();
  const undetermined = snap.tenders.filter(
    (o) => tenders[o.id] && statusOf(tenders[o.id]) === "Open" && !["Open", "Retracted"].includes(o.status) && Number(tenders[o.id].details.revealDate) < time
  );
  if (undetermined.length > 0) {
    console.log("\n  winner still to determine: tenders " + undetermined.map((o) => o.id).join(", "));
    await admin.batch(undetermined.map((o) => [auctions, "determineWinner", [o.id]]), "winner determined");
    tenders = await allTenders();
  }
  const unfinished = snap.tenders.filter(
    (o) => tenders[o.id] && statusOf(tenders[o.id]) === "InProgress" && (o.status === "Closed" || o.status === "Reclaimed")
  );
  if (unfinished.length > 0) {
    console.log("\n  awarded and still to end as before: tenders " + unfinished.map((o) => o.id).join(", "));
    await settle(unfinished, tenders);
  }

  // 5. the reveal policy the old contract had
  if ((await policy()).join() !== snap.policy.join()) {
    await admin.batch([[auctions, "setRevealPolicy", snap.policy]], "reveal policy set to " + snap.policy.join(" / "));
  }
  tenders = await allTenders();
  if (tenders.length < snap.tenders.length) {
    console.log(
      `\nStopped after ${taken} more tender(s), as asked: ${tenders.length} of ${snap.tenders.length} are on the new contract. ` +
        "Run the replay again for the rest (the comparison below counts them as missing)."
    );
  } else {
    console.log("\nReplay finished.");
  }
  return verify(net);
}

// groups a list by key; with a third argument, the groups hold its results
function groupBy(list, key, value = (item) => item) {
  const groups = {};
  for (const item of list) (groups[key(item)] = groups[key(item)] || []).push(value(item));
  return groups;
}

// ------------------------------------------------------------------ verify

// Compares the new contracts with the snapshot of the old ones, tender by
// tender. Returns the number of differences.
async function verify(net) {
  const snap = readJson(snapshotFile(net.name));
  const deployment = readJson(path.join(__dirname, "deployments.json"))[net.name];
  const provider = connect(net);
  const artifacts = compile();
  const auctions = new Contract(deployment.auctionsAddress, artifacts.Auctions.abi, provider);
  const accounts = new Contract(deployment.accountsAddress, artifacts.Accounts.abi, provider);
  const journal = journaledTrips(net.name, deployment.auctionsAddress);
  const tenders = Array.from(await retry(() => auctions.getAllTenders()));
  const now = (await provider.getBlock("latest")).timestamp;
  const problems = [];
  const differs = (id, what, was, is) => problems.push(`tender ${id}: ${what} was ${was}, is ${is}`);

  if (tenders.length !== snap.tenders.length) problems.push(`${snap.tenders.length} tenders before, ${tenders.length} now`);
  let bidsCompared = 0;
  let sealedCopied = 0;
  for (const old of snap.tenders) {
    const tender = tenders[old.id];
    if (!tender) continue;
    const d = tender.details;
    const same = (what, was, is) => {
      if (String(was).toLowerCase() !== String(is).toLowerCase()) differs(old.id, what, was, is);
    };
    same("status", old.status, STATUS[Number(tender.status)]);
    same("hirer", old.poster, d.tenderPoster);
    same("winner", old.accepter, d.tenderAccepter);
    same("payment in escrow", old.maxBid, d.maxBid);
    same("winning bid", old.finalBid, d.finalBid);
    same("allowed facilities", old.allowedHospitals.join(), [...d.allowedHospitals].join());
    // (the e2e run places the two providers' bids at the same moment, so
    // their order on its tenders is as it falls)
    const inOrder = (list) => (old.id < (snap.firstFiveAreE2e ? E2E_TENDERS : 0) ? [...list].map(lower).sort() : list).join();
    same("bidders, in order", inOrder(old.bids.map((b) => b.bidder)), inOrder([...d.bidders]));
    same("delivered", old.deliveryDate > 0, d.deliveryDate > 0n);
    if (old.deliveryDate > 0) same("delivered late", old.deliveryDate > old.dueDate, d.deliveryDate > d.dueDate);
    if (old.status === "Open" || old.status === "InProgress") {
      // still ahead: the same deadline (to the minute); behind: still behind
      for (const [what, was, is] of [
        ["bidding deadline", old.auctionDate, Number(d.auctionDate)],
        ["reveal deadline", old.revealDate, Number(d.revealDate)],
        ["due date", old.dueDate, Number(d.dueDate)],
      ]) {
        if (was > now + 900 ? Math.abs(was - is) > 120 : false) differs(old.id, what, new Date(was * 1000).toISOString(), new Date(is * 1000).toISOString());
      }
    }
    // the trip record this script (or e2e.js) kept opens the commitment and
    // is the old tender's: the same address and the same level of care
    const record = journal.get(d.tripCommitment.toLowerCase());
    if (!record) {
      problems.push(`tender ${old.id}: no trip record for its commitment`);
    } else {
      same("commitment, against its record", tripCommitmentOf(record.place, record.levelOfCare, BigInt(record.nonce)), d.tripCommitment);
      same("pick-up address", Object.values(old.place || {}).join("|"), Object.values(record.place).join("|"));
      same("level of care", LEVELS_OF_CARE[levelOf(old)], LEVELS_OF_CARE[record.levelOfCare]);
    }
    for (const bid of old.bids) {
      const now = await retry(() => auctions.bids(old.id, bid.bidder));
      bidsCompared++;
      same(`bid of ${bid.bidder} revealed`, bid.revealed, now.revealed);
      same(`bid of ${bid.bidder}`, bid.amount, now.amount);
      if (!bid.revealed && old.id >= (snap.firstFiveAreE2e ? E2E_TENDERS : 0)) {
        same(`sealed bid of ${bid.bidder}`, bid.commitment, now.commitment);
        sealedCopied++;
      }
    }
  }
  for (const [address, roles] of Object.entries(snap.registered)) {
    const [admin, initiator, ambulance, hospital] = await retry(() =>
      Promise.all([accounts.isAdmin(address), accounts.isInitiator(address), accounts.isAmbulance(address), accounts.isHospital(address)])
    );
    const now = { admin, initiator, ambulance, hospital };
    // the deployer of each pair of contracts is its own superAdmin
    if (lower(address) === lower(snap.deployer)) continue;
    for (const role of Object.keys(roles)) {
      if (roles[role] !== now[role]) problems.push(`${address}: ${role} was ${roles[role]}, is ${now[role]}`);
    }
  }
  for (const [address, record] of Object.entries(snap.records)) {
    const failed = (await retry(() => auctions.getFailedReveals(address))).length;
    if (failed !== record.failedReveals.length) problems.push(`${address}: ${record.failedReveals.length} failed reveals before, ${failed} now`);
  }
  const policy = (await Promise.all([auctions.failedRevealLimit(), auctions.failedRevealWindow(), auctions.suspensionPeriod()])).map(String);
  if (policy.join() !== snap.policy.join()) problems.push(`reveal policy was ${snap.policy.join(" / ")}, is ${policy.join(" / ")}`);

  console.log(`${net.label}: compared ${Math.min(tenders.length, snap.tenders.length)} tenders, ${bidsCompared} bids (${sealedCopied} still sealed, copied as they were), ${Object.keys(snap.registered).length} accounts with ${snap.auctionsAddress}`);
  console.log(`  escrow held: ${formatEther(await provider.getBalance(deployment.auctionsAddress))} now, ${formatEther(await provider.getBalance(snap.auctionsAddress))} on the old contract`);
  if (problems.length === 0) {
    console.log("  no differences");
  } else {
    for (const problem of problems) console.log(`  ✗ ${problem}`);
  }
  return problems.length;
}

// ---------------------------------------------------------------- database

// Starts (or completes) the backend database of the new contracts from the
// old one: the same users and the same sealed-bid nonces (a tender keeps its
// id, so they still belong to the same bids), and the trip records of the
// replayed tenders from this deployment's journal.
async function database(net) {
  const oldFile = option("--db");
  if (!oldFile) throw new Error("--db <old database file> is required");
  process.env.NETWORK = net.name;
  process.env.DB_DRIVER = "sqlite";
  const newFile = require("../backend-api/db").sqliteFile();
  if (path.resolve(newFile) === path.resolve(oldFile)) throw new Error("--db names the new database");

  await syncDatabase(net.name); // creates the file if need be; adds trip records
  const db = new DatabaseSync(newFile);
  db.exec(`ATTACH DATABASE '${path.resolve(oldFile).replace(/'/g, "''")}' AS old`);
  // the users as they were (a role account that the sync has just given a
  // made-up profile gets its old one back); the superAdmin row is the new
  // database's own
  const columns = db.prepare("PRAGMA old.table_info(Users)").all().map((column) => column.name).join(", ");
  const users = db.prepare(
    `INSERT OR REPLACE INTO Users (${columns}) SELECT ${columns} FROM old.Users WHERE accountType != 'admin' OR walletId IN (SELECT walletId FROM Users)`
  ).run().changes;
  // (databases of before 2026-12-04 keep a bid under its tender's id + 1)
  const tender = hasColumn(db, "Salts", "tenderId", "old") ? "o.tenderId" : "o.patientId - 1";
  const salts = db.prepare(
    `INSERT INTO Salts (walletId, tenderId, bidId, saltVal, bidVal)
     SELECT o.walletId, ${tender}, o.bidId, o.saltVal, o.bidVal FROM old.Salts o
     WHERE ${tender} IN (SELECT tenderId FROM TripRecords)
       AND NOT EXISTS (SELECT 1 FROM Salts s WHERE s.walletId = o.walletId AND s.tenderId = ${tender})
     ORDER BY o.saltId`
  ).run().changes;
  const totals = db.prepare(
    "SELECT (SELECT COUNT(*) FROM Users) users, (SELECT COUNT(*) FROM TripRecords) records, (SELECT COUNT(*) FROM Salts) salts"
  ).get();
  db.exec("DETACH DATABASE old");
  db.close();
  console.log(
    `${path.basename(newFile)}: copied ${users} user(s) and ${salts} sealed-bid nonce(s) from ${path.basename(oldFile)}; ` +
      `now ${totals.users} users, ${totals.records} trip records, ${totals.salts} nonces`
  );
}

async function main() {
  const net = getNetwork(process.argv[2]);
  const step = { snapshot, replay, verify, database }[process.argv[3]];
  if (!step) throw new Error("Usage: node migrate.js <network> <snapshot|replay|database|verify> [--db <old database>]");
  const result = await step(net);
  if (result > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error("\nMIGRATION STOPPED:", error.shortMessage || error.message || error);
  process.exit(1);
});
