// Sign-in with the wallet, for the routes that serve what is not public: the
// trip records of the tenders (api/tripRecords.js) and the stored bids
// (api/salts.js).
//
//   1. GET  /api/session/challenge?address=0x...   -> { message }
//   2. the wallet signs the message (personal_sign; no transaction, no fee)
//   3. POST /api/session { address, signature }    -> { token, expires }
//   4. the page sends "Authorization: Bearer <token>" with its requests
//
// The signature proves that the caller holds the account; what that account
// may then read is decided from the contracts (chain.js). The server keeps
// no list of users for this and no passwords.
//
// A token is the account, an expiry time and an HMAC over both. The key is
// SESSION_SECRET or, without one, random bytes drawn when the server starts:
// tokens then stop working at a restart and the page signs in again.
const crypto = require("crypto");
const { ethers } = require("ethers");
const { currentDeployment } = require("./db");

const CHALLENGE_MS = 5 * 60 * 1000;
const SESSION_MS = 12 * 60 * 60 * 1000;
const MAX_CHALLENGES = 10000;

const secret = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");
const challenges = new Map(); // account (lower case) -> { message, expires }

const isAddress = (value) => typeof value === "string" && /^0x[0-9a-fA-F]{40}$/.test(value);

function newChallenge(address) {
  const now = Date.now();
  for (const [account, challenge] of challenges) {
    if (challenge.expires < now) challenges.delete(account);
  }
  if (challenges.size >= MAX_CHALLENGES) challenges.clear();
  const deployment = currentDeployment() || {};
  const message = [
    "Sign in to the transportation tender application",
    "",
    `Account: ${ethers.getAddress(address)}`,
    `Contracts: chain ${deployment.chainId}, Auctions ${deployment.auctionsAddress}`,
    `Issued: ${new Date(now).toISOString()}`,
    `Nonce: ${crypto.randomBytes(16).toString("hex")}`,
    "",
    "Signing this message proves that you hold this account. It sends no transaction and costs nothing.",
  ].join("\n");
  challenges.set(address.toLowerCase(), { message, expires: now + CHALLENGE_MS });
  return message;
}

// true if this is the message last issued to this account and still valid.
// The dev wallet's signer (devWallet.js) signs nothing else.
function isOpenChallenge(address, message) {
  const challenge = isAddress(address) ? challenges.get(address.toLowerCase()) : null;
  return !!challenge && challenge.expires >= Date.now() && challenge.message === message;
}

const mac = (text) => crypto.createHmac("sha256", secret).update(text).digest("hex");

function openSession(address, signature) {
  const challenge = isAddress(address) ? challenges.get(address.toLowerCase()) : null;
  if (!challenge || challenge.expires < Date.now()) return null;
  let signer;
  try {
    signer = ethers.verifyMessage(challenge.message, signature);
  } catch (error) {
    return null;
  }
  if (signer.toLowerCase() !== address.toLowerCase()) return null;
  challenges.delete(address.toLowerCase()); // a challenge opens one session
  const expires = Date.now() + SESSION_MS;
  const body = `${signer.toLowerCase()}.${expires}`;
  return { token: `${body}.${mac(body)}`, expires };
}

// the account a request is signed in as, or null
function sessionAccount(req) {
  const header = req.headers.authorization || "";
  const [address, expires, tag] = header.startsWith("Bearer ") ? header.slice(7).split(".") : [];
  if (!isAddress(address) || !/^\d+$/.test(expires || "") || !/^[0-9a-f]{64}$/.test(tag || "")) return null;
  const expected = mac(`${address}.${expires}`);
  if (!crypto.timingSafeEqual(Buffer.from(tag, "hex"), Buffer.from(expected, "hex"))) return null;
  if (Number(expires) < Date.now()) return null;
  return ethers.getAddress(address);
}

// Wraps a route: answers 401 unless the request is signed in, and otherwise
// hands the route the account as req.account.
const signedIn = (handler) => async (req, res, next) => {
  const account = sessionAccount(req);
  if (!account) {
    return res.status(401).json({ success: false, error: "Sign in with your wallet first" });
  }
  req.account = account;
  try {
    return await handler(req, res, next);
  } catch (error) {
    console.error("Error in a signed-in route:", error);
    return res.status(500).json({ success: false });
  }
};

function registerSession(app) {
  app.get("/api/session/challenge", (req, res) => {
    if (!isAddress(req.query.address)) {
      return res.status(400).json({ error: "Not an account address" });
    }
    res.json({ message: newChallenge(req.query.address) });
  });

  app.post("/api/session", (req, res) => {
    const { address, signature } = req.body || {};
    const session = openSession(address, signature);
    if (!session) {
      return res.status(401).json({ error: "The signature does not open a session for this account" });
    }
    res.json(session);
  });
}

module.exports = { registerSession, signedIn, sessionAccount, isOpenChallenge };
