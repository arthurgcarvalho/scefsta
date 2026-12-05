// The trip record of a tender and how the tender is tied to it.
//
// The pick-up address and the level of care are never sent to the blockchain.
// A tender carries only a commitment to them:
//
//   tripCommitment =
//     keccak256(abi.encode(street, city, state, zipCode, levelOfCare, nonce))
//
// with a random 256-bit nonce, computed here, in the hirer's browser. The
// record and the nonce are stored in the backend database under the tender's
// id (backend-api/api/tripRecords.js), which hands them only to the hirer and
// to the providers that can bid on the tender, have bid on it or have won it.
// Whoever is given both can check them against the tender, which is what
// every page does before it shows a record: a provider sees the address and
// the level of care that the hirer committed to when it posted the tender.
import { utils } from "ethers";
import * as Constants from "./constants";
import { apiFetch } from "./session";

// The levels of care a trip can require: the vehicle and crew, not the
// patient's condition. The record and the commitment hold the name.
export const LEVELS_OF_CARE = [
  "Ambulatory",
  "Wheelchair",
  "Stretcher",
  "Basic Life Support",
  "Advanced Life Support",
];

// shown where the backend does not hand this account a tender's record
export const NOT_SHOWN = "Not shown to this account";

// shown where this account may see a tender's record but the backend
// database has none (the tender was posted from another copy of the Dapp)
export const NO_RECORD = "Not in this database";

// shown where a record was handed over that does not open the commitment
export const RECORD_MISMATCH = "Record does not match the tender's commitment";

// 256 random bits, as a hexadecimal string
export const newTripNonce = () => utils.hexlify(utils.randomBytes(32));

// record: { address, city, state, zipcode, levelOfCare }, levelOfCare by name
export const tripCommitmentOf = (record, nonce) =>
  utils.keccak256(
    utils.defaultAbiCoder.encode(
      ["string", "string", "string", "string", "string", "uint256"],
      [
        record.address,
        record.city,
        record.state,
        String(record.zipcode),
        record.levelOfCare,
        nonce,
      ]
    )
  );

// true if a trip record (with its nonce) opens the tender's commitment
export const matchesTender = (record, tender) => {
  try {
    return (
      !!record.tripNonce &&
      tripCommitmentOf(record, record.tripNonce).toLowerCase() ===
        tender.details.tripCommitment.toLowerCase()
    );
  } catch (error) {
    return false;
  }
};

/**
 * The trip records the backend hands the account that is logged in: those of
 * the tenders it posted and, for a provider, of the tenders it can bid on,
 * has bid on or has won. Each row is a record with its nonce, or
 * { tenderId, missing: true } where the database has no record.
 */
export const fetchTripRecords = async (account) => {
  try {
    const res = await apiFetch(Constants.getTripRecords, {}, account);
    const rows = await res.json();
    return Array.isArray(rows) ? rows : [];
  } catch (error) {
    console.error("Error fetching trip records", error);
    return [];
  }
};

/**
 * Stores the trip record of a tender the account has just posted. The
 * backend accepts it only from the tender's poster and only if it opens the
 * commitment the tender carries.
 * @param {*} record { tenderId, address, city, state, zipcode, levelOfCare, tripNonce }
 * @returns true if the record was stored
 */
export const storeTripRecord = async (account, record) => {
  try {
    const res = await apiFetch(
      Constants.getTripRecords,
      { method: "POST", body: JSON.stringify(record) },
      account
    );
    const status = await res.json();
    if (!status.success) console.error("Trip record refused:", status.error);
    return !!status.success;
  } catch (error) {
    console.error("Error storing the trip record", error);
    return false;
  }
};

// the full pick-up address of a record
export const pickupAddress = (record) =>
  `${record.address}, ${record.city}, ${record.state} ${record.zipcode}`;

/**
 * Adds the pick-up address and the level of care to the tenders, as far as
 * the backend shows them to this account. A record is shown only if it opens
 * the commitment its tender carries on chain.
 * @param {*} tenders tenders from getAllTenders
 * @param {*} account the wallet looking at them
 */
export const withTripRecords = async (tenders, account) => {
  if (!tenders) return tenders;
  const byTender = {};
  for (const row of await fetchTripRecords(account)) byTender[row.tenderId] = row;
  return tenders.map((tender) => {
    const record = byTender[Number(tender.id)];
    let shown;
    if (!record) {
      shown = { patientLocation: NOT_SHOWN, levelOfCare: NOT_SHOWN };
    } else if (record.missing) {
      shown = { patientLocation: NO_RECORD, levelOfCare: NO_RECORD };
    } else if (!matchesTender(record, tender)) {
      shown = { patientLocation: RECORD_MISMATCH, levelOfCare: RECORD_MISMATCH };
    } else {
      shown = {
        patientLocation: pickupAddress(record),
        levelOfCare: record.levelOfCare,
      };
    }
    return { ...tender, ...shown };
  });
};
