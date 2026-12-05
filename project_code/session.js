// Sign-in with the wallet, for the backend routes that serve what is not
// public: the trip records of the tenders and the account's stored bids
// (backend-api/session.js).
//
// The backend issues a short message, the wallet signs it (no transaction, no
// fee), and the backend answers with a token that the page sends with its
// requests for the next hours. The signature proves which account is asking;
// what that account is then shown is decided by the backend from the
// contracts, never by this page.
import { utils } from "ethers";
import * as Constants from "./constants";

const storageKey = (account) => "session:" + account.toLowerCase();

// one signature request per account at a time, however many requests wait for it
const signingIn = {};

const storedToken = (account) => {
  try {
    const session = JSON.parse(sessionStorage.getItem(storageKey(account)));
    return session && session.expires > Date.now() + 60000 ? session.token : null;
  } catch (error) {
    return null;
  }
};

const signIn = async (account) => {
  const challenge = await (
    await fetch(`${Constants.session}/challenge?address=${account}`)
  ).json();
  const signature = await window.ethereum.request({
    method: "personal_sign",
    params: [utils.hexlify(utils.toUtf8Bytes(challenge.message)), account],
  });
  const response = await fetch(Constants.session, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ address: account, signature }),
  });
  if (!response.ok) throw new Error("The sign-in was refused");
  const session = await response.json();
  sessionStorage.setItem(storageKey(account), JSON.stringify(session));
  return session.token;
};

/**
 * The session token of an account, signing in if there is none yet.
 * @param {*} account the wallet to sign in with
 * @param {*} renew true to sign in again even if a token is stored
 */
export const sessionToken = (account, renew = false) => {
  if (!renew) {
    const token = storedToken(account);
    if (token) return Promise.resolve(token);
  }
  const key = account.toLowerCase();
  if (!signingIn[key]) {
    signingIn[key] = signIn(account).finally(() => {
      delete signingIn[key];
    });
  }
  return signingIn[key];
};

/**
 * fetch for the routes that ask for a session: adds the token of the account
 * that is logged in, and signs in again once if the backend no longer accepts
 * it (tokens expire, and stop working when the backend restarts).
 */
export const apiFetch = async (url, options = {}, account) => {
  const who = account || sessionStorage.getItem("accountId");
  if (!who) throw new Error("No account is logged in");
  const call = async (renew) =>
    fetch(url, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(options.headers || {}),
        Authorization: "Bearer " + (await sessionToken(who, renew)),
      },
    });
  let response = await call(false);
  if (response.status === 401) response = await call(true);
  return response;
};
