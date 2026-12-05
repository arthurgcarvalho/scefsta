# SCeFSTA

**Smart Contract enabled Fair, Secure, and Transparent Auction**: the
decentralized application and smart contracts presented in the paper

> *FATE: Fair, Affordable, Transparent, and Efficient Blockchain-Based
> Solutions for Healthcare Transportation*

This repository is the technical companion to that paper. The paper derives
four design requirements for healthcare transportation services (fairness,
affordability, transparency, efficiency), turns them into three design
principles, and demonstrates them with an artifact. The artifact is here: two
Solidity contracts that run first-price sealed-bid reverse auctions for
transportation jobs and hold the payment in escrow, a web DApp for the four
user roles, the tests, and the material behind the cost analysis. No patient
data are written to the blockchain: a tender carries only a commitment to its
trip record (the pick-up address and the level of care), and the record stays
in an off-chain database that shows it to the providers that can bid on the
tender.

This page covers what the paper has no room for: where the contracts are
deployed, the exact rules they enforce, how the paper's terms map to the code,
and how to run and check everything yourself.

Research prototype. It runs on test networks only, has not been audited, and
must not be used with funds of any value.

## Deployed contracts

The same source is deployed on the public test networks of the three
blockchains evaluated in the paper. Current deployment: 3 December 2026 on
all three. `Auctions` was deployed twice that day, the second time when the
level of care moved from the tender into the trip record; `Accounts` did not
change and is the contract of that morning.

| Network | Chain ID | Contract | Address | Deployed in |
| --- | --- | --- | --- | --- |
| Ethereum Sepolia | 11155111 | Accounts | [`0x67471860d9F136e359BCCE740e445F68eB5a924F`](https://sepolia.etherscan.io/address/0x67471860d9F136e359BCCE740e445F68eB5a924F) | [block 12264219](https://sepolia.etherscan.io/tx/0xc9e1b9304eaeb29817555ffd010a872a8dddd7c2809430f622feb01a88ea7243) |
| Ethereum Sepolia | 11155111 | Auctions | [`0xAdc6EEA6a72566d396049f33Fd450DEb17291289`](https://sepolia.etherscan.io/address/0xAdc6EEA6a72566d396049f33Fd450DEb17291289) | [block 12265117](https://sepolia.etherscan.io/tx/0xdfc4869a80e5520ec227f5cedff2829df317effbfe79bfe5cfc726091a431fea) |
| Polygon Amoy | 80002 | Accounts | [`0x1c4511B46D0C7B953476fA06A29f8570343bBF6d`](https://amoy.polygonscan.com/address/0x1c4511B46D0C7B953476fA06A29f8570343bBF6d) | [block 54494438](https://amoy.polygonscan.com/tx/0xce016d9bad63f2b5101e17346ffc7eba192bb44684098e4487699071678d69a3) |
| Polygon Amoy | 80002 | Auctions | [`0x7476F652230dd593f30B614b87e7d5637b9Bb626`](https://amoy.polygonscan.com/address/0x7476F652230dd593f30B614b87e7d5637b9Bb626) | [block 54507048](https://amoy.polygonscan.com/tx/0xa8f6a1ed477154b2f41b178dc014413ea223cd74dcf012b0af872c3844b62966) |
| Avalanche Fuji (C-Chain) | 43113 | Accounts | [`0x86539f2da69908F29b4Cf8075d87e418420446de`](https://testnet.snowtrace.io/address/0x86539f2da69908F29b4Cf8075d87e418420446de) | [block 62034015](https://testnet.snowtrace.io/tx/0x9d2c7ffd38ff794fcb8aad4abe67b90697514f65e19ca55550277b6b41640a91) |
| Avalanche Fuji (C-Chain) | 43113 | Auctions | [`0x1ee8AA89081502015b4Fc30D2Af70A92e2F69081`](https://testnet.snowtrace.io/address/0x1ee8AA89081502015b4Fc30D2Af70A92e2F69081) | [block 62042427](https://testnet.snowtrace.io/tx/0x47e10808be9d1fc11a545be2f7be4ecb0f87535869cbc3c5a2042b9ebd3cc147) |

* **Earlier data:** the tenders and bids of the earlier deployments were
  re-created on the new `Auctions` contracts by sending them again through
  the contract's own functions ([`testnet/migrate.js`](testnet/migrate.js)):
  same tender ids, parties, amounts, bidders and outcomes, with the block
  times of the replay. The registered accounts are in the `Accounts`
  contracts, which were kept. What the earlier tenders held on chain about
  the trip (the pick-up address and a severity until 12 November, a level of
  care on the morning of 3 December) is now in the trip records of the
  off-chain database, behind commitments.
* **Amoy's tenders came two days later:** on Sepolia and Fuji the earlier
  data was re-created on 3 December. On Amoy each call costs test POL, and
  that day the deploying account had enough for the deployment only, so its
  21 tenders (38 bids) were re-created on 5 December 2026 and carry the block
  times of that day. `migrate.js verify` found no difference from the
  contract they came from, that of 12 November
  (`0xa67993678d19753F8fDa84159887D492e8041BCB`).
* **Source:** [`truffle/contracts/Accounts.sol`](truffle/contracts/Accounts.sol)
  and [`truffle/contracts/Auctions.sol`](truffle/contracts/Auctions.sol),
  compiled with solc 0.8.21, optimizer off, EVM version `shanghai`. Each
  `Auctions` contract was constructed with the address of the `Accounts`
  contract on the same network.
* **Administrator:** the deploying address is the `superAdmin` of its network:
  `0xbdB61Ada027eF27ef0709D3848Db1Dd13c96F970` (Sepolia),
  `0x5cb5775931f5820e63D28B6d3f403a2120421969` (Amoy),
  `0x8ce4a9D2cc66003a89047fF14BA8F231528fDB16` (Fuji).
* **Machine-readable copy:** [`testnet/deployments.json`](testnet/deployments.json),
  with the transaction hashes. Its `previous` entries are superseded
  deployments that ran earlier versions of the rules; do not use them.
* **Checking the code at an address:** the executable code at the six
  addresses was compared with the compiler output of this source
  (3 December 2026) and is identical. To repeat the check, run `node compile.js` in
  [`testnet`](testnet) and compare `deployedBytecode` in
  `testnet/build/<Contract>.json` with what the network returns for
  `eth_getCode`. Leave out the last 53 bytes: they are a hash of the source
  text that the compiler appends, and it changes with the line endings of the
  checkout (LF or CRLF), not with the code.

## From the paper to the code

The code was started before the paper's vocabulary settled, so some names
differ. The contracts keep the original names; the DApp shows the newer ones.

| In the paper | In this repository |
| --- | --- |
| Transportation hirer | `initiator` (older code also says "police"): `Accounts.addInitiator`, page `/initiator`. A hirer that is an organization keeps the original names in the database (`policeDept`, `stationNumber`, initiator type `emergency`); the DApp shows them as organization, unit and "organization" |
| Transportation provider | `ambulance` in the contracts, "transport" in the DApp: `Accounts.addAmbulance`, page `/transport` |
| Delivery verifier | `hospital` in the contracts, "facility" in the DApp: `Accounts.addHospital`, page `/facility` |
| System administrator | `admin`; the deployer is the `superAdmin`: page `/admin` |
| Roles kept in a smart contract, the wallet address as identity | [`Accounts.sol`](truffle/contracts/Accounts.sol). The DApp asks it for the role of the connected address and shows the matching dashboard |
| Job (tender) and its escrow | `Auctions.postTender`, payable: the amount sent is the maximum price and stays in the contract until the tender is settled |
| Pick-up address and required level of care | The trip record, kept off chain. The level of care is one of ambulatory, wheelchair, stretcher, basic life support, advanced life support (`LEVELS_OF_CARE` in [`project_code/tripRecord.js`](project_code/tripRecord.js)). Neither is written to a tender |
| Salted commitment to the trip record | `tripCommitment` in each tender, the only trace of the record on chain; computed off chain, in [`project_code/tripRecord.js`](project_code/tripRecord.js) for the DApp and [`testnet/trip-record.js`](testnet/trip-record.js) for the scripts |
| Trip record stored off chain, keyed by the tender identifier | The `TripRecords` table of the DApp's database, with `tenderId` as its primary key ([`backend-api/sqlite-schema.sql`](backend-api/sqlite-schema.sql)), served by [`backend-api/api/tripRecords.js`](backend-api/api/tripRecords.js); see [Patient data](#patient-data-stay-off-chain) |
| The record is shown to the providers that can bid on the tender | `tendersReadableBy` in [`backend-api/chain.js`](backend-api/chain.js), which asks the contracts who the caller is, after a sign-in with the wallet ([`backend-api/session.js`](backend-api/session.js)) |
| A provider verifies that the record is the one the tender was posted with | `matchesTender` in [`project_code/tripRecord.js`](project_code/tripRecord.js): a page shows a record only if it opens the tender's commitment |
| Sealed bid: a hash of the bid and a secret nonce | `Auctions.secretBid`, with the commitment computed as in `Auctions.commitmentOf` |
| Revealing bids, validating them against the hashes | `Auctions.revealBid` |
| The lowest bid wins | `Auctions.determineWinner` |
| Delivery confirmation and immediate payment | `Auctions.verifyDelivery` |
| Late and missed deliveries | `deliveryDate` next to `dueDate` in each tender; `Auctions.reclaimTender` |
| Design principle #1, automated contract enforcement | The escrow and payout rules in [`Auctions.sol`](truffle/contracts/Auctions.sol): a tender's funds can only go to the winning provider or back to the hirer |
| Design principle #2, decentralized storage and computations | Every tender, commitment, revealed bid, winner and delivery time is contract state that anyone can read (`getAllTenders`, `bids`, `getFailedReveals`) |
| Design principle #3, auction-based dispatching | The commit-reveal auction described in the next section |
| Screens in the Demonstration section | [`project_code/pages`](project_code/pages): landing page (wallet connection), `/admin`, `/initiator`, `/transport`, `/facility` |
| Cost analysis (Table 6) | [`foundry/test/AuctionGas.t.sol`](foundry/test/AuctionGas.t.sol), [`AccountGas.t.sol`](foundry/test/AccountGas.t.sol) and [`plots`](plots); see [Cost analysis](#cost-analysis) |
| Latency analysis | [`testnet/latency.js`](testnet/latency.js) and [`plots/latency`](plots/latency); see [Latency analysis](#latency-analysis) |

## Auction rules as implemented

A tender posted at block time `t0` has three deadlines, fixed by the hirer when
posting and unchangeable afterwards. Time is always the timestamp of the block
that includes the transaction.

```
t0                      tc                      tr                      due
|---- commit phase -----|---- reveal phase -----|--- delivery window ---|
  secretBid               revealBid               determineWinner (anyone)
  retractTender (hirer)                           verifyDelivery (verifier)
                                                  reclaimTender (hirer, after due)
```

1. **Posting.** `postTender(timeLimit, revealTime, deliveryTime,
   tripCommitment, allowedHospitals)` sets `tc = t0 + timeLimit`,
   `tr = tc + revealTime` and `due = tr + deliveryTime`. The amount sent with
   the call is the maximum price. The hirer lists the delivery verifiers
   allowed to confirm the delivery. Neither the pick-up address nor the level
   of care the trip requires is an argument: the hirer sends a commitment to
   them (see [Patient data stay off chain](#patient-data-stay-off-chain)), and
   a tender without one is rejected.
2. **Commit, while `t < tc`.** A registered provider that is not suspended
   submits one commitment per tender:
   `keccak256(abi.encode(tenderId, bidder, bid, nonce))` with a random 256-bit
   nonce. Because the commitment includes the bidder and the tender, a
   commitment copied from a rival, or reused from another tender, can never be
   opened. Nothing is paid or deposited with a bid.
3. **Reveal, while `tc <= t < tr`.** The bidder sends the bid and the nonce;
   the contract recomputes the commitment and rejects a mismatch. A bid must be
   below the maximum price. Revealing only records the bid.
4. **Winner determination, once `t >= tr`.** Anyone may call
   `determineWinner`, so no participant can stall an auction. The lowest
   revealed bid wins and equal bids go to the earlier commitment, so the
   result does not depend on the order of the reveals or on who makes the
   call. If no valid bid was revealed, the tender is closed as unawarded and
   the hirer is refunded.
5. **Failed reveals.** Every commitment left unopened is recorded against the
   provider's address at winner determination (`getFailedReveals`, event
   `RevealFailed`). A provider with `failedRevealLimit` failed reveals within
   `failedRevealWindow` is suspended from bidding for `suspensionPeriod`. The
   defaults are 3 failures, 30 days and 30 days; administrators change them
   with `setRevealPolicy`.
6. **Retraction.** The hirer can withdraw a tender only during the commit
   phase, not once bids are being revealed.
7. **Delivery.** A delivery verifier named in the tender calls
   `verifyDelivery`. The contract stores the confirmation time next to the due
   date, pays the winner its bid and returns the rest of the escrow to the
   hirer, all in the same transaction. A delivery confirmed after the due date
   is paid in full and stays on record as late (`deliveryDate > dueDate`).
8. **Missed delivery.** After the due date the hirer may call `reclaimTender`
   and take the escrow back. The tender stays in the public list as
   `Reclaimed`, with the provider's address and no delivery time.

No deposit and no monetary penalty is taken from bidders or winners. Failed
reveals, late deliveries and missed deliveries are instead recorded on chain
per provider, and the DApp's administrator page lists them.

| Outcome | Tender status | Winning provider receives | Hirer receives |
| --- | --- | --- | --- |
| Delivered, on time or late | `Closed` (0) | its bid | maximum price minus the bid |
| Retracted during the commit phase | `Retracted` (3) | n/a | maximum price |
| No valid bid revealed | `Unawarded` (5) | n/a | maximum price |
| Not delivered, reclaimed after the due date | `Reclaimed` (4) | nothing | maximum price |

The two remaining statuses are `Open` (2), from posting until winner
determination, and `InProgress` (1), from then until delivery or reclaim.

`Accounts` is the role registry. The `superAdmin` adds and removes
administrators; administrators add and remove hirers, providers and delivery
verifiers. A provider or an administrator holds no other role, while a
facility may be both a delivery verifier and a hirer (interfacility
transfers). The `superAdmin` holds every role, for demonstrations.

### Patient data stay off chain

A blockchain cannot forget, so nothing that describes a patient or a trip is
sent to it. A tender records the payment, the deadlines, the eligible delivery
verifiers and

```
tripCommitment = keccak256(abi.encode(street, city, state, zipCode, levelOfCare, nonce))
```

a commitment to the trip record, built the way the bid commitments are: a hash
of the record and a secret random 256-bit nonce. The hirer's browser computes
it, and only the hash is sent to the contract. The contract offers no function
that computes it, so that nobody is tempted to send a record to a network node
for hashing. The record and the nonce are stored in the DApp's database, in a
table keyed by the tender's id. Whoever is given both can check them against
the tender. A provider's page does that before it shows a record, so every
bidder sees the address and the level of care that the hirer committed to
when it posted the tender, and nobody can swap the record afterwards.

In this prototype the trip record is the pick-up address and the level of
care the trip requires (the vehicle and crew, from a fixed list). The first
version of 3 December 2026 still wrote the level of care to the tender in the
clear; since the second version of that day the commitment is the only trace
of the record on chain. Versions before that day also asked the hirer for the
patient's injuries, their mechanism and a severity, and wrote the address and
the severity to the contract; the form no longer asks for any of it.

Who is shown a trip record is decided by the DApp's backend, from what the
contracts say about the account that asks:

| Who | Is shown |
| --- | --- |
| Anyone reading the chain | The commitment, which tells nothing about the record |
| The hirer that posted the tender | The record |
| A registered provider that is not suspended, while the tender can be bid on (before `tc`) | The record, displayed only if it opens the tender's commitment. A provider has to know where the trip starts and what it requires to price it |
| A provider that bid on the tender or won it | The same, after the bidding period too |
| Any other account: a provider that did not bid, once bidding has closed; a delivery verifier; an administrator; another hirer | Nothing of the record. A delivery verifier confirms an arrival by the tender's id |

To get a record, a page first signs in. The backend issues a short message,
the wallet signs it (`personal_sign`: no transaction and no fee), and the
backend answers with a token that is valid for twelve hours
([`backend-api/session.js`](backend-api/session.js)). The signature proves
which account is asking. For every request the backend then reads the
contracts ([`backend-api/chain.js`](backend-api/chain.js)):
`Accounts.isAmbulance` and `Auctions.suspendedUntil` for the caller, and each
tender's hirer, bidders, winner, status and commit deadline.

* `GET /api/trip-records` returns the records of the tenders that the table
  above gives the caller, with their nonces, and names no other tender.
* `POST /api/trip-records` stores a record only if the caller is the address
  that posted the tender and the record opens the commitment the tender
  carries. The database therefore cannot be given a record that differs from
  what the hirer committed to.

`node api-test.js <network>` in `testnet` checks these rules against a
deployment. What the sign-in does not cover is listed under
[Limitations](#limitations-of-the-prototype).

### What is stored where

| On chain, public | Off chain, in the DApp's database |
| --- | --- |
| The role of each address | User profiles: name, e-mail, organisation, postal address |
| Per tender: hirer, commitment to the trip record, allowed delivery verifiers, maximum price, the three deadlines, status | Trip records, keyed by tender id: pick-up address (street, city, state, ZIP code), level of care and the commitment's nonce |
| Per tender: bidders, their commitments and revealed bids, the winner and the winning bid, the delivery confirmation time | Each provider's own bid and nonce, saved when the bid is placed |
| Per provider: the time of every failed reveal, and the end of a suspension | |

All users, addresses and trips in the deployments above are made up; no data
of real patients were used at any point.

## Repository layout

| Path | Contents |
| --- | --- |
| [`truffle/contracts`](truffle/contracts) | The two contracts. This is the source that is deployed |
| [`truffle/test`](truffle/test) | Truffle tests, including the 2023 timings of single calls on a local chain (`times.test.js`) |
| [`foundry`](foundry) | A copy of the contracts (`src`, kept identical to `truffle/contracts`) with Foundry unit tests and the gas-report tests |
| [`testnet`](testnet) | Scripts to compile, unit-test, deploy, check end to end, measure latency, seed demo data and carry data over to redeployed contracts on the three test networks; [`deployments.json`](testnet/deployments.json); [`DEPLOYMENT_REPORT.md`](testnet/DEPLOYMENT_REPORT.md), the full record of what was deployed and tested |
| [`project_code`](project_code) | The DApp: Next.js 11 and React 17, with useDApp and ethers.js for the contract calls |
| [`backend-api`](backend-api) | Express API over the off-chain database (SQLite by default, MySQL optional), which holds the trip records and hands them out after a sign-in with the wallet |
| [`database-files`](database-files) | The original MySQL schema and its entity-relationship diagram |
| [`plots`](plots) | Gas reports and the plotting script behind the cost analysis; in [`plots/latency`](plots/latency), the latency measurements on the deployed contracts |
| [`cloudrun`](cloudrun), [`Dockerfile`](Dockerfile) | The hosted demo on Google Cloud Run |
| [`README_docs`](README_docs) | Demo video |

## Trying it

### Hosted demo

https://scefsta-993855254741.us-central1.run.app runs the DApp against the
Sepolia contracts listed above. No wallet is needed: a panel in the bottom-left
corner switches between five test accounts (system administrator, hirer, two
providers, delivery verifier) and the server signs their transactions. The
first page can take about ten seconds to load, because the service sleeps when
idle.

The accounts are shared by everyone who opens the page and hold test ETH only,
and the tenders are made-up demo data that visitors can change. Each account
sees what its role is meant to see: the hirer the full pick-up address of its
own tenders, a provider the full address of the tenders that are open for
bids and of those it has bid on or won, the delivery verifier the city and
state. On this
deployment a suspension lasts one hour instead of the default 30 days, so that
a shared demo cannot be locked for a month.

### Video

[`README_docs/backup-demo.mp4`](README_docs/backup-demo.mp4) walks through the
interface. It was recorded in 2024, before the auction rules were revised, so
some forms differ from the current ones.

### Your own copy

Requires Node.js 22.5 or newer. The steps below deploy a fresh pair of
contracts under your own throw-away keys and run the DApp on your machine;
[`testnet/README.md`](testnet/README.md) explains each step, the faucets and
the MetaMask alternative.

```bash
cd project_code && npm ci && cd ../backend-api && npm ci && cd ../testnet && npm install

node accounts.js                    # creates throw-away keys in accounts.json (git-ignored)
# fund the deployer address it prints from a faucet of the chosen network
node deploy.js fuji                 # deploys Accounts, then Auctions; records the addresses
node fund-roles.js fuji             # gas money for the four role accounts
node e2e.js fuji                    # registers the roles and runs five tenders (about 7 minutes)
node seed-demo.js fuji              # optional: demo data for every dashboard

node app-env.js fuji --dev-wallet   # point the DApp and the API at this deployment
node run.js backend                 # http://localhost:5001
node run.js frontend                # http://localhost:3000
```

Use `sepolia` or `amoy` in place of `fuji` for the other networks. Fuji is the
most convenient: a block every second or two and negligible fees. Deploying
replaces the recorded addresses in your clone and moves the old ones to
`previous`.

If the frontend stops with an OpenSSL error, start it with
`NODE_OPTIONS=--openssl-legacy-provider` (`run.js` already sets it; Next.js 11
needs it on current Node versions). If it reports a full or stale cache, delete
`project_code/.next`.

## Tests and checks

| Suite | Command | What it covers | Status |
| --- | --- | --- | --- |
| Unit tests on an in-memory chain | `node local-test.js` in `testnet` | That a tender puts a commitment on chain and never the trip record (no address, no level of care, no field that could hold one), what a bid commitment binds, each deadline to the second, winner selection in any reveal order, ties, retraction, unawarded tenders, failed reveals and suspension, payouts, on-time and late delivery records, reclaim | 18 of 18 pass |
| End to end on a live network | `node e2e.js <network>` in `testnet` | Five tenders through every contract function, every payout checked to the wei, at least 12 calls that must be rejected, and the contract left holding nothing from the run | Passes on the current contracts of all three networks (Sepolia and Fuji on 3 December 2026, Amoy on 5 December) |
| Who the backend gives a trip record to | `node api-test.js <network>` in `testnet` | Sign-in with a wallet signature; that each account is given exactly the trip records the contracts say it may see (the hirer its own, a provider those it can bid on, has bid on or has won, a delivery verifier and an unregistered account none) and that each record opens its tender's commitment; that a record is stored only from the tender's hirer and only if it opens the commitment; that stored bids go to their own bidder only | Passes on all three networks with their full data (Sepolia and Fuji on 3 December 2026, Amoy on 5 December) |
| Foundry | `forge test` in `foundry` | Unit tests of both contracts, and the gas-report tests | Updated to the current rules, not re-run since |
| Truffle | `truffle test` in `truffle` | Unit tests and latency measurements | Updated to the current rules, not re-run since |

The first three suites need no tooling beyond Node.js and are the ones that
were run against the deployed version. The DApp's screens were also driven by hand
against the Fuji and Sepolia deployments; the steps and results are in
[`testnet/DEPLOYMENT_REPORT.md`](testnet/DEPLOYMENT_REPORT.md).

## Cost analysis

The paper's cost table is built from Foundry gas reports:

```bash
cd foundry
forge test --match-test testAuctionGasTimes --gas-report
forge test --match-test testAccountGasTimes --gas-report
```

The reports behind the table are kept in [`plots/static`](plots/static), and
those for increasing numbers of calls in [`plots/load`](plots/load). They were
produced with the contract version and compiler of the time (solc 0.8.15), and
a Foundry report gives the gas of the function's execution in a local EVM. The
paper converts gas to US dollars at the token prices in the table's caption.
[`plots/gas_time_plotter.py`](plots/gas_time_plotter.py) draws the figures:
`--static` and `--load` for gas reports, `--box` for the latency measurements
in [`plots/box`](plots/box), which `truffle/test/times.test.js` writes.

The figures below are a different measurement: gas of whole transactions, from
the receipts of the end-to-end runs on the deployed contracts (average per
call; 3 December 2026, on Amoy 5 December). They
include the fixed cost of a transaction and reflect the current rules, so they
are not directly comparable with the Foundry figures.

| Function | Sepolia | Amoy | Fuji |
| --- | ---: | ---: | ---: |
| `postTender` | 1,378,145 | 357,155 | 316,645 |
| `secretBid` | 334,071 | 132,515 | 102,555 |
| `revealBid` | 151,851 | 99,668 | 69,425 |
| `determineWinner`, two reveals | 169,808 | 102,888 | 73,488 |
| `determineWinner`, one reveal, one failed reveal with suspension | 511,350 | 195,690 | 151,170 |
| `determineWinner`, no bids (refund) | 53,188 | 68,608 | 49,288 |
| `verifyDelivery` | 179,840 | 129,536 | 96,536 |
| `reclaimTender` | 48,332 | 64,152 | 44,832 |
| `retractTender` | 46,151 | 58,611 | 42,651 |
| `setRevealPolicy` | 63,297 | 54,317 | 47,597 |
| Deploy `Accounts` | 13,232,067 | 1,922,209 | 1,905,409 |
| Deploy `Auctions` | 28,883,292 | 4,085,586 | 4,079,706 |

Moving the trip record off chain made `postTender` cheaper: a tender now
stores one 32-byte commitment in place of four strings for the address and one
for the severity. On Fuji the call went from 413,644 gas (deployment of
12 November) to 316,645 (23% less), on Sepolia from 1,827,367 to 1,378,145
(25% less) and on Amoy from 470,109 to 357,155 (24% less). With the level of
care still in the tender, on the morning of 3 December, it was 339,247 on
Fuji, 1,488,767 on Sepolia and 383,112 on Amoy. The other functions were not
changed, and their figures differ from the earlier runs by a few hundred gas
at most.

Fee = gas used × gas price, paid in the network's token. On the days of the
runs, fees on Sepolia and Fuji were a negligible fraction of a cent; on Amoy,
at 56 gwei (a base fee of 30 gwei plus the tip), posting a tender cost about
0.020 POL and confirming a delivery about 0.007 POL. For part of 3 December
Amoy's blocks were full for six or seven minutes in every fifteen, with a
base fee two to three times as high; the scripts sent nothing in those
stretches. In these runs Sepolia used far more gas than the other two
networks for calls that create contract storage. `determineWinner` loops over
a tender's bidders, so its cost grows with their number (about 115,000 gas for
ten revealed bids on a local chain).

One more observation, from the latency runs of 27 November 2026: on Fuji no
transaction was charged for less than half of its gas limit: a call
that needs less than half of the limit it declares pays for half, so a client
should set its limits close to the expected use there.

## Latency analysis

How long does an auction take, from the hirer's request to the winning
provider knowing that the job is its own?
[`testnet/latency.js`](testnet/latency.js) measured it on 27 and 28 November
2026 on the contracts deployed at the time (addresses at the end of this
section): 200 auctions and 1,983 transactions, played by scripted agents with
no person and no browser in the loop, through the public RPC endpoints. The
bidding, reveal and award code of those contracts is the code deployed now;
the later change is only in what `postTender` stores. What exactly is timed, the conditions of the runs, every table
and the raw data are in [`plots/latency`](plots/latency); the main figures
follow.

**One transaction**, from the agent signing it to the agent holding the
receipt (included in a block, one confirmation):

| | Sepolia | Amoy | Fuji |
| --- | ---: | ---: | ---: |
| Block interval during the runs, mean | 12.7 s | 1.0 s | 1.4 s |
| Successful transactions timed | 425 | 112 | 1,418 |
| Confirmation time, median | 12.2 s | 1.1 s | 2.5 s |
| Confirmation time, 90th percentile | 13.3 s | 1.8 s | 3.1 s |
| `verifyDelivery` (the payment), median | 11.7 s | 0.9 s | 2.3 s |
| Age of the block reported as final | 16 to 18 min | 1 to 2 s | 5 to 6 s |

**One auction.** End-to-end time runs from the hirer's agent signing
`postTender` to the winner's agent reading the `WinnerDetermined` event. It is
the two periods the hirer chose plus about two confirmations, one for the
tender and one for the winner determination. One auction at a time, two
bidders:

| Network | Commit + reveal period (the paper's bidding and reveal windows, Tc + Tr) | Auctions awarded with every bid counted | End-to-end, median (range) |
| --- | --- | ---: | ---: |
| Sepolia | 12 s + 12 s | 0 of 2 | no bid was in time |
| Sepolia | 24 s + 24 s | 7 of 8 | 67.2 s (56.0 to 69.1) |
| Sepolia | 36 s + 36 s | 8 of 8 | 92.1 s (81.0 to 104.2) |
| Sepolia | 24 s + 12 s, reveal and winner determination sent 6 s before their deadlines | 8 of 8 | 43.8 s (43.4 to 57.4) |
| Amoy | 3 s + 3 s | 4 of 4 | 8.7 s (8.6 to 8.9) |
| Amoy | 5 s + 5 s | 4 of 4 | 12.7 s (12.6 to 12.9) |
| Amoy | 8 s + 8 s | 4 of 4 | 18.6 s (18.5 to 18.7) |
| Amoy | 10 s + 10 s | 4 of 4 | 22.7 s (22.6 to 22.9) |
| Fuji | 2 s + 2 s | 0 of 6 | 2 of 12 bids were in time |
| Fuji | 3 s + 3 s | 9 of 10 | 8.7 s (8.0 to 9.6) |
| Fuji | 5 s + 5 s | 10 of 10 | 12.5 s (11.7 to 13.2) |
| Fuji | 8 s + 8 s | 10 of 10 | 18.2 s (17.3 to 19.3) |
| Fuji | 10 s + 10 s | 10 of 10 | 22.4 s (22.0 to 23.3) |
| Fuji | 15 s + 15 s | 6 of 6 | 33.0 s (32.5 to 33.1) |

![End-to-end time of an auction by network and by length of the commit and reveal periods](plots/latency/end-to-end.png)

A bid counts only if its block is stamped before the commit deadline. On Fuji
that block came one to three seconds after the tender's block, on Amoy one
second, on Sepolia 12 seconds and, for one bid in ten, 24: this is what sets
the shortest workable periods. On Sepolia a period of 24 seconds leaves a
single block for the bids and one or two for the reveals; when a block was
skipped, one auction lost both reveals and closed unawarded.

**Workload.** On Fuji with periods of 10 s, one auction took 22.4 s with two
bidders, 22.3 s with five and 22.3 s with ten. Five, ten and twenty auctions
started in the same instant (five bidders each, 260 transactions for twenty)
took 22.7 s, 23.5 s and 23.5 s, and all 250 bids were counted. On Sepolia with
periods of 36 s, five and ten bidders took 92 s, like two, and ten auctions at
once 87 s.

**Failures**, injected four times each on Fuji and once each on Sepolia. A
bidder that does not reveal, bids after the commit deadline or reveals after
the reveal deadline is left out; the lowest of the other bids wins and the
auction ends when it would have anyway. When nobody bids, or nobody reveals,
the tender closes unawarded, and the hirer learns this only after both periods
have run. When the hirer never triggers winner determination, a bidder did so
one block later (2 s later on Fuji, 11 s on Sepolia). In all 200 auctions the
contract's outcome was the lowest bid revealed in time. Unplanned: the skipped
Sepolia block mentioned above, and the public Fuji endpoint refusing requests
for about 90 seconds once, during which transactions were still confirmed
within a second but the client could not see it.

The runs used the test networks, whose blocks follow the same schedule as
their main networks with less traffic (block intervals of the main networks
on the same day: Ethereum 12.0 s, Polygon 1.5 s, Avalanche 0.9 s). They count
a transaction as confirmed once it is in a block, and they leave out
everything a person would add. The measurements of 2023 in
[`plots/box`](plots/box) are a different thing: single calls on a local
development chain.

The runs were made on the deployment of 12 November 2026, and the transaction
hashes in the raw data belong to it: `Auctions` at
[`0x617435AB5aDb401E2BCb90F7Ff06e8785Ed67f92`](https://sepolia.etherscan.io/address/0x617435AB5aDb401E2BCb90F7Ff06e8785Ed67f92)
on Sepolia,
[`0xa67993678d19753F8fDa84159887D492e8041BCB`](https://amoy.polygonscan.com/address/0xa67993678d19753F8fDa84159887D492e8041BCB)
on Amoy and
[`0xA8e64e2568F0088d73209148a4D6462f0b6ED094`](https://testnet.snowtrace.io/address/0xA8e64e2568F0088d73209148a4D6462f0b6ED094)
on Fuji. They left there twelve agent accounts (four on Amoy) registered on
each `Accounts` contract by its `superAdmin`, and 46 tenders on Sepolia, 16 on
Amoy and 149 on Fuji, all closed or unawarded with nothing in escrow. The
reveal policy was relaxed for the length of each run and put back afterwards.
The agents' addresses are in the first line of each file in
[`plots/latency/raw`](plots/latency/raw). The contracts that replaced these
hold the same accounts and the same tenders, re-created on 3 December 2026
(on Amoy on 5 December) with the block times of those days, so the timings
can be checked only against the addresses in this paragraph.

## Limitations of the prototype

* **The sign-in covers the trip records and the stored bids, not the rest of
  the backend.** The routes behind the user directory (organisation names,
  their postal addresses, account types) answer anyone who can reach the
  API, as in the original prototype. The roles themselves are on chain, so a
  row added to the directory gives nobody a role or a trip record.
* **The hosted demo's shared test accounts.** In the hosted demo the server
  signs for a handful of shared test accounts, the sign-in message included,
  so every visitor can act as the hirer or as a provider and is shown what
  that account is shown. The access rules hold there per account, not per
  visitor; every record in it is made up.
* **Trip dates and parties are public.** A tender shows when it was posted,
  its delivery deadline, when the delivery was confirmed, the addresses of
  the hirer, the bidders and the delivery verifiers, and the amounts. None
  of this names a patient or a place. A date of service counts as an
  identifier under HIPAA once it can be tied to a person, so a deployment
  has to keep the tender ids and blockchain addresses from being tied to
  patients anywhere outside the hirer's own records.
* **The trip record is an address and a level of care only.** The commitment
  covers the four parts of the pick-up address and the level of care. A
  deployment would commit to its full record (patient, appointment, clinical
  notes) in the same way.
* **The database holds the records in the clear.** Whoever operates the
  backend can read them; in a deployment that is the hirer, whose records
  they are.
* **Route estimates.** If a TomTom API key is configured, the tender form
  sends the pick-up address to TomTom to estimate distances to the
  facilities. Without a key (as in the hosted demo) nothing is sent.
* **Bid storage in the demo backend.** So that a provider can reveal later
  from any browser, the DApp saves each bid and its nonce in the backend
  database. The API returns them only to the signed-in account that placed
  the bid, but whoever operates the backend can read them: secrecy of the
  bids holds against the other participants and against observers of the
  blockchain, not against the operator of this backend. A production client
  would keep the nonce in the provider's own wallet or device.
* **Late delivery or reclaim, whichever is mined first.** After the due date
  the hirer may reclaim and the verifier may still confirm. A late provider is
  paid only if the confirmation is included before a reclaim.
* **No automatic removal of providers.** Failed reveals lead to an automatic
  suspension; late and missed deliveries are only recorded. Removing a
  provider from the registry is an administrator's decision.
* **Timing follows block timestamps**, so deadlines are as precise as the
  network's block time (12 seconds on Sepolia, one second on Amoy, one to two
  on Fuji). The [latency analysis](#latency-analysis) gives the shortest
  commit and reveal periods that worked on each network.
* **No event for a new tender.** `postTender` emits nothing, so a provider's
  client has to poll the contract to learn of new tenders, as the latency
  agents do.
* **Payments are in the network's native token.** Stablecoin payments,
  discussed in the paper, are not implemented.
* **Centralized pieces of the demo.** The off-chain database and, in the
  hosted demo, the server-side signing for the shared test accounts are
  conveniences of the prototype. With MetaMask the DApp signs in the user's
  wallet and uses the backend only for profiles, trip records and the
  stored bids.

## History

* **2023 to 2024.** Original prototype: contracts, DApp, Foundry gas reports
  and latency measurements.
* **9 and 10 November 2026.** Deployed to Sepolia, Amoy and Fuji; the reveal
  and payout logic was corrected and the test and deployment scripts in
  `testnet` were added.
* **12 November 2026.** Auction rules aligned with the protocol and threat
  model described in the paper: commitments bound to tender and bidder, a
  reveal period set by the hirer, winner determination as a separate step
  open to anyone, recorded failed reveals with suspension, no deposits or
  penalties, and the delivery time recorded on chain. These rules have not
  changed since.
* **27 and 28 November 2026.** Latency of the auction workflow measured on the
  deployed contracts (`testnet/latency.js`, results in `plots/latency`). The
  contracts were not changed.
* **3 December 2026.** Patient data taken off the blockchain, in two steps.
  In the morning `postTender` took a level of care and a commitment to the
  pick-up address in place of the address and a severity, and the tender form
  stopped asking about the patient's condition. Later that day the level of
  care moved into the committed trip record as well, so that a tender carries
  the commitment and nothing else about the trip. The record is kept in an
  off-chain database keyed by the tender id; after a sign-in with the wallet,
  the backend shows it to the hirer and to the registered providers that can
  bid on the tender, whose pages check it against the commitment. `Auctions`
  was redeployed on all three networks each time (`Accounts` once, in the
  morning), and the tenders and bids of the previous deployment were
  re-created on the new contracts (`testnet/migrate.js`); on Amoy, where the
  deploying account had run out of test POL, the tenders followed on
  5 December.
  The same day the DApp's labels were brought in line with the paper's
  vocabulary of scheduled patient transportation: the landing page's
  subtitle, the heading of the providers' page, the administrator's lists and
  forms for hirers, the profile page, and the About page, which now describes
  the auction, the roles and what is public.

[`testnet/DEPLOYMENT_REPORT.md`](testnet/DEPLOYMENT_REPORT.md) has the details
of each step, including the superseded addresses.
