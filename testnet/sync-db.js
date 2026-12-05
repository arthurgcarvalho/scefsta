// Brings the local backend database in line with what is on chain.
//
//   node sync-db.js <sepolia|amoy|fuji>
//
// 1. The trip record of a tender (its pick-up address and level of care,
//    which are never put on chain) is the row of the TripRecords table with
//    the tender's id. For tenders posted by a script the record is in that
//    script's journal (see trip-record.js) and is copied in here, matched to
//    its tender by the commitment the tender carries. A tender whose record
//    is in no journal gets no row: the Dapp lists it without a record.
// 2. Role accounts from accounts.json that were registered on chain by a
//    script rather than through the Admin page get a Users row, so they can
//    log in to the Dapp and use it.
//
// Creates the database if the backend has not been started for this network
// yet. Safe to run while the backend is up; e2e.js calls it when it finishes.
const fs = require("fs");
const path = require("path");
const { DatabaseSync } = require("node:sqlite");
const { JsonRpcProvider, Contract } = require("ethers");
const { getNetwork } = require("./networks");
const { loadAccounts } = require("./accounts");
const { compile } = require("./compile");
const { randomProfile } = require("./sample-data");
const { levelName, journaledTrips } = require("./trip-record");

// Users rows for the role accounts: [on-chain check, kind of made-up profile
// (see sample-data.js)]
const ROLE_PROFILES = {
  initiator: ["isInitiator", "initiator"],
  transport1: ["isAmbulance", "transport"],
  transport2: ["isAmbulance", "transport"],
  facility: ["isHospital", "facility"],
};

// The backend owns the database: its code names the file (one per deployed
// Auctions contract) and creates the schema and default rows.
function backendDatabase(networkName) {
  process.env.NETWORK = networkName;
  process.env.DB_DRIVER = "sqlite";
  return require("../backend-api/db");
}

function createDatabase(networkName) {
  const { createConnection } = backendDatabase(networkName);
  return new Promise((resolve, reject) => {
    const connection = createConnection();
    connection.connect((error) => {
      if (error) return reject(error);
      connection.db.close();
      resolve();
    });
  });
}

async function syncDatabase(networkName) {
  const net = getNetwork(networkName);
  const deployment = JSON.parse(
    fs.readFileSync(path.join(__dirname, "deployments.json"), "utf8")
  )[net.name];
  if (!deployment) throw new Error(`Nothing deployed on ${net.name}`);

  const dbFile = backendDatabase(net.name).sqliteFile();
  if (!fs.existsSync(dbFile)) await createDatabase(net.name);

  const provider = new JsonRpcProvider(net.rpcUrl, net.chainId, { staticNetwork: true });
  const artifacts = compile();
  const auctions = new Contract(deployment.auctionsAddress, artifacts.Auctions.abi, provider);
  const accountsContract = new Contract(deployment.accountsAddress, artifacts.Accounts.abi, provider);
  const tenders = await auctions.getAllTenders();
  const db = new DatabaseSync(dbFile);

  const journal = journaledTrips(net.name, deployment.auctionsAddress);
  const storedRecord = db.prepare("SELECT 1 FROM TripRecords WHERE tenderId = ?");
  const insertRecord = db.prepare(
    `INSERT INTO TripRecords (tenderId, address, city, state, zipcode, levelOfCare, tripNonce, tripCommitment)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  let patientsAdded = 0;
  let withoutRecord = 0;
  for (const tender of tenders) {
    const tenderId = Number(tender.tenderId);
    if (storedRecord.get(tenderId)) continue;
    // the chain has the commitment and nothing of the record
    const record = journal.get(tender.details.tripCommitment.toLowerCase());
    if (!record) {
      withoutRecord++;
      continue;
    }
    insertRecord.run(
      tenderId,
      record.place.address,
      record.place.city,
      record.place.state,
      String(record.place.zipcode),
      levelName(record.levelOfCare),
      record.nonce,
      tender.details.tripCommitment
    );
    patientsAdded++;
  }

  const userExists = db.prepare("SELECT 1 FROM Users WHERE walletId = ?");
  const roles = loadAccounts().roles || {};
  let usersAdded = 0;
  const namesInUse = [];
  for (const [role, [check, kind]] of Object.entries(ROLE_PROFILES)) {
    const account = roles[role];
    if (!account || userExists.get(account.address)) continue;
    if (!(await accountsContract[check](account.address))) continue;
    const profile = randomProfile(kind, namesInUse);
    namesInUse.push(profile.transportCompany, profile.facilityName);
    const columns = ["walletId", ...Object.keys(profile)];
    db.prepare(
      `INSERT INTO Users (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`
    ).run(account.address, ...Object.values(profile));
    usersAdded++;
  }

  db.close();
  console.log(
    `${net.label}: ${tenders.length} tender(s) on chain; added ${patientsAdded} trip record(s)` +
      `${withoutRecord ? ` (${withoutRecord} tender(s) have no record on this machine)` : ""} ` +
      `and ${usersAdded} role user(s) to ${path.basename(dbFile)}`
  );
}

module.exports = { syncDatabase };

if (require.main === module) {
  syncDatabase(process.argv[2]).catch((error) => {
    console.error(error.shortMessage || error);
    process.exit(1);
  });
}
