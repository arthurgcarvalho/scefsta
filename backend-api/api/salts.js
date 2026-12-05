"use strict";
const Constants = require("../api-constants");

// The Salts table holds what a provider needs to open its sealed bids later:
// for each bid the amount and the nonce of the commitment, under the tender's
// id. Until the reveal these are the provider's secret, so every route asks
// for a session (../session.js) and serves only the account that is signed
// in: no account reads, adds or deletes another account's bids.

// a value as an SQL string literal
const quote = (value) => `'${String(value ?? "").replace(/\\/g, "").replace(/'/g, "''")}'`;

const sameAccount = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const isId = (value) => Number.isInteger(Number(value)) && Number(value) >= 0;

const notYours = (res) =>
  res.status(403).json({ success: false, error: "These are another account's bids" });

async function addSalt(req, res, connection) {
  const { walletId, tenderId, bidId, saltVal, bidVal } = req.body;
  if (!sameAccount(walletId, req.account)) return notYours(res);
  if (
    !isId(tenderId) ||
    !isId(bidId) ||
    !/^0x[0-9a-fA-F]{1,64}$/.test(saltVal || "") ||
    !/^\d{1,78}$/.test(String(bidVal ?? ""))
  ) {
    return res.status(400).json({ success: false, error: "Incomplete bid" });
  }

  // saltVal is the 256-bit nonce as a hexadecimal string and bidVal the bid in
  // wei as a decimal string: both are too large for a number column
  let query = `INSERT INTO ${Constants.Salts} (${Constants.walletId}, ${Constants.tenderId}, ${Constants.bidId},
        ${Constants.saltVal}, ${Constants.bidVal})
        VALUES (${quote(req.account)}, ${Number(tenderId)}, ${Number(bidId)}, ${quote(saltVal)}, ${quote(bidVal)});`;

  connection.query(query, (err, results) => {
    if (err) {
      console.error("Error executing query:", err);
      return res.status(500).json({ success: false });
    }

    return res.status(200).json({ data: results, success: true });
  });
}

// A provider's own bids. What the tenders are about is not part of this
// answer: the provider's page takes it from the trip records it is shown
// (tripRecords.js) and checks it against the tenders' commitments.
async function getSalts(req, res, connection) {
  if (!sameAccount(req.query.walletId, req.account)) return notYours(res);
  let query = `SELECT * FROM ${Constants.Salts}
                WHERE ${Constants.walletId} = ${quote(req.account)};`;

  connection.query(query, (err, results) => {
    if (err) {
      console.error("Error executing query:", err);
      return res.status(500).json({ success: false });
    }

    return res.status(200).json(results);
  });
}

async function deleteSalt(req, res, connection) {
  const { walletId, tenderId, bidId } = req.body;
  if (!sameAccount(walletId, req.account)) return notYours(res);
  if (!isId(tenderId) || !isId(bidId)) {
    return res.status(400).json({ success: false });
  }

  let query = `DELETE FROM ${Constants.Salts}
                    WHERE ${Constants.walletId} = ${quote(req.account)} AND
                    ${Constants.tenderId} = ${Number(tenderId)} AND
                    ${Constants.bidId} = ${Number(bidId)};`;

  connection.query(query, (err, results) => {
    if (err) {
      console.error("Error executing query:", err);
      return res.status(500).json({ success: false });
    }

    return res.status(200).json({ data: results, success: true });
  });
}

module.exports = {
  addSalt,
  getSalts,
  deleteSalt,
};
