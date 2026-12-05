// How a tender is tied to its trip record, shared by the test, seeding and
// migration scripts. Same scheme as the Dapp (project_code/tripRecord.js).
//
// The trip record (the pick-up address and the level of care the trip
// requires) never goes on chain. The tender holds only a commitment to it:
//
//   tripCommitment =
//     keccak256(abi.encode(street, city, state, zipCode, levelOfCare, nonce))
//
// with the four parts of the pick-up address and the level of care as strings
// and a 256-bit random nonce. The hirer keeps the record and the nonce in its
// own database, under the tender's id; whoever is given both can check them
// against the tender.
//
// A script keeps the records of the tenders it posts in a journal file
// (trip-records/<network>-<contract>.jsonl, git-ignored), written BEFORE the
// tender is sent, so that a record is never lost even if the script stops.
// sync-db.js copies them into the backend database, matching each one to its
// tender by the commitment.
const fs = require("fs");
const path = require("path");
const { AbiCoder, keccak256, randomBytes, toBigInt } = require("ethers");
const { randomInt } = require("crypto");

// The levels of care a trip can require (the vehicle and crew, not the
// patient's condition), with the names the Dapp shows. The scripts pass a
// level around as its position in this list; the record and the commitment
// hold the name.
const LEVELS_OF_CARE = [
  "Ambulatory",
  "Wheelchair",
  "Stretcher",
  "Basic Life Support",
  "Advanced Life Support",
];
const randomLevelOfCare = () => randomInt(LEVELS_OF_CARE.length);

// a level of care as the record holds it, from its name or its position
function levelName(levelOfCare) {
  const name = typeof levelOfCare === "string" ? levelOfCare : LEVELS_OF_CARE[Number(levelOfCare)];
  if (!LEVELS_OF_CARE.includes(name)) throw new Error(`Unknown level of care: ${levelOfCare}`);
  return name;
}

// the nonce as the database stores it: 32 bytes in hexadecimal
const nonceToHex = (nonce) => "0x" + BigInt(nonce).toString(16).padStart(64, "0");

// place: { address, city, state, zipcode }, all strings; levelOfCare: a name
// of LEVELS_OF_CARE or its position in the list
function tripCommitmentOf(place, levelOfCare, nonce) {
  return keccak256(
    AbiCoder.defaultAbiCoder().encode(
      ["string", "string", "string", "string", "string", "uint256"],
      [place.address, place.city, place.state, String(place.zipcode), levelName(levelOfCare), nonce]
    )
  );
}

// a fresh nonce and the commitment it gives for this trip record
function sealedTrip(place, levelOfCare) {
  const nonce = toBigInt(randomBytes(32));
  return { nonce, commitment: tripCommitmentOf(place, levelOfCare, nonce) };
}

const JOURNAL_DIR = path.join(__dirname, "trip-records");
const journalFile = (networkName, auctionsAddress) =>
  path.join(JOURNAL_DIR, `${networkName}-${auctionsAddress.slice(2, 10).toLowerCase()}.jsonl`);

// Seals a trip record and notes it in the journal of this deployment. Returns
// { place, levelOfCare, nonce, commitment }; only the commitment is passed to
// Auctions.postTender. A nonce can be given to seal a record again as it was
// sealed before (migrate.js); otherwise it is drawn at random.
function newTrip(networkName, auctionsAddress, place, levelOfCare = randomLevelOfCare(), extra = {}, nonce = null) {
  const sealed = nonce === null
    ? sealedTrip(place, levelOfCare)
    : { nonce: BigInt(nonce), commitment: tripCommitmentOf(place, levelOfCare, BigInt(nonce)) };
  const record = { place, levelOfCare, nonce: sealed.nonce, commitment: sealed.commitment };
  fs.mkdirSync(JOURNAL_DIR, { recursive: true });
  fs.appendFileSync(
    journalFile(networkName, auctionsAddress),
    JSON.stringify({ ...extra, commitment: record.commitment, nonce: nonceToHex(record.nonce), levelOfCare, place }) + "\n"
  );
  return record;
}

// every record in the journal of this deployment, keyed by its commitment
function journaledTrips(networkName, auctionsAddress) {
  const file = journalFile(networkName, auctionsAddress);
  const records = new Map();
  if (!fs.existsSync(file)) return records;
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const record = JSON.parse(line);
    records.set(record.commitment.toLowerCase(), record);
  }
  return records;
}

module.exports = {
  LEVELS_OF_CARE,
  randomLevelOfCare,
  levelName,
  nonceToHex,
  tripCommitmentOf,
  sealedTrip,
  newTrip,
  journaledTrips,
};
