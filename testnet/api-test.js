// Checks who the backend API hands trip records and stored bids to.
//
//   node api-test.js <sepolia|amoy|fuji>
//
// Starts the backend (../backend-api) on a spare port against the network's
// deployment and its database, signs in as the role accounts of accounts.json
// and as an account nobody registered, and compares what each is given with
// what the contracts say it may see. It sends no transaction. The only thing
// it writes is the trip record of one tender, back as it was.
//
// The rule (backend-api/chain.js): a tender's trip record (pick-up address,
// level of care, nonce) goes to the hirer that posted it and to registered
// providers: every provider that is not suspended while the tender can be bid
// on, and afterwards those that bid on it or won it. Nobody else gets any of
// it, a delivery verifier included. Stored bids go to their own bidder only.
const fs = require("fs");
const path = require("path");
const net = require("net");
const { spawn } = require("child_process");
const { JsonRpcProvider, Contract, Wallet } = require("ethers");
const { getNetwork } = require("./networks");
const { loadAccounts } = require("./accounts");
const { compile } = require("./compile");
const { tripCommitmentOf } = require("./trip-record");

const OPEN = 2; // Auctions.TenderStatus.Open
const lower = (text) => String(text).toLowerCase();

const sparePort = () =>
  new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

function startBackend(networkName, port) {
  const child = spawn(process.execPath, ["index.js"], {
    cwd: path.join(__dirname, "..", "backend-api"),
    env: { ...process.env, NETWORK: networkName, PORT: String(port), DB_DRIVER: "sqlite", DEV_WALLET_KEYS: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const ready = new Promise((resolve, reject) => {
    let seen = "";
    const listen = (chunk) => {
      seen += chunk;
      if (seen.includes("Connected to the database")) resolve();
    };
    child.stdout.on("data", listen);
    child.stderr.on("data", listen);
    child.on("exit", (code) => reject(new Error(`The backend stopped (exit code ${code}):\n${seen}`)));
    setTimeout(() => reject(new Error(`The backend did not start:\n${seen}`)), 20000).unref();
  });
  return { child, ready };
}

async function main() {
  const network = getNetwork(process.argv[2]);
  const deployment = JSON.parse(fs.readFileSync(path.join(__dirname, "deployments.json"), "utf8"))[network.name];
  if (!deployment) throw new Error(`Nothing deployed on ${network.name}`);
  const provider = new JsonRpcProvider(network.rpcUrl, network.chainId, { staticNetwork: true });
  const artifacts = compile();
  const auctions = new Contract(deployment.auctionsAddress, artifacts.Auctions.abi, provider);
  const accounts = new Contract(deployment.accountsAddress, artifacts.Accounts.abi, provider);
  const roles = loadAccounts().roles;
  const wallets = {
    hirer: new Wallet(roles.initiator.privateKey),
    provider1: new Wallet(roles.transport1.privateKey),
    provider2: new Wallet(roles.transport2.privateKey),
    verifier: new Wallet(roles.facility.privateKey),
    outsider: Wallet.createRandom(),
  };

  const port = await sparePort();
  const backend = startBackend(network.name, port);
  const base = `http://127.0.0.1:${port}`;
  let failures = 0;
  const check = (label, ok, detail = "") => {
    console.log(`  ${ok ? "✓" : "✗"} ${label}${ok || !detail ? "" : `: ${detail}`}`);
    if (!ok) failures++;
  };

  try {
    await backend.ready;
    console.log(`${network.label}: backend on port ${port}, Auctions ${deployment.auctionsAddress}`);

    const call = async (method, route, { token, body } = {}) => {
      const response = await fetch(base + route, {
        method,
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      let answer = null;
      try {
        answer = await response.json();
      } catch (error) {
        // not JSON: only the status matters
      }
      return { status: response.status, answer };
    };
    const signIn = async (wallet) => {
      const { answer } = await call("GET", `/api/session/challenge?address=${wallet.address}`);
      const session = await call("POST", "/api/session", {
        body: { address: wallet.address, signature: await wallet.signMessage(answer.message) },
      });
      return session.answer.token;
    };

    console.log("\n1. Without a session");
    check("trip records are refused (401)", (await call("GET", "/api/trip-records")).status === 401);
    check("stored bids are refused (401)", (await call("GET", `/api/salts?walletId=${wallets.provider1.address}`)).status === 401);
    check("storing a trip record is refused (401)", (await call("POST", "/api/trip-records", { body: { tenderId: 0 } })).status === 401);
    check("the route that used to list every address is gone (404)", (await call("GET", "/api/patients")).status === 404);

    console.log("\n2. What each account is given, against what the contracts say");
    const tenders = Array.from(await auctions.getAllTenders());
    const now = BigInt((await provider.getBlock("latest")).timestamp);
    const tokens = {};
    const given = {};
    for (const [name, wallet] of Object.entries(wallets)) {
      tokens[name] = await signIn(wallet);
      const { status, answer } = await call("GET", "/api/trip-records", { token: tokens[name] });
      given[name] = status === 200 && Array.isArray(answer) ? answer : [];
      const [isProvider, suspendedUntil] = await Promise.all([
        accounts.isAmbulance(wallet.address),
        auctions.suspendedUntil(wallet.address),
      ]);
      const expected = tenders
        .filter((tender) => {
          const d = tender.details;
          const me = lower(wallet.address);
          const bidOrWon = isProvider && (lower(d.tenderAccepter) === me || Array.from(d.bidders).some((b) => lower(b) === me));
          const biddable = isProvider && now >= suspendedUntil && Number(tender.status) === OPEN && now < d.auctionDate;
          return lower(d.tenderPoster) === me || bidOrWon || biddable;
        })
        .map((tender) => Number(tender.tenderId));
      const got = given[name].map((row) => Number(row.tenderId)).sort((a, b) => a - b);
      check(
        `${name}: ${expected.length} of ${tenders.length} tenders, as the contracts say`,
        status === 200 && got.join() === expected.join(),
        `expected [${expected.join()}], got [${got.join()}] (status ${status})`
      );
      const records = given[name].filter((row) => !row.missing);
      const opening = records.filter((row) => {
        const place = { address: row.address, city: row.city, state: row.state, zipcode: row.zipcode };
        return tripCommitmentOf(place, row.levelOfCare, BigInt(row.tripNonce)) === tenders[row.tenderId].details.tripCommitment;
      });
      if (expected.length > 0) {
        check(
          `${name}: every record it is given opens its tender's commitment (${opening.length} of ${records.length}; ${given[name].length - records.length} tender(s) without a record)`,
          opening.length === records.length
        );
      }
    }
    check("the delivery verifier is given no trip record", given.verifier.length === 0);
    check("an account nobody registered is given no trip record", given.outsider.length === 0);
    const asked = await call("GET", "/api/trip-records?tenderId=0", { token: tokens.outsider });
    check("and none when it asks for a tender by its id", asked.status === 200 && asked.answer.length === 0);

    console.log("\n3. Storing a trip record");
    const own = given.hirer.find((row) => !row.missing);
    if (!own) {
      console.log("  (skipped: the hirer account has no tender with a record on this deployment)");
    } else {
      const record = {
        tenderId: own.tenderId, address: own.address, city: own.city, state: own.state,
        zipcode: own.zipcode, levelOfCare: own.levelOfCare, tripNonce: own.tripNonce,
      };
      check(
        "refused from an account that did not post the tender (403)",
        (await call("POST", "/api/trip-records", { token: tokens.provider1, body: record })).status === 403
      );
      check(
        "refused from the hirer if the address is not the one committed to (400)",
        (await call("POST", "/api/trip-records", { token: tokens.hirer, body: { ...record, address: record.address + " B" } })).status === 400
      );
      const other = record.levelOfCare === "Wheelchair" ? "Stretcher" : "Wheelchair";
      check(
        "refused from the hirer if the level of care is not the one committed to (400)",
        (await call("POST", "/api/trip-records", { token: tokens.hirer, body: { ...record, levelOfCare: other } })).status === 400
      );
      check(
        "accepted from the hirer when it opens the tender's commitment",
        (await call("POST", "/api/trip-records", { token: tokens.hirer, body: record })).status === 200
      );
      const again = await call("GET", `/api/trip-records?tenderId=${own.tenderId}`, { token: tokens.hirer });
      check("and the record is as it was", again.status === 200 && again.answer.length === 1 && again.answer[0].address === own.address);
    }

    console.log("\n4. Stored bids");
    const mine = await call("GET", `/api/salts?walletId=${wallets.provider1.address}`, { token: tokens.provider1 });
    check(`a provider reads its own stored bids (${Array.isArray(mine.answer) ? mine.answer.length : "?"})`, mine.status === 200 && Array.isArray(mine.answer));
    check(
      "another provider does not (403)",
      (await call("GET", `/api/salts?walletId=${wallets.provider1.address}`, { token: tokens.provider2 })).status === 403
    );
    check(
      "nor does the hirer (403)",
      (await call("GET", `/api/salts?walletId=${wallets.provider1.address}`, { token: tokens.hirer })).status === 403
    );
    check(
      "a bid cannot be stored under another account's name (403)",
      (await call("POST", "/api/salts", {
        token: tokens.provider2,
        body: { walletId: wallets.provider1.address, tenderId: 0, bidId: 0, saltVal: "0x01", bidVal: "1" },
      })).status === 403
    );
  } finally {
    backend.child.kill();
  }

  console.log(failures === 0 ? "\nAll API checks passed." : `\n${failures} API check(s) FAILED.`);
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((error) => {
  console.error("API TEST FAILED:", error.shortMessage || error.message || error);
  process.exit(1);
});
