# Testnet deployment report — 9 November to 5 December 2026

The contracts went through three versions. The first deployment (9 November)
was the unmodified source; it exposed the contract problems listed in
"Contract fixes" below. The second (10 November) fixed those. The third
(12 November) changed the auction rules to match the threat model described in
the paper and removed the penalty. A small addition later the same day made
the contract record when each delivery is confirmed, which meant deploying
once more; that final deployment is the current one on all three networks, and
the addresses, test counts and gas figures in the 12 November section are its
own. On 27 November the latency of the auction workflow was measured on that
deployment; nothing was redeployed. On the morning of 3 December a fourth
version took the pick-up address and the patient's condition off the chain and
kept a level of care on it. That evening a fifth version moved the level of
care into the committed trip record too, so that a tender carries a commitment
and nothing else about the trip, and gave the backend a sign-in. The fifth
version is the current one: its `Auctions` contract is deployed on all three
networks, with the earlier data re-created on it: on Sepolia and Fuji that
evening, on Amoy on 5 December (first section below).
From the 27 November section down, "current" and "deployed" mean the
12 November deployment.
The sections after the 12 November one are the 9–10 November record and are out of date
wherever they mention penalties, deposits or the order of reveals.

## 5 December 2026: Amoy's earlier tenders re-created on the current contract

Nothing was deployed and no code changed. The Amoy deployer had test POL
again (6.16), which is what the evening of 3 December had been waiting for.
`Auctions` at `0x7476F652230dd593f30B614b87e7d5637b9Bb626`, empty until
then, now holds the 21 tenders and 38 bids of the contract of 12 November
(`0xa67993678d19753F8fDa84159887D492e8041BCB`).

* `node fund-roles.js amoy`, then `node e2e.js amoy
  migration/amoy-e2e-trips.json`: tenders 0 to 4, with the trip records of
  the old tenders 0 to 4. All 85 checks pass (13:57 to 14:31 UTC).
* `node migrate.js amoy replay --db <database of the 12 November
  deployment>`: tenders 5 to 20 in two groups of eight, each tender with two
  bids, both revealed, a winner and a confirmed delivery, and 15-minute
  bidding and reveal periods. The reveal policy was relaxed for the replay
  and put back to 3 failed reveals / 30 days / 30 days. Ended 15:33 UTC.
* `node migrate.js amoy verify`: 21 tenders, 38 bids (none still sealed) and
  9 accounts compared with the old contract, no differences; the contract
  holds no escrow, as before. Of the 21, 18 are closed (delivered), 1 is
  reclaimed, 1 retracted and 1 unawarded.
* `node migrate.js amoy database`: `ais-amoy-7476f652.sqlite` has 5 users
  and 21 trip records. The address of each record is the one the old tender
  held on chain, and its level of care is the old severity, mapped as in the
  morning section of 3 December.
* `node api-test.js amoy`: 24 checks, all pass, now with the full data. The
  hirer account is given 5 of the 21 records (the tenders it posted; the
  other 16 belong to the agent hirer of the latency runs), each provider
  account 3, the facility account and an unregistered account none, and
  every record given opens its tender's commitment.

The base fee stayed at 30 gwei, so every call paid 56 gwei and the scripts
never had to hold back. The day's work cost 1.18 POL; 4.98 POL is left, 4.61
of it at the deployer. The gas figures of the end-to-end run are in the Amoy
column of the gas table of the next section.

## 3 December 2026, evening: the level of care joins the commitment; the backend decides who is shown a record

### What changed

In `Auctions.sol` (`Accounts.sol` is unchanged, and the `Accounts` contracts
deployed that morning were kept):

* `postTender(timeLimit, revealTime, deliveryTime, tripCommitment,
  allowedHospitals)`. The `LevelOfCare` enum and the tender's `levelOfCare`
  field are gone. About the trip, a tender now holds the commitment and
  nothing else.
* The commitment covers the level of care as well:
  `keccak256(abi.encode(street, city, state, zipCode, levelOfCare, nonce))`,
  the level of care by its name ("Ambulatory", "Wheelchair", "Stretcher",
  "Basic Life Support", "Advanced Life Support"), the nonce random and 256
  bits long. It is computed off chain; the contract never sees the record or
  the nonce.
* Everything else is byte for byte the code of 12 November.

In the application:

* **Database.** The table `TripRecords` replaces `Patients`. Its primary key
  is the tender id; a row holds the pick-up address, the level of care, the
  nonce and the commitment. (Before, tender N was row N+1 of a table that
  also had unused columns for a patient's name, age and gender.) Stored bids
  (`Salts`) are keyed by tender id too.
* **Sign-in.** The backend issues a short message, the wallet signs it
  (`personal_sign`, no transaction), and the backend answers with a token
  that is valid for twelve hours (`backend-api/session.js`). The routes for
  trip records and stored bids answer only with a token.
* **Who is given a record** is decided by the backend from the contracts
  (`backend-api/chain.js`), not by the page: the account that posted the
  tender; a registered provider that is not suspended, while the tender can
  be bid on; a provider that bid on the tender or won it. Nobody else is
  given anything of it: not a delivery verifier, not an administrator, not
  another hirer, not a provider looking at a tender it did not bid on once
  bidding has closed. (That morning the page decided, the API answered
  anyone, and facilities and non-bidders were shown the city and state.)
* **Storing a record.** `POST /api/trip-records` accepts a record only from
  the account that posted the tender on chain and only if the record opens
  the commitment the tender carries.
* **Stored bids** are returned to, and written by, the account that placed
  them and no other.
* **Pages.** A hirer's and a provider's dashboard show the address and the
  level of care of a record only after checking it against the tender's
  commitment; otherwise the cell says "Not shown to this account", "Not in
  this database" or that the record does not match. The facility dashboard
  lists trips from the chain (tender id, provider, due date, confirmation)
  and asks for no record. The provider's list of placed bids has a "Level of
  Care" column.
* **Dev wallet.** The backend signs, for the test accounts, the sign-in
  message it has just issued itself, and still no other message.
* **Scripts.** `trip-record.js` seals address and level of care together;
  `e2e.js`, `seed-demo.js`, `latency.js`, `sync-db.js` and `migrate.js`
  follow; `api-test.js` is new (below). `deploy.js <network> --accounts
  <address> <tx hash>` was used to deploy `Auctions` alone.

### Deployed contracts

| Network | Contract | Address | Block | Gas |
| --- | --- | --- | ---: | ---: |
| Sepolia | Auctions | `0xAdc6EEA6a72566d396049f33Fd450DEb17291289` | 12265117 | 28,883,292 |
| Amoy | Auctions | `0x7476F652230dd593f30B614b87e7d5637b9Bb626` | 54507048 | 4,085,586 |
| Fuji | Auctions | `0x1ee8AA89081502015b4Fc30D2Af70A92e2F69081` | 62042427 | 4,079,706 |

The `Accounts` contracts are those of the next section. The code at the six
addresses was compared again with the compiler output that evening and is
identical. The three `Auctions` contracts of the morning (next section) are
superseded and listed under `previous` in `deployments.json`.

**Amoy had the contract and the accounts, and no tenders, until
5 December.** No test POL arrived on 3 December beyond the 1 POL of the
afternoon. The role and agent accounts still held 0.32 POL between them; it
was moved to the deployer (eight transfers), which then had 0.39 POL. The
deployment cost 0.229 POL at 56 gwei and left 0.16. The end-to-end run
(about 0.24 POL) and the replay of the 16 other tenders (about 0.07 POL
each) needed about 1.2 POL more, and were done on 5 December (first
section). In between, the complete Amoy data was on the contract of
12 November (`0xa67993678d19753F8fDa84159887D492e8041BCB`), and 12 of its
21 tenders were also on the contract of the morning of 3 December.

### The earlier data, re-created on the new contracts

Done as in the morning (next section), with the morning's contracts as the
source: tenders 0 to 4 by an end-to-end run with the same trip records, the
others by `migrate.js replay`. The accounts did not have to be registered
again, because the `Accounts` contracts stayed.

| | Sepolia | Fuji | Amoy (5 December) |
| --- | ---: | ---: | ---: |
| Registered accounts (in the kept `Accounts` contract) | 25 | 17 | 9 |
| Tenders | 62 | 156 | 21 |
| Closed (delivered) / reclaimed / retracted / unawarded | 45 / 1 / 1 / 6 | 137 / 1 / 1 / 17 | 18 / 1 / 1 / 1 |
| Open / in progress | 6 / 3 | 0 / 0 | 0 / 0 |
| Sealed bids | 172 | 555 | 38 |
| Of these, never opened and copied as they were | 13 | 21 | 0 |
| Escrow held by the contract | 2,284,000 wei, as before | 0, as before | 0, as before |
| Differences found by `migrate.js verify` | none | none | none |

Amoy's column is the run of 5 December (first section). Its source was the
contract of 12 November, the only one with all 21 tenders, so its trip
records were made from the addresses and severities that contract holds on
chain.

Fuji's 156 are the 155 tenders of the 12 November deployment and the trial
tender of that morning. The browser test described below added one more
(id 156), so the Fuji contract now holds 157 tenders, 138 of them closed.

**Trip records.** `migrate.js snapshot` found, for every tender of the
morning's contracts, the record that opens its commitment (in the morning's
databases; on Sepolia in a copy of the hosted one, which was byte for byte
what it had been when the copy was made). Each record was sealed again with
its old nonce in the new form, which adds the level of care that the
morning's tender showed in the clear. So every tender has the same address
and the same level of care as before, behind a new commitment. `verify`
checks that the recorded address, level of care and nonce open the commitment
on the new contract, next to everything it compared in the morning.

**Dates, again.** A replayed tender has the block times of the evening of
3 December. On Sepolia, tenders 7 and 9 (bidding open until 12 and
27 December) kept their three deadlines; tender 5, whose bidding had ended at
19:00 UTC, kept its reveal deadline (4 December, 19:00 UTC) and its due date,
and its two sealed bids can still be opened with the nonces in the database;
tenders 6, 8 and 10, whose periods had ended with no winner determined, are
in that state again. Of the three tenders in progress, tender 13 kept its due
date (12 December); tenders 11 and 12 were overdue and are overdue again.

The databases were rebuilt as in the morning (`migrate.js database`):
`ais-sepolia-adc6eea6.sqlite` has the hosted demo's 13 users, 62 trip records
and 17 stored bids; `ais-fuji-1ee8aa89.sqlite` 5 users and 156 trip records (157 after the
browser test);
`ais-amoy-7476f652.sqlite` 5 users and, since 5 December, 21 trip records.

### What was tested

* `node local-test.js`: 18 of 18 pass. The first test now also asserts that
  no field and no function argument of the contract has a name that could
  hold an address, a level of care or a patient's condition, and that no
  part of the record is in the transaction that posts a tender.
* `node e2e.js` on Fuji (85 checks) and Sepolia (84; the attempt to reclaim
  a tender before it is overdue is left out when the due date has already
  passed, as it had on Sepolia's slower blocks): all pass. On Amoy the run
  followed on 5 December (85 checks, all pass). New or changed
  checks: the trip record and its nonce open the tender's commitment;
  another address or another level of care does not; the tender has no field
  for an address, a level of care or the patient's condition; no part of the
  record is in the transaction.
* `node api-test.js` on Sepolia and Fuji with their full data (24 checks
  each) and on Amoy's contract, empty that evening and with its 21 tenders
  on 5 December: all pass. On Sepolia the hirer account
  was given 16 of the 62 records, `transport1` 14, `transport2` 12 (the two
  tenders still open for bidding, and those each bid on or won), the facility
  account and an unregistered account none, each count equal to what the
  contracts imply; every record given opened its tender's commitment. Without
  a token every route answered 401; a record sent by an account other than
  the tender's hirer was refused (403), as was one from the hirer with
  another address or another level of care (400); a provider's stored bids
  were refused to the other provider and to the hirer (403).
* The Dapp on Fuji, in the browser, one tender from start to finish
  (id 156): posted through the form by the hirer account (the chain holds
  the commitment only; the database row 156 holds "41 Trial Rd, Sampletown,
  Nevada 10001", "Stretcher" and the nonce, and they open the commitment; with
  another level of care they do not); the hirer's list shows the records of
  its own tenders and "Not shown to this account" for another hirer's;
  `transport1` saw the address and the level of care among the available
  tenders, placed a sealed bid, revealed it, and the winner was determined
  from its page; the facility account saw tender id, provider and due date,
  with no request for a record, and confirmed the arrival; the tender is
  closed, delivered on time, and the contract holds nothing. The pages signed
  in without a prompt (the dev wallet), and signed in again by themselves
  when the backend had been restarted. One error was found this way and
  fixed: the provider page still passed a variable that no longer existed.
* The Foundry and Truffle tests were updated to the new `postTender` and not
  run (neither tool is installed here).

### Hosted copy (Cloud Run, Sepolia)

Redeployed that evening as revision `scefsta-00010-qwm`, against the new
Sepolia `Auctions` contract and with `ais-sepolia-adc6eea6.sqlite` (13 users,
62 trip records, 17 stored bids) as its database. Who can open the service
was not changed. Checked afterwards, without sending a transaction:

* The scripts of its pages name the current `Auctions` address and neither
  of the two it replaced.
* Without a sign-in the routes for trip records and stored bids answer 401,
  and the former `/api/patients` 404.
* Signed in as each test account, the backend gave the hirer 16 of the 62
  records, `transport1` 14, `transport2` 12, the facility account and an
  unregistered account none, as the contracts imply; every record opened its
  tender's commitment. The hosted dev wallet signed the sign-in message the
  backend had just issued and refused another message.
* A record sent by a provider was refused (403), as was one from the hirer
  with another address (400), and the stored record stayed as it was. A
  provider's stored bids were refused to the other provider (403).
* In the browser: the hirer's list shows the address and the level of care
  of its tenders; `transport1`'s list of available tenders shows them for
  the six tenders it lists; the facility page shows tender id, provider and
  due date, and no address or level of care anywhere.

**Labels, later that evening.** The DApp's labels were brought in line with
the paper's vocabulary of scheduled patient transportation; neither the
contracts nor the API changed. The landing page's subtitle is "Blockchain for
Scheduled Patient Transportation". The providers' page is headed "Transports /
Transportation Providers". The administrator's list of hirers that are
organizations is headed "Organization Initiators", with the columns
"Organization" and "Unit", and the form that adds one asks for the same. The
profile page says "Organization", "Unit" and initiator type "organization".
The About page describes the auction, the roles and what is public. The
database keeps its column names (`policeDept`, `stationNumber`) and its type
value. One sample provider of the hosted demo was renamed in the hosted
database, to "Lakeside Medical Transport" (the hosted file was pulled first
and was byte for byte the local one), and `sample-data.js` hands out the new
name. Redeployed as revision `scefsta-00012-cp4`, access setting unchanged, no
transaction sent. Checked on the hosted pages: the subtitle, the About page,
the providers' heading, the administrator's hirer and provider lists, and the
hirer's profile; and again that trip records are refused without a sign-in
and that each test account is given the records the contracts imply.

### Gas used (average per call, from the e2e runs of that evening)

| Function | Sepolia | Fuji | Amoy (5 December) |
| --- | ---: | ---: | ---: |
| `postTender` | 1,378,145 | 316,645 | 357,155 |
| `secretBid` | 334,071 | 102,555 | 132,515 |
| `revealBid` | 151,851 | 69,425 | 99,668 |
| `determineWinner`, two reveals | 169,808 | 73,488 | 102,888 |
| `determineWinner`, one reveal | 164,666 | 68,346 | 91,026 |
| `determineWinner`, one reveal, one failed reveal with suspension | 511,350 | 151,170 | 195,690 |
| `determineWinner`, no bids (refund) | 53,188 | 49,288 | 68,608 |
| `verifyDelivery` | 179,840 | 96,536 | 129,536 |
| `reclaimTender` | 48,332 | 44,832 | 64,152 |
| `retractTender` | 46,151 | 42,651 | 58,611 |
| `setRevealPolicy` | 63,297 | 47,597 | 54,317 |

`postTender` was 1,488,767 on Sepolia and 339,247 on Fuji that morning, with
the level of care in the tender, and 1,827,367 and 413,644 with the address on
chain: 25% and 23% less than then. On Amoy, whose run on this contract was
made on 5 December, it was 383,112 that morning and 470,109 with the address
on chain: 24% less than then. At 56 gwei that is 0.020 POL to post a tender.

## 3 December 2026, morning: patient data off chain; contracts redeployed (`Auctions` superseded that evening)

### What changed

In `Auctions.sol` (`Accounts.sol` is unchanged):

* `postTender(timeLimit, revealTime, deliveryTime, levelOfCare, tripCommitment,
  allowedHospitals)` replaces the version that took the pick-up address, city,
  state, ZIP code and a severity as text. A tender now stores a level of care
  (`enum LevelOfCare { Ambulatory, Wheelchair, Stretcher, BasicLifeSupport,
  AdvancedLifeSupport }`) and a `bytes32 tripCommitment`; a zero commitment is
  rejected ("Empty trip commitment").
* The commitment is computed off chain, like a bid commitment:
  `keccak256(abi.encode(street, city, state, zipCode, nonce))` with a random
  256-bit nonce. The contract never sees the record or the nonce.
* Bidding, reveal, winner determination, delivery, reclaim and the reveal
  policy are byte for byte the code of 12 November.

In the application:

* The tender form asks for the pick-up address, a level of care and the
  auction terms. The fields about the patient's condition (emergency type,
  injuries, mechanism of injury, severity) are gone.
* The trip record (address, nonce, commitment) is row N+1 of the backend
  database for tender N. The full address is shown to the hirer who posted
  the tender and to the registered providers: to all of them while the tender
  is open, because a provider has to know where the trip starts to decide on
  a bid, and afterwards to those that bid on it or won it. A provider's page
  shows an address only if the stored record opens the commitment on chain.
  Facilities, and providers looking at a finished tender they did not bid on,
  are shown the pick-up area (city and state) and the level of care. (As
  first deployed that morning, providers saw only the area until they had won
  the tender; this was changed the same day.)
* The scripts keep the records of the tenders they post in
  `trip-records/<network>-<contract>.jsonl` (git-ignored), from which
  `sync-db.js` fills the database.

### Deployed contracts

| Network | Contract | Address | Block | Gas |
| --- | --- | --- | ---: | ---: |
| Sepolia | Accounts | `0x67471860d9F136e359BCCE740e445F68eB5a924F` | 12264219 | 13,232,067 |
| Sepolia | Auctions | `0xb8c84C3D31566a79D2ae4Ff766393547587c0E97` | 12264221 | 29,510,916 |
| Amoy | Accounts | `0x1c4511B46D0C7B953476fA06A29f8570343bBF6d` | 54494438 | 1,922,209 |
| Amoy | Auctions | `0x1f5326913Ff8C9E296B7b7896416B466eBd6b4E0` | 54498924 | 4,173,152 |
| Fuji | Accounts | `0x86539f2da69908F29b4Cf8075d87e418420446de` | 62034015 | 1,905,409 |
| Fuji | Auctions | `0xfb79c4b665b78C608Fc3ae1D71De2abf870A220A` | 62034019 | 4,167,272 |

The code at the six addresses is identical to the compiler output of the
source (compared on 3 December, with and without the trailing metadata hash).
The contracts they replace are listed under "Deployed contracts (current)" in
the 12 November section and under `previous` in `deployments.json`.

**Amoy was deployed in two steps, and its earlier data is not all there
yet.** `Accounts` went out in the morning during a burst of traffic, at the
fee the node suggested: 178 gwei against a base fee of 30, 0.343 POL instead
of about 0.11, which left the deployer too little for `Auctions`. The scripts
now offer a fixed tip on Amoy and wait while the base fee is above a limit
(`fees` in `networks.js`), and `node deploy.js amoy --accounts <address>
<tx hash>` deploys `Auctions` against an `Accounts` contract that already
exists. `Auctions` followed in the afternoon at 56 gwei (0.234 POL), after
1 POL more had arrived from the faucet.

With that, the accounts held 1.33 POL, and the end-to-end run plus the replay
of the 16 other tenders cost about 1.5 at 56 gwei. So the work was split: the
end-to-end run (tenders 0 to 4) and the replay of tenders 5 to 11 are done and
compared with the old contract; tenders 12 to 20 (nine, all closed, two bids
each) remain. For this, `migrate.js replay` got `--tenders <n>`, and it now
gives the accounts of a group of tenders what the group will cost them, from
the deployer, before it posts any of them (or stops there if the deployer
cannot). At the end of the day the accounts held 0.40 POL, 0.08 of it at the
deployer; the last nine tenders need about 0.6 POL more.

That afternoon Amoy's blocks were full, and the base fee 60 to 90 gwei, for
six or seven minutes in every fifteen. The scripts wait through those
stretches, so on Amoy the bidding and reveal periods of the end-to-end run and
of the replay were set to 15 minutes each, and the delivery period to 30; the
group of seven tenders took about 40 minutes.

The first partial replay ended with an error ("out of result range") after
all of its transactions had gone through: the closing pass over all tenders
asked the new contract's list for a tender it does not have yet, and an
ethers `Result` throws when indexed past its end. The list is now copied to
an array first. `replay --tenders 0` then ran the closing pass alone, which
put the reveal policy back (3 failed reveals / 30 days / 30 days) and made
the comparison.

### The earlier data, re-created on the new contracts

The contracts have no import function, so `migrate.js` sent everything again
through the contracts' own functions, each call from the account that made it
the first time: the accounts were registered again by the `superAdmin`,
tenders 0 to 4 were re-created by an end-to-end run with the old pick-up
addresses, and the other tenders were posted, bid on, revealed, awarded and
delivered again in the order of their ids.

| | Sepolia | Fuji | Amoy, so far |
| --- | ---: | ---: | ---: |
| Registered accounts | 25 | 17 | 9 |
| Tenders | 62 | 155 | 12 of 21 |
| Closed (delivered) / reclaimed / retracted / unawarded | 45 / 1 / 1 / 6 | 137 / 1 / 1 / 16 | 9 / 1 / 1 / 1 |
| Open / in progress | 6 / 3 | 0 / 0 | 0 / 0 |
| Sealed bids | 172 | 555 | 20 of 38 |
| Of these, never opened and copied as they were | 13 | 21 | 0 |
| Escrow held by the contract | 2,284,000 wei, as before | 0, as before | 0, as before |
| Differences found by `migrate.js verify` | none | none | none in the 12; tenders 12 to 20 missing |

`verify` compares every tender of the old contract with the new one: status,
hirer, winner, escrowed amount, winning bid, allowed facilities, bidders in
their order, each bid's amount and whether it was revealed, on-time and late
delivery flags, the deadlines of the tenders still open, the level of care,
the pick-up address in the script's journal, and for the accounts their
roles, failed-reveal counts and the reveal policy.

What is not the same:

* **Dates.** A replayed tender has the block times of 3 December. On
  Sepolia, the three open tenders whose bidding was still running kept their
  three deadlines, and the two tenders in progress whose due dates were still
  ahead kept them. The three open tenders whose periods had already ended
  with no winner determined, and the tender in progress that was already
  overdue, are in that state again, with deadlines of 3 December.
* **Commitments of some bids.** A bid placed through the Dapp was placed
  again with the nonce stored in the old database, so its commitment is the
  old one. A bid placed by a script whose nonce was not kept got a new nonce
  for the same amount. Bids that were never opened were copied bit for bit;
  they open with the old nonce, because a commitment covers the tender id
  and the bidder, not the contract.
* **Severity became a level of care**: Low to Wheelchair, Medium to
  Stretcher, High to Basic Life Support, Critical to Advanced Life Support.
  The demo's descriptions of injuries (16 rows of the hosted database) were
  not carried over; the new form has no such field.
* **Tenders 0 to 4** are a fresh end-to-end run with the same addresses and
  outcomes, not a transaction-by-transaction replay.
* **One more tender on Fuji** (id 155): posted through the Dapp to check the
  new form, left without bids and closed unawarded, escrow returned.

One wave of the Sepolia replay skipped five delivery confirmations, because
the public endpoint answered a read from a node that did not yet have the
block of the winner determinations. The script now reads at a block no older
than its last receipt, and ends with a pass that finishes what a wave left;
that pass confirmed the five deliveries within their due dates.

The databases were rebuilt from the old ones (`migrate.js database`): the same
users, the stored bid nonces of the tenders that have them (17 on Sepolia),
and one trip record per tender with the address the old contract held on
chain (on Amoy: 5 users and, so far, 12 trip records). On Sepolia the starting point was a copy of the hosted demo's
database, which had not changed since 12 November.

### What was tested

* `node local-test.js`: 18 of 18 pass, among them that a tender puts a
  commitment on chain and nothing of the trip record.
* `node e2e.js` on Sepolia, Fuji and Amoy: all checks pass (89 on Amoy). New
  checks: a tender without a commitment is rejected; the tender has no field
  for an address or the patient's condition; no part of the pick-up address
  is in the transaction that posted the tender; the record and its nonce
  open the commitment.
* The Dapp on Fuji, in the browser: a tender posted through the form (the
  chain holds level of care and commitment, the database the address and the
  nonce, and the two match); the hirer sees the full address of its own
  tenders and the area of the others; a provider and a facility see
  "Lakeview, Iowa" and the level of care (the provider under the morning's
  rule; it would now see the address of an open tender); winner determination
  from the hirer's dashboard.
* The Foundry and Truffle tests were updated to the new `postTender` and not
  run (neither tool is installed here).

### Hosted copy (Cloud Run, Sepolia)

Redeployed twice on 3 December with `node cloudrun/deploy.js`: for the new
contracts (revision `scefsta-00008-7l2`) and again that afternoon for the
change that shows registered providers the pick-up address (now revision
`scefsta-00009-4fm`); same address and access setting as before. It runs
against the new Sepolia contracts and starts from
`ais-sepolia-b8c84c3d.sqlite`, built from the previous hosted database
rather than seeded again: the same 13 users and 17 stored bids, and 62 trip
records, one per tender, with the addresses the old contract held on chain.

Checked on the hosted copy: the landing page answers; the API returns the 62
trip records, and its area view carries no street address, ZIP code or
nonce; the page scripts name the new Auctions address and not the previous
one. In a browser, the initiator dashboard lists the 62 tenders (six open)
with the "Level of Care" column and the full pick-up address of its own
tenders. On the first of the two revisions `transport1` saw city and state
for the six open tenders, the full address for the two in-progress tenders it
had won (11 and 13) and only "Glenwood, Wisconsin" for tender 12, which
`transport2` won. On the second it sees the full address of the six open
tenders, and the facility account still sees city and state only; a local
copy of the same build against the Sepolia contracts showed `transport1` the
full address on its nine placed bids too, tender 12 among them (it bid there
and lost). No transaction was sent from the hosted copy.

### Gas used (average per call, from the e2e runs of 3 December)

| Function | Sepolia | Amoy | Fuji |
| --- | ---: | ---: | ---: |
| `postTender` | 1,488,767 | 383,112 | 339,247 |
| `secretBid` | 334,075 | 132,511 | 102,555 |
| `revealBid` | 151,848 | 99,671 | 69,425 |
| `determineWinner`, two reveals | 169,808 | 103,364 | 73,964 |
| `determineWinner`, one reveal | 164,666 | 91,026 | 68,346 |
| `determineWinner`, one reveal, one failed reveal with suspension | 511,350 | 195,690 | 151,170 |
| `determineWinner`, no bids (refund) | 53,188 | 68,608 | 49,288 |
| `verifyDelivery` | 179,818 | 129,514 | 96,514 |
| `reclaimTender` | 48,332 | 64,152 | 44,832 |
| `retractTender` | 46,151 | 58,611 | 42,651 |
| `setRevealPolicy` | 63,297 | 54,317 | 47,597 |

`postTender` was 1,827,367 on Sepolia, 470,109 on Amoy and 413,644 on Fuji
with the address on chain: 18 to 19% less now. On Amoy gas cost 56 gwei (base
fee 30, tip 26): 0.021 POL to post a tender, 0.007 to place a bid or to
confirm a delivery.

## 27 and 28 November 2026: latency measurements on the deployed contracts

No contract was changed or redeployed. `latency.js` ran against the current
deployments (addresses below) between 19:25 and 20:23 UTC on 27 November, and
again on Amoy on 28 November (14:49 to 14:52 UTC) for two more window lengths;
results and method are in [`../plots/latency`](../plots/latency).

What it added to each deployment:

| | Sepolia | Amoy | Fuji |
| --- | ---: | ---: | ---: |
| Agent accounts registered (hirer, verifier, providers) | 12 | 4 | 12 |
| Tenders posted | 46 (ids 16 to 61) | 16 (ids 5 to 20; the last 8 on 28 November) | 149 (ids 6 to 154; the first 11 are a pilot) |
| Of these, delivered and paid / closed unawarded | 41 / 5 | 16 / 0 | 134 / 15 |
| Transactions of the measured auctions | 433 | 112 | 1,438 (plus 91 in the pilot) |
| Gas price paid | 0.01 gwei | 56 gwei | 0.000001 gwei |

* The agent accounts are the `bench` entries of `accounts.json`; the same
  addresses are used on all three networks and are listed in the first line of
  each file in `../plots/latency/raw`. The role accounts (`initiator`,
  `transport1`, `transport2`, `facility`) were not used; their records are
  unchanged.
* For the length of each run `setRevealPolicy` raised the failed-reveal limit
  to 1,000,000 and the previous policy was restored at the end: 3 / 30 days /
  1 hour on Sepolia, 3 / 30 days / 30 days on Amoy and Fuji (read back from
  the contracts after the runs).
* Nothing from the runs is held in escrow. The Sepolia contract's balance
  (2,284,000 wei) is the escrow of the demo's open and in-progress tenders.
* Amoy: gas cost 56 gwei (base fee 30 gwei), against 33 gwei on 12 November.
  Each batch of eight auctions with its setup used about 0.54 POL. After a
  faucet claim of 1 POL and the second batch on 28 November, the deployer holds
  0.52 POL and the four agent accounts 0.10 POL.
* `sync-db.js` ran after each run, so the local databases have a placeholder
  patient for each new tender. The hosted demo's database (Sepolia) is a
  separate file and does not have them until it is synchronised
  (`cloudrun/db.js pull`, `sync-db.js sepolia`, `cloudrun/db.js push`).

## 12 November 2026: auction rules aligned with the paper's threat model

### What changed in `Auctions.sol`

| Topic | 10 November version | Now |
| --- | --- | --- |
| Commitment | `keccak256(bid + nonce)`: a hash of the sum, so one commitment opened to any bid, and it could be copied by another bidder. Nonce of 48 bits | `keccak256(abi.encode(tenderId, bidder, bid, nonce))` with a 256-bit nonce (`commitmentOf`). A commitment opens to one bid only, for one bidder, on one tender |
| Periods | Hirer chose the bidding period; the reveal period was a constant (60 s) | `postTender(timeLimit, revealTime, deliveryTime, …)`: the hirer sets both. Commitments while `t < tc`, reveals while `tc <= t < tr`, by block timestamp |
| Winner | A running lowest bid updated by every reveal; the earlier reveal won a tie | `revealBid` only records the bid. `determineWinner(tenderId)`, callable by anyone once `t >= tr`, picks the lowest revealed bid; a tie goes to the earlier commitment. The order of reveals has no effect |
| Not revealing | No consequence | Recorded per address at winner determination (`getFailedReveals`, event `RevealFailed`). `failedRevealLimit` failed reveals within `failedRevealWindow` suspend the address for `suspensionPeriod` (`suspendedUntil`, `isSuspended`); `secretBid` rejects a suspended address. Defaults 3 / 30 days / 30 days; admins change them with `setRevealPolicy` |
| Retraction | Allowed until the first reveal landed, with no time limit | Only while `t < tc` |
| No valid reveal | Tender stayed open; the hirer had to retract it | `determineWinner` closes it as `Unawarded` (new status 5) and refunds the hirer |
| Penalty | Every bidder deposited the tender's penalty with the bid; refunded to non-winners, paid to the hirer on a late or missing delivery | Removed. Nobody deposits anything. A delivery is paid the bid whether on time or late; an undelivered job can be reclaimed after the due date, as before |
| Delivery record | Confirming a delivery only closed the tender; when it was confirmed was not stored, so a late delivery looked like any other | `verifyDelivery` stores the block time in the tender (`deliveryDate`, right after `dueDate`; zero until then) and emits `DeliveryVerified(tenderId, provider, deliveryDate, dueDate)`. A delivery was late if `deliveryDate > dueDate`. A missed delivery is a `Reclaimed` tender: it keeps the winning provider's address and has no delivery time |

Interface changes for anything that calls the contracts: `postTender` has a
`revealTime` argument and no `penalty`; `secretBid(uint256, bytes32)` and
`revealBid(uint256 tenderId, uint256 bid, uint256 nonce)` are not payable and
the reveal takes no bid index; `determineWinner`, `commitmentOf`,
`setRevealPolicy`, `getFailedReveals`, `isSuspended`, `suspendedUntil`, `bids`
and the three policy getters are new; `withdrawDeposit`, `depositHeld`, the
`penalty` and `bidHashArray` tender fields are gone; the tender details have a
new `deliveryDate` field after `dueDate`, and the `DeliveryVerified` event is
new.

Two things about late and missed deliveries are as they were. Once the due
date has passed, the hirer may reclaim and the facility may still confirm: the
late provider is paid in full only if the confirmation is mined before a
reclaim. And nothing removes a provider automatically: the record is there for
an administrator, who removes a provider from the registry by hand (Admin
page, Transports).

Not changed: the bid and its nonce are still saved in the backend database
when a bid is placed (table `Salts`, now as text: a 256-bit nonce does not fit
a number column), and the API that returns them still asks for no sign-in.

### Deployed contracts (current)

| Network | Contract | Address |
| --- | --- | --- |
| Ethereum Sepolia | Accounts | [`0xEF2486576172193Ae9a407ee2A7d8424E8c1B615`](https://sepolia.etherscan.io/address/0xEF2486576172193Ae9a407ee2A7d8424E8c1B615) |
| Ethereum Sepolia | Auctions | [`0x617435AB5aDb401E2BCb90F7Ff06e8785Ed67f92`](https://sepolia.etherscan.io/address/0x617435AB5aDb401E2BCb90F7Ff06e8785Ed67f92) |
| Avalanche Fuji | Accounts | [`0x761A33762092E51f2CdaaF9A34543dD24EFD11D3`](https://testnet.snowtrace.io/address/0x761A33762092E51f2CdaaF9A34543dD24EFD11D3) |
| Avalanche Fuji | Auctions | [`0xA8e64e2568F0088d73209148a4D6462f0b6ED094`](https://testnet.snowtrace.io/address/0xA8e64e2568F0088d73209148a4D6462f0b6ED094) |
| Polygon Amoy | Accounts | [`0x6826734bCB9eA591Eb7018f30B8ce2f5a470a1F4`](https://amoy.polygonscan.com/address/0x6826734bCB9eA591Eb7018f30B8ce2f5a470a1F4) |
| Polygon Amoy | Auctions | [`0xa67993678d19753F8fDa84159887D492e8041BCB`](https://amoy.polygonscan.com/address/0xa67993678d19753F8fDa84159887D492e8041BCB) |

The first deployment of 12 November, the same contracts without the delivery
record, is superseded: Auctions at `0x255b9c373b407245293788A6AAf86d891c71D15e`
on Sepolia and `0xB1E17855eEC6D6f83f9548112A694414CF8760f3` on Fuji (listed
under `previous` in `deployments.json`). It was never on Amoy.

Amoy was deployed last, after a faucet claim: its deployer held about 0.06 POL
and the two deployments cost 0.22 POL at 33 gwei. Until then it carried the
10 November contracts. All tenders from its test run are settled, the contract
holds nothing and the failed-reveal rule is at its default.

### What was tested

**Local unit tests, `node local-test.js` — 17/17 pass.** In-memory chain with
time travel: what a commitment binds (changed bid with shifted nonce, copied
commitment, reuse on another tender: all rejected); commit accepted at
`tc - 1` and rejected at `tc`; reveal accepted at exactly `tc` and at
`tr - 1`, rejected at `tr`; winner determination rejected at `tr - 1` and
accepted at exactly `tr`; lowest bid wins in either reveal order and whoever
triggers the determination; equal bids go to the earlier commitment in either
reveal order; retraction only before `tc`; unawarded tender and refund; failed
reveals recorded and public; suspension at the limit, bidding blocked until it
ends, failed reveals outside the rolling window not counted; payouts with
nothing deposited; the confirmation time recorded in the tender and in the
event, on or before the due date for an on-time delivery and after it for a
late one that is still paid in full; reclaim only after the due date, leaving
the provider's address and no delivery time on the tender.

**Live check, `node e2e.js <network>` — passes on Sepolia, Fuji and Amoy** (83
transactions and checks on Sepolia and Fuji, 12 of them calls that must be
rejected; 84 and 13 on Amoy, where one more optional check had time to run). Five tenders per run: A
(both reveal; a bystander determines the winner; lowest wins; delivered on
time, with a confirmation time not after the due date), B (one bidder never
reveals: failed reveal recorded, provider suspended and turned away by
`secretBid`, later free to bid again; job never delivered; reclaimed, the
tender keeping the provider's address and no delivery time), C (retracted
during bidding), D (late delivery, still paid, with a confirmation time after
the due date), E (no bid: unawarded, hirer refunded). Every payout is checked
to the wei and the run ends with the contract holding nothing from it. Each
run leaves one failed reveal on `transport2`'s record and one late and one
missed delivery on `transport1`'s.

**Foundry and Truffle tests** (`foundry/test`, `truffle/test`) were updated
to the new interface and seven Foundry tests were added. The Foundry tests
compile with solc 0.8.21; **neither suite was run**, because Foundry and
Truffle are not installed on this machine.

**The delivery record in the Dapp**, in the browser with the dev wallet,
against the current Fuji contracts (tenders 0 to 5 there):

| Step | Role | Result |
| --- | --- | --- |
| Tender Dashboard: new "Delivery Confirmed" column, right after "Delivery Due Date" | initiator | The on-time tender shows its confirmation time; the late one shows the time followed by "(late)"; the reclaimed one shows "Not delivered"; the retracted and unawarded ones are blank |
| Admin page, Transports: new "Late Deliveries" and "Missed Deliveries" columns, next to the failed reveals | superAdmin | transport1: 1 late, 1 missed, 0 failed reveals; transport2: 0, 0 and 1 failed reveal, as the e2e run left them |
| Accepted Patients: new "Delivery Confirmed" column | facility | Same times as on the hirer's list, the late one marked "(late)"; the pending and incoming lists do not have the column |
| Confirm the arrival of a patient whose tender is in progress (tender 5) | facility | Mined; "Patient successfully verified! Funds have been transferred!"; the patient moved to Accepted Patients with its confirmation time, about half an hour before the due date |

The transport pages and the bid, reveal and winner popups were not driven
again: their code did not change after the checks below.

**Through the Dapp, the auction rules**, checked the same way earlier on 12
November against that day's first Fuji deployment (tenders 5 to 7 there),
whose contract differs from the current one only in not recording the delivery
time:

| Step | Role | Result |
| --- | --- | --- |
| Post a tender with the changed form (no penalty field; new "Reveal Period (Minutes)" field: auction 4 min, reveal 3 min) | initiator | Mined; on chain the reveal deadline is 180 s after the commit deadline |
| Place sealed bids of 90000 and 80000 wei on a tender | transport1, transport2 | Both mined with nothing paid; the 256-bit nonces were saved, and each commitment on chain equals the hash of (tender, bidder, bid, saved nonce) |
| Retract a tender after its auction end date | initiator | Refused: "Bidding period is over" |
| "Determine Winner" on a tender nobody bid on, after its reveal date | initiator | Mined; the popup reports that no valid bid was revealed and that the funds were returned; tender `Unawarded` |
| "Reveal Bid" and "Determine Winner" before their time | transport1 | Refused: "Tender under auction", "Reveal period is not over" |
| Reveal the 90000 bid during the reveal period; the 80000 bid is left unrevealed | transport1 | Mined; the bid shows as revealed on chain |
| "Determine Winner" after the reveal date | transport1 | Mined; the popup announces the 90000 bid as the lowest revealed one and that this account won |
| Admin page, Transports: set the rule to 1 failed reveal / 1 h / 0.1 h beforehand, and back to 3 / 720 h / 720 h afterwards | superAdmin | Both mined; the table shows 2 failed reveals and a "Suspended Until" time for transport2, 0 for transport1 |
| Place a bid while suspended | transport2 | Refused in the form: "This account is suspended from bidding until …" |
| Confirm the patient's arrival | facility | Mined; winner paid, tender `Closed` |

Not driven in the browser: the reclaim popup and the "Tenders In Progress"
winner check (their code changed only in the wording of messages), and
MetaMask (the dev wallet was used throughout). These steps were run on the
development server. On the current Fuji contracts every tender is settled (the
contract holds nothing) and the rule is at its default; `transport2` has one
failed reveal on record there, `transport1` one late and one missed delivery.

### Hosted copy (Cloud Run, Sepolia)

Redeployed twice on 12 November with `node cloudrun/deploy.js`, once per
Sepolia deployment (now revision `scefsta-00007-dlz`, same address and access
setting as before). It runs against the current Sepolia contracts and started
from a fresh database, filled with `node e2e.js sepolia` and
`node seed-demo.js sepolia` before the upload: 16 tenders (six open, with
auctions closing between 19 November and 27 December 2026 and one-day reveal
periods; three in progress, due by 12 December; four delivered, one of them
late; one each reclaimed, retracted and unawarded), 17 stored bids, eight
extra organisations. The seeding script set the failed-reveal rule there to
three failed reveals within 30 days and a **one-hour** suspension, so that a
shared demo with two provider accounts cannot be locked for a month. From the
e2e run, `transport2` starts with one failed reveal and `transport1` with one
late and one missed delivery.

Checked on the hosted copy after the second redeployment: the landing and
initiator pages answer; the API returns the 16 patient records and the 17
stored bids (66-character nonces); the page scripts name the current Auctions
address and not the previous one; in a browser, the initiator dashboard lists
the 16 tenders with the "Delivery Confirmed" column (a time for the on-time
delivery, a time marked "(late)" for the late one, "Not delivered" for the
reclaimed one), and the Admin page's Transports table shows 1 late and 1
missed delivery for `transport1` and 1 failed reveal for `transport2`. The
transport dashboard and its popups were checked on the first redeployment and
not again. No transaction was sent from the hosted copy.

### Gas used (average per call, from the e2e runs)

| Function | Sepolia | Amoy | Fuji | Fuji, 10 November version |
| --- | ---: | ---: | ---: | ---: |
| postTender | 1,827,367 | 470,109 | 413,644 | 435,803 |
| secretBid | 334,075 | 132,515 | 102,553 | 141,978 |
| revealBid | 151,937 | 99,760 | 69,511 | 76,318 |
| determineWinner, two reveals | 170,284 | 102,888 | 73,488 | — |
| determineWinner, one reveal and one failed reveal with suspension | 511,350 | 195,690 | 151,170 | — |
| determineWinner, no bids (refund) | 53,188 | 68,608 | 49,288 | — |
| verifyDelivery | 179,818 | 129,514 | 96,514 | 81,588 |
| reclaimTender | 48,310 | 64,130 | 44,810 | 52,458 |
| retractTender | 46,151 | 58,611 | 42,651 | 40,540 |
| setRevealPolicy | 63,297 | 54,317 | 47,597 | — |
| deploy Accounts | 13,232,067 | 1,922,209 | 1,905,409 | 1,905,409 |
| deploy Auctions | 33,329,435 | 4,707,439 | 4,701,559 | 4,028,587 |

At Amoy's gas price that day (33 gwei) the calls cost between 0.002 POL
(retract, reclaim) and 0.016 POL (posting a tender); confirming a delivery
cost 0.0043 POL, and the two deployments 0.22 POL. On Sepolia and Fuji the
fees were a negligible fraction of a cent.

Recording the delivery time is what `verifyDelivery` pays for: before it, the
call used 65,040 gas on Sepolia and 69,656 on Fuji. The addition is one new
storage slot and one event, about 27,000 gas on Fuji and about 115,000 on
Sepolia, where a new storage slot is priced far higher (the same gap shows in
`secretBid` and `postTender`).

`determineWinner` loops over the tender's bidders, so its cost grows with
their number: on the local chain, about 115,000 gas for ten revealed bids.
The figures in the paper's Table 6 were measured on the original contracts and
do not describe this version.

## Deployed contracts on 10 November (superseded)

| Network | Contract | Address |
| --- | --- | --- |
| Ethereum Sepolia | Accounts | [`0x0583988901e843DfaB1456C0BDD88E6aAB20c3E1`](https://sepolia.etherscan.io/address/0x0583988901e843DfaB1456C0BDD88E6aAB20c3E1) |
| Ethereum Sepolia | Auctions | [`0xf819dD6C3B8FB90E5bf82785fFE218De83f9Be7A`](https://sepolia.etherscan.io/address/0xf819dD6C3B8FB90E5bf82785fFE218De83f9Be7A) |
| Polygon Amoy | Accounts | [`0x000e505402B9EB8a041746bDd8fFFe9E72cA466e`](https://amoy.polygonscan.com/address/0x000e505402B9EB8a041746bDd8fFFe9E72cA466e) |
| Polygon Amoy | Auctions | [`0xa7b7d18Aa90e5135a21eF12E0e5389106490b202`](https://amoy.polygonscan.com/address/0xa7b7d18Aa90e5135a21eF12E0e5389106490b202) |
| Avalanche Fuji | Accounts | [`0xcf2e105F63275756d9dBB0c8183e113aEA18101E`](https://testnet.snowtrace.io/address/0xcf2e105F63275756d9dBB0c8183e113aEA18101E) |
| Avalanche Fuji | Auctions | [`0x9549d6EF5b36c83dbA8d77c4D0812164fA5082E1`](https://testnet.snowtrace.io/address/0x9549d6EF5b36c83dbA8d77c4D0812164fA5082E1) |

Source: `truffle/contracts/Accounts.sol` and `Auctions.sol`, compiled with solc
0.8.21 (optimizer off). `deployments.json` has the transaction hashes, block
numbers and, under `previous`, the superseded addresses.

The Sepolia contracts were deployed a third time on 10 November (same fixed
source) to start from an empty tender list: tender addresses are stored on
chain, and the earlier test tenders used real place names. The test data there
is now made up at random (`sample-data.js`). The gas and test figures below
for Sepolia come from the second deployment, which it replaced:
`0xc3CA7f0Aa0ED37612DcC548743EF6b3422d201Fc` (Accounts) and
`0x38274122442B8bb4d9F685C8cDD9F239f7F7032c` (Auctions).

Superseded first deployment (original, unfixed source — do not use):

| Network | Accounts | Auctions |
| --- | --- | --- |
| Sepolia | `0x4f34d6779619D2746184F032Bc65FfC2A25dB1E4` | `0x177e5Dd67287C68F331d6EdCE59F326b7043a498` |
| Amoy | `0x14b87ef914B81dABdfE25483C4f5a4Bfc5f4018c` | `0xC9d768e3c0977857746cC67DfD32a26299b3E6FC` |
| Fuji | `0x452a35eC100e4B4FD1E77f8f81B65d628382b0C0` | `0x7c476B1d85f83e7fE30AED5842be3fF251c9406b` |

## Accounts

Private keys are in [`accounts.json`](accounts.json) (git-ignored; testnet use only).

| Name | Address | Origin | Role |
| --- | --- | --- | --- |
| deployers.sepolia | `0xbdB61Ada027eF27ef0709D3848Db1Dd13c96F970` | supplied | superAdmin on Sepolia |
| deployers.amoy | `0x5cb5775931f5820e63D28B6d3f403a2120421969` | created | superAdmin on Amoy |
| deployers.fuji | `0x8ce4a9D2cc66003a89047fF14BA8F231528fDB16` | created | superAdmin on Fuji |
| roles.initiator | `0x3A2Da6ce572951f4B46EecBD3ec592b808f29053` | created | transportation hirer |
| roles.transport1 | `0xDcfC58296dbe9d97D2b53BA9899608b2de4421e3` | created | transportation provider |
| roles.transport2 | `0x2737bd08621Bb9b6CbF161bB0473013A5aeDEFC5` | created | transportation provider |
| roles.facility | `0xb7a0b24dba198F3CF7F7fC5A7F71aF375Ae9cAEb` | created | delivery verifier |

The four role accounts are registered in the current `Accounts` contract on all
three networks and hold gas money from each network's deployer.

Funding of the new deployers: 1 POL from https://faucet.polygon.technology and
0.005 AVAX from https://faucet.zalalena.com/avalanche (both claimed by hand).
After those two deployments and their tests the Amoy deployer held about 0.06
POL, so the 12 November deployment there took a second faucet claim of 1 POL;
after it and its test run the deployer holds about 0.70 POL. Fuji and Sepolia
have plenty.

## Contract fixes

| Problem in the original contracts | Fix |
| --- | --- |
| The first provider to reveal won; every later reveal failed with "Tender not open" | `revealBid` accepts reveals from all bidders until the reveal period ends and keeps the lowest one (the earlier reveal wins a tie). Bidders who do not reveal cannot win |
| The penalty was paid twice, at bid and at reveal | It is deposited once, with the sealed bid. `revealBid` takes no payment |
| On-time delivery paid the bid only; late delivery paid bid + penalty (reversed) | On time: the winner gets the bid plus its deposit back. Late: the winner gets the bid; the deposit goes to the hirer |
| Losing bidders' deposits stayed in the contract for good | New `withdrawDeposit(tenderId)`: any bidder who is not the winner takes the deposit back once the reveal period is over, or at once if the tender was retracted. This includes bidders who never revealed |
| `Accounts` registered six hard-coded addresses (one an admin) | The constructor registers only the deployer |
| `getAllTenders()` never showed bidders (tenders were stored twice and only one copy was updated) | Each tender is stored once; the list shows bidders and sealed bids. This also roughly halves the gas of posting and revealing |
| *Not in the original list (confirmed afterwards):* `reclaimTender` was allowed only **before** the due date, so a hirer could take the escrow and the winner's penalty while the delivery was still under way, and could never reclaim a job that was actually missed | Reclaim is allowed only **after** the due date. It had to change with the penalty rules: otherwise the deposit that an on-time delivery now returns could always be taken first |

After a due date passes, either outcome is possible until one happens: the
facility confirms a late delivery (provider paid, penalty to hirer) or the
hirer reclaims (escrow and penalty to hirer).

Interface changes for anything that calls the contracts: `revealBid` is no
longer payable; `withdrawDeposit(uint256)` and `depositHeld(uint256,address)`
are new; the `tenderMapping` and `tenderIds` getters are gone (`tenders` and
`getAllTenders` remain).

The same changes were applied to the copies in `foundry/src`, and
`foundry/test/Auctions.t.sol` / `AuctionGas.t.sol` were updated to the new
rules (two tests added). **The Foundry tests were not run** — Foundry is not
installed on this machine. `truffle/build` still holds the old compiled
artifacts; the web app no longer reads them.

## What was tested (fixed contracts)

### Local unit tests, `node local-test.js` — 12/12 pass

In-memory chain with time travel: lowest bid wins in either reveal order,
ties, reveal validation, single deposit, on-time and late payouts, reclaim
only after the due date, deposit withdrawal rules (too early, winner, twice,
retracted tender, no reveals), bidder list, no pre-registered accounts, and
the contract balance returning to its starting value after every scenario.

### Live check, `node e2e.js <network>` — passes on all three networks

Four tenders per run: A (both bidders reveal, higher bid first; lowest wins;
on-time delivery; loser withdraws), B (never delivered; reclaimed after the
due date; non-revealer withdraws), C (retracted; bidder withdraws), D (late
delivery). Every payout is checked to the wei, seven calls that must be
rejected are checked, and the run ends by confirming the contract holds
nothing from it.

On Sepolia the first attempt stopped at a check that read stale data from the
public RPC endpoint; the script was made tolerant of that, the four tenders it
had posted were retracted and their deposits withdrawn, and the second run
passed (so Sepolia has tenders 0–3 retracted and 4–7 from the passing run).

### Through the Dapp

Checked against the new Fuji contracts (tender 4, posted by script):

| Step | How | Result |
| --- | --- | --- |
| Both providers place sealed bids (80000 and 60000 wei) | Dapp | Both mined; nonces saved |
| The 80000 bid is revealed first | script, using the nonce the Dapp stored | That bidder leads |
| The 60000 bid is revealed, with no second payment | Dapp, changed reveal popup | Mined; on chain the tender moved to the lower bidder |
| Winner tries "Withdraw Deposit" during the reveal period | Dapp, new button | Refused; the popup shows "Reveal period is not over" |
| Delivery verified | script | Tender closed; 100500 of the 101000 wei in escrow paid out |
| Outbid provider clicks "Withdraw Deposit" after the reveal period | Dapp, new button | Mined (Fuji block 60834404); the popup shows "Your penalty deposit has been returned to your wallet"; on chain `depositHeld` is false and the contract balance is 0 |

**Not done in the browser:** the facility and initiator pages against the new
contracts (their code did not change). The full Dapp flow described in the
first part of this project was run against the first deployment only.

### Gas used (average per call, from the e2e runs)

| Function | Sepolia | Amoy | Fuji | First deployment (Fuji) | Paper, Table 6 |
| --- | ---: | ---: | ---: | ---: | ---: |
| postTender | 1,939,643 | 495,653 | 435,803 | 826,751 | 778,738 |
| secretBid | 528,504 | 176,980 | 141,978 | 150,220 | 94,674 |
| revealBid | 151,142 | 118,318 | 76,318 | 322,500 | 143,693 |
| verifyDelivery | 76,636 | 119,028 | 81,588 | 176,248 | 26,485 |
| reclaimTender | 51,542 | 73,698 | 52,458 | 52,749 | 9,210 |
| retractTender | 44,040 | 53,140 | 40,540 | 46,000 | 8,718 |
| withdrawDeposit | 38,205 | 58,492 | 44,252 | — | — |
| deploy Accounts | 13,232,067 | 1,922,209 | 1,905,409 | 2,073,125 | — |
| deploy Auctions | 28,656,205 | 4,031,935 | 4,028,587 | 5,189,059 | — |

Fees: negligible on Sepolia and Fuji (gas price about 1e-7 gwei). On Amoy
(about 30 gwei): postTender 0.015 POL, secretBid 0.0053, revealBid 0.0035,
verifyDelivery 0.0041, and 0.18 POL for the two deployments.

These are whole-transaction gas figures from the receipts. The same call costs
different amounts on the three testnets, Sepolia most of all.

## Hosted copy on Google Cloud Run (Sepolia, dev wallet)

*State on 10 November; for the 12 November redeployment see "Hosted copy
(Cloud Run, Sepolia)" above.*

Deployed on 10 November 2026 with `node cloudrun/deploy.js` (see
[`../cloudrun/README.md`](../cloudrun/README.md)): project `apps-489516`,
region `us-central1`, service `scefsta`,
https://scefsta-993855254741.us-central1.run.app. One container runs the web
app and the backend API; the database is copied to the bucket
`apps-489516-scefsta-data` after every change.

The test accounts' private keys are kept in Secret Manager and used only by
the backend API, which signs the dev wallet's transactions; the page receives
the addresses only. (The first hosted build still had the keys in the page; it
was never public and was replaced the same day.)

The service is deployed with **sign-in required** (not public). With the dev
wallet, anyone who can open the app can act as the test accounts, so opening
it to everyone is left as an explicit step (the README gives the command).

Checked on the deployed service: an anonymous request is refused (403); signed
in, the landing page and the API answer; a write through the API refreshed the
database copy in the bucket; the container restored the database from the
bucket at start-up; in a browser (through `gcloud run services proxy`) the
transport1 and initiator accounts log in with the dev wallet and the initiator
dashboard lists the eight Sepolia tenders. After the keys moved to the
backend: none of the 39 pages and scripts the service serves contains a
private key; two transactions sent from the hosted page as superAdmin (add,
then remove, a dummy provider address) were signed by the backend and mined on
Sepolia; a request to send to another address was refused. The tender forms
themselves were not driven on the hosted copy.

For anonymity, the hosted copy has no developer credits on the About page and
no footer on the landing page, and it runs against the third Sepolia
deployment, whose tenders and test users are made up at random. The page's
scripts list only that deployment (no other networks or earlier addresses).

Demo data was then added with `node seed-demo.js sepolia` and copied to the
hosted database (`node cloudrun/db.js push`): eight extra organisations, six
open tenders (auctions closing between 17 November and 25 December 2026, seven
sealed bids on them), three tenders in progress (deliveries due 24 November to
10 December) and two more delivered ones, 15 tenders in all, each with a
patient record that has injury details. Checked on the hosted copy: the
transport dashboard shows 6 available tenders, 9 placed bids and 3 in
progress; the facility dashboard shows 6 pending, 3 incoming and 4 accepted
patients.

The hosted copy has its own database. It and the local Sepolia setup use the
same contracts, so a tender posted from one has no patient record in the
other; use one of them for Sepolia from here on.

## Other changes to the application code

* `project_code/components/Popup/RevealBid.jsx` – no payment on reveal; new
  "Withdraw Deposit" button; explanatory text updated to the new rules.
* `project_code/config.js` – the ABIs are read from `contractAbis.json`, which
  `testnet/compile.js` regenerates from the Solidity source on every deploy
  (previously a hand-pasted copy inside `config.js`).
* `project_code/components/Tenders/BiddingForm.jsx` – the "Finalize" step read
  `receipt.events[0]`. Sepolia emits a system `Transfer` log for the ETH sent
  with a bid ahead of the contract's `BidPlaced` event, so the bid id was not
  found and the nonce was never saved. It now looks `BidPlaced` up by name.
* `project_code/components/Popup/RetractTender.jsx`, `ReclaimTender.jsx` –
  `APP_DOMAIN` was referenced without the `Constants.` prefix, so "Finalize"
  threw a ReferenceError.
* `project_code/config.js`, `pages/_app.js`, `constants.js`,
  `TopNavLanding.jsx` – network, contract addresses and API URL come from
  `deployments.json` / environment variables; Polygon Amoy is described to
  useDApp; a "Switch to …" button appears when the wallet is on another chain.
* `backend-api/db.js`, `sqlite-schema.sql`, `index.js` – local SQLite database
  by default, one file per deployed contract, with no pre-registered users
  (the university MySQL/API host is not reachable from outside); MySQL still
  available with `DB_DRIVER=mysql`. `database-files/CreateAIS.sql` was left as
  it was and still inserts the original default users.
* `project_code/devWallet.js` – optional MetaMask stand-in for local testing.
