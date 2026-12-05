"use strict";
const { ethers } = require("ethers");
const Constants = require("../api-constants");
const chain = require("../chain");

// The TripRecords table holds the trip record of each tender, keyed by the
// tender's id: the pick-up address, the level of care the trip requires and
// the nonce of the tender's commitment. This is the private side of a tender.
// None of it is written to the blockchain, where the tender carries only
//
//   tripCommitment =
//     keccak256(abi.encode(address, city, state, zipcode, levelOfCare, tripNonce))
//
// Both routes ask for a session (../session.js), and both check the caller
// against the contracts (../chain.js):
//
//   * a record is stored only if the caller is the account that posted the
//     tender and the record opens the commitment that the tender carries;
//   * a record is handed out only to the hirer that posted the tender and to
//     the providers that can bid on it, have bid on it or have won it.

const LEVELS_OF_CARE = [
  "Ambulatory",
  "Wheelchair",
  "Stretcher",
  "Basic Life Support",
  "Advanced Life Support",
];

const COLUMNS = [
  Constants.tenderId, Constants.address, Constants.city, Constants.state, Constants.zipcode,
  Constants.levelOfCare, Constants.tripNonce, Constants.tripCommitment,
];

// a value as an SQL string literal
const quote = (value) => `'${String(value ?? "").replace(/\\/g, "").replace(/'/g, "''")}'`;
const isHash = (value) => /^0x[0-9a-fA-F]{64}$/.test(value || "");

// the commitment a record gives; the same computation as the page's and the
// scripts' (project_code/tripRecord.js, testnet/trip-record.js)
const commitmentOf = (record) =>
  ethers.keccak256(
    ethers.AbiCoder.defaultAbiCoder().encode(
      ["string", "string", "string", "string", "string", "uint256"],
      [
        record.address, record.city, record.state, String(record.zipcode),
        record.levelOfCare, record.tripNonce,
      ]
    )
  );

// POST /api/trip-records
// Stores the trip record of a tender that has just been posted. The page
// computed the commitment itself and sent only that to the contract.
async function addTripRecord(req, res, connection) {
  const tenderId = Number(req.body.tenderId);
  const record = {
    address: req.body.address,
    city: req.body.city,
    state: req.body.state,
    zipcode: req.body.zipcode,
    levelOfCare: req.body.levelOfCare,
    tripNonce: req.body.tripNonce,
  };
  const text = (value) => typeof value === "string" && value.trim() !== "";
  if (
    !Number.isInteger(tenderId) ||
    tenderId < 0 ||
    !text(record.address) ||
    !text(record.city) ||
    !text(record.state) ||
    !text(String(record.zipcode ?? "")) ||
    !LEVELS_OF_CARE.includes(record.levelOfCare) ||
    !isHash(record.tripNonce)
  ) {
    return res.status(400).json({ success: false, error: "Incomplete trip record" });
  }

  let tender;
  try {
    tender = await chain.tenderById(tenderId, { waitMs: 15000 });
  } catch (error) {
    console.error("Could not read the tender:", error);
    return res.status(502).json({ success: false, error: "Could not read the tender from the blockchain" });
  }
  if (!tender) {
    return res.status(404).json({ success: false, error: "No such tender" });
  }
  if (!chain.sameAccount(tender.details.tenderPoster, req.account)) {
    return res.status(403).json({ success: false, error: "Only the account that posted a tender stores its trip record" });
  }
  const commitment = commitmentOf(record);
  if (commitment.toLowerCase() !== tender.details.tripCommitment.toLowerCase()) {
    return res.status(400).json({ success: false, error: "The record does not open the tender's commitment" });
  }

  const data = [
    tenderId,
    quote(record.address), quote(record.city), quote(record.state), quote(record.zipcode),
    quote(record.levelOfCare), quote(record.tripNonce), quote(commitment),
  ].join(", ");
  const query = `REPLACE INTO ${Constants.TripRecords} (${COLUMNS.join(", ")}) VALUES(${data});`;

  connection.query(query, (err, results) => {
    if (err) {
      console.error("Error executing query:", err);
      return res.status(500).json({ success: false });
    }
    return res.status(200).json({ data: results, success: true });
  });
}

// GET /api/trip-records               the records this account is shown
// GET /api/trip-records?tenderId=N,M  those of them that belong to these tenders
//
// The answer holds the nonces, so that the page can check every record
// against its tender's commitment before it shows the address. It names no
// tender that the account is not shown.
async function getTripRecords(req, res, connection) {
  let wanted = null;
  if (req.query.tenderId !== undefined) {
    wanted = String(req.query.tenderId).split(",").map(Number);
    if (!wanted.every((id) => Number.isInteger(id) && id >= 0)) {
      return res.status(400).json({ success: false });
    }
  }

  let readable;
  try {
    readable = await chain.tendersReadableBy(req.account);
  } catch (error) {
    console.error("Could not read the tenders:", error);
    return res.status(502).json({ success: false, error: "Could not read the tenders from the blockchain" });
  }
  const ids = [...readable].filter((id) => wanted === null || wanted.includes(id));
  if (ids.length === 0) return res.status(200).json([]);

  const query = `SELECT ${COLUMNS.join(", ")} FROM ${Constants.TripRecords}
                  WHERE ${Constants.tenderId} IN (${ids.join(", ")})`;
  connection.query(query, (err, results) => {
    if (err) {
      console.error("Error executing query:", err);
      return res.status(500).json({ success: false });
    }
    // a tender the account may read but that has no record here (it was
    // posted from another copy of the application) is named as such
    const found = new Set(results.map((row) => Number(row[Constants.tenderId])));
    const missing = ids
      .filter((id) => !found.has(id))
      .map((id) => ({ [Constants.tenderId]: id, missing: true }));
    return res.status(200).json([...results, ...missing]);
  });
}

module.exports = {
  addTripRecord,
  getTripRecords,
  commitmentOf,
};
