# Running SCeFSTA on public testnets

Scripts for deploying the `Accounts` and `Auctions` contracts
(`../truffle/contracts`) to the testnets of the three networks evaluated in the
paper, and for running the Dapp on one machine against those deployments.

| Network | Testnet | Chain ID | Gas token |
| --- | --- | --- | --- |
| Ethereum | Sepolia | 11155111 | ETH |
| Polygon | Amoy | 80002 | POL |
| Avalanche | Fuji (C-Chain) | 43113 | AVAX |

Requires Node.js 22.5 or newer (the local backend uses the built-in
`node:sqlite`). Run everything below from this `testnet` folder.

```bash
npm install
```

## 1. Accounts

```bash
node accounts.js
```

Creates `accounts.json` (git-ignored) with one deployer per network and four
role accounts shared by all networks: `initiator` (transportation hirer),
`transport1` / `transport2` (transportation providers) and `facility`
(delivery verifier). To use an existing key as a deployer, pass it the first
time, e.g. `SEPOLIA_DEPLOYER_KEY=<hex key> node accounts.js`.

**These are throw-away testnet keys. Never fund them with real assets.**

`node balances.js` shows what every account holds on every network.

## 2. Test funds

Each deployer needs gas money on its own network. Faucets as of November 2026:

| Network | Faucet | Notes |
| --- | --- | --- |
| Sepolia | any Sepolia faucet | — |
| Amoy | https://faucet.polygon.technology | used here: 1 POL per claim; sign-in with GitHub or X |
| Amoy | https://www.alchemy.com/faucets/polygon-amoy | 0.1 POL; wallet must hold 0.001 ETH on mainnet |
| Fuji | https://faucet.zalalena.com/avalanche | used here: 0.005 AVAX; captcha only |
| Fuji | https://build.avax.network/console/primary-network/faucet | needs a Builder Hub account |

Rough needs: Sepolia and Fuji a negligible amount (gas there is nearly free);
Amoy about 0.7 POL at 56 gwei (deployment 0.34 POL, role funding up to 0.34
POL, of which one end-to-end run burns about 0.25 POL).

## 3. Test locally (optional, no funds needed)

```bash
node local-test.js
```

Runs the contracts' unit tests on an in-memory chain where time can be moved
forward instantly: that a tender puts a commitment to its trip record on chain
and never the pick-up address or the level of care, what a sealed bid's
commitment binds, the commit
/ reveal / winner-determination deadlines to the second, lowest revealed bid wins whatever
the order of the reveals, retraction only before the commit deadline, the
record of failed reveals and the suspension it leads to, payouts, the
confirmation time recorded for on-time and late deliveries, reclaim after the
due date.

## 4. Deploy

```bash
node deploy.js sepolia
node deploy.js amoy
node deploy.js fuji
```

Compiles with solc 0.8.21 (optimizer off, as in the Truffle config), deploys
`Accounts` then `Auctions`, and records the addresses in `deployments.json` and
`../project_code/deployments.json` (earlier addresses on the same network are
kept under `previous`). It also regenerates `../project_code/contractAbis.json`,
the ABIs the web app and its backend use. The deployer becomes the contracts'
`superAdmin`.

When only `Auctions.sol` has changed, the `Accounts` contract and the accounts
registered in it can stay:

```bash
node deploy.js <network> --accounts <Accounts address> <hash of the transaction that deployed it>
```

deploys a new `Auctions` contract against the existing `Accounts` contract.

## 5. Check the contracts end to end

```bash
node fund-roles.js <network>
node e2e.js <network>
```

`fund-roles.js` tops the role accounts up from the deployer (amounts per
network are in `networks.js`). `e2e.js` registers the roles, then runs five
tenders through every contract function: lowest bid wins (winner determination
triggered by a bystander) and is delivered on time, a bid that is never
revealed (recorded, and the provider suspended from bidding), a job that is
never delivered and gets reclaimed, a tender retracted during bidding, a late
delivery, and a tender nobody bids on. It checks that a tender carries a
commitment that its trip record opens (and that another address or another
level of care does not), with no part of the record in the transaction that
posted it; the deadlines; every payout;
that the contract records when each delivery was confirmed (before the due date
for the on-time one, after it for the late one, and none for the reclaimed
job), confirms the contract holds nothing from the run at the end, and prints
the gas used per call. For the length of the run it sets a strict reveal policy (one
failed reveal suspends for a minute or less) and restores the previous one
afterwards; each run leaves one failed reveal on `transport2`'s record. It
takes about seven minutes, refuses to start if a role account is low on funds,
and finishes by running `sync-db.js`, which gives the tenders and role accounts
it created matching rows in the Dapp's local database.

**Trip records.** A tender's pick-up address and level of care are not sent to
the contract. A script that posts a tender seals them with a random nonce
(`trip-record.js`:
`keccak256(abi.encode(street, city, state, zipCode, levelOfCare, nonce))`, the
level of care by its name, for example `"Wheelchair"`), posts only that
commitment, and first notes the record and the nonce in
`trip-records/<network>-<start of the Auctions address>.jsonl` (git-ignored).
`sync-db.js` copies those records into the `TripRecords` table of the Dapp's
database, matching each to its tender by the commitment on chain. A tender
whose record is on no file of this machine gets no row, and the Dapp says "Not
in this database" in its place.

**Who the backend gives a trip record to.**

```bash
node api-test.js <network>
```

starts the backend on a spare port against the network's deployment and its
database, signs in with the wallets of the role accounts and of an account
nobody registered, and compares what each is given with what the contracts say
it may see: the hirer the records of its own tenders, a provider those of the
tenders it can bid on, has bid on or has won, a delivery verifier and an
outsider none. It also checks that nothing is answered without a sign-in, that
a record is stored only from the tender's hirer and only if it opens the
commitment on chain, and that stored bids go to their own bidder only. It sends
no transaction.

To give every dashboard of the Dapp something to show, fill the deployment
with demo data afterwards:

```bash
node seed-demo.js <network>
```

It registers a few extra facilities, transport providers and initiators, posts
tenders that stay open for weeks (some with sealed bids from the two transport
accounts), runs some auctions to "in progress" with delivery dates weeks away,
delivers two, and writes the matching trip records and bid nonces to the
local database. Addresses, organisations and amounts are made up at random
(`sample-data.js`). It also sets a reveal policy suited to a shared demo
(three failed reveals within 30 days suspend a provider for one hour; the
contract's own default suspension is 30 days). Admins can change the policy on
the Admin page, under Transports.

## 6. Measure latency

```bash
node latency.js <network>            # add --pilot for one repetition of each setting
node latency.js <network> --only sweep,failures
node latency.js mainnets             # block intervals of the three main networks (read-only)
node latency-report.js               # tables and CSV files in ../plots/latency
node latency-figure.js               # ../plots/latency/end-to-end.svg
```

`latency.js` times the auction workflow on the deployed contracts with scripted
agents: from the hirer sending `postTender` to the winning provider reading the
`WinnerDetermined` event, for commit and reveal periods of different lengths,
for more bidders, for several auctions at once, and with injected failures
(bids never revealed, bids and reveals sent late, tenders without bids, a
hirer that never triggers winner determination). What is measured and how to
read it is in [`../plots/latency/README.md`](../plots/latency/README.md); the
plan of each network is the `SETTINGS` table at the top of the script.

The agents are accounts of their own, kept under `bench` in `accounts.json`:
one hirer, one verifier and up to ten providers. On first use the network's
deployer funds them and, as `superAdmin`, registers them on the deployed
`Accounts` contract. For the length of a run the reveal policy is changed so
that failed reveals suspend nobody, and it is put back at the end; after an
interrupted run, `node latency.js <network> --restore-policy` does that.
Every auction ends as a closed or unawarded tender, and the script finishes by
running `sync-db.js`, as `e2e.js` does.

Sepolia and Fuji cost next to nothing. On Amoy the plan is sixteen auctions and
needs about 1.1 POL at 56 gwei (about 0.07 POL per auction); part of it can be
run with `--only sweep --windows 8,10`.

## 7. Carry a deployment's data over to redeployed contracts

When the contracts change, the tenders, bids and accounts of the old pair can
be re-created on the new pair. The contracts have no import function (an
administrator who could write history into them could write any history), so
`migrate.js` does everything again through the contracts' own functions, each
call signed by the account that made it the first time:

```bash
node migrate.js <network> snapshot --db <old database>   # before deploying: read the old contracts
node deploy.js <network>
node migrate.js <network> database --db <old database>   # new database, same users
node e2e.js <network> migration/<network>-e2e-trips.json # tenders 0 to 4 are an e2e run
node migrate.js <network> replay --db <old database>     # the other tenders, in order
node migrate.js <network> database --db <old database>   # trip records and bid nonces
node migrate.js <network> verify                         # compare with the snapshot
```

Every tender keeps its id, hirer, escrowed amount, allowed facilities, bidders
in their order, revealed bids, winner and outcome (delivered on time or late,
reclaimed, retracted, unawarded, in progress, open). A sealed bid that was
never opened is copied as it is and can still be opened by the holder of its
nonce, because a commitment covers the tender id and the bidder but not the
contract. A tender's trip record is sealed again, with its old nonce, in the
form the new contract's tenders use; `--db` names the database that holds the
old records, and `snapshot` says whether every old commitment is opened by
one. Not carried over: the dates (a replayed tender has the dates of its
replay; a tender still open keeps its deadlines) and anything the new contract
has no field for. It needs the keys of the accounts involved, so it works for
deployments made with the scripts of this folder. Snapshots and progress are
kept in `migration/` (git-ignored).

`replay` can be run again at any time: it continues with the first tender the
new contract does not have yet, and it ends with a pass over all tenders that
finishes what an earlier run left undone (a winner not yet determined, a
delivery not yet confirmed, a payment not yet reclaimed), then runs `verify`.
Deliveries that were on time have to be confirmed again before their new due
date, so finish a replay in one sitting.

Before a group of tenders is posted, `replay` works out what the group costs
each account that sends in it (hirer, bidders, facility) and has the deployer
give every account that holds less the difference. If the deployer cannot,
nothing of the group is posted. Where the deployer cannot pay for everything
at once, `--tenders <n>` replays the next `n` tenders and stops; the next run
carries on from there.

On Amoy the scripts send only while the base fee is near its 30 gwei floor
(`fees` in `networks.js`). On some days the blocks there are full, and the fee
two or three times the floor, for six or seven minutes in every fifteen; a
transaction then waits. The bidding, reveal and delivery periods that
`migrate.js` and `e2e.js` use on Amoy are therefore 15 minutes or more, and a
run takes about 40 minutes per group of tenders.

## 8. Run the Dapp

```bash
node app-env.js <network>              # use MetaMask
node app-env.js <network> --dev-wallet # no MetaMask: in-page test wallet
node run.js backend                    # http://localhost:5001
node run.js frontend                   # http://localhost:3000
```

`app-env.js` writes `../project_code/.env.local` and `../backend-api/.env`.
Restart both servers after switching networks. First install the app's own
dependencies once: `npm ci` in `../project_code` and in `../backend-api`.

* **MetaMask mode** – import the keys from `accounts.json` into MetaMask and
  select the matching testnet; the landing page offers a "Switch to …" button
  if the wallet is on another chain.
* **Dev-wallet mode** – `project_code/devWallet.js` injects a stand-in for
  MetaMask; a small panel in the bottom-left corner switches between the test
  accounts. The page holds only their addresses: transactions are signed by
  the backend API (`backend-api/devWallet.js`) with the keys from
  `accounts.json`, which `app-env.js` writes to `backend-api/.env`. The
  backend signs only calls to this deployment's two contracts and the sign-in
  message it issued itself. Meant for testing with throw-away accounts:
  whoever can reach the app can act as them.

In both modes a dashboard signs in to the backend before it asks for trip
records or stored bids: the wallet signs a short message (MetaMask shows a
signature request; it is not a transaction and costs nothing), and the backend
answers with a token for twelve hours. The backend then reads the contracts to
decide which trip records the account is shown.

The backend keeps its data in
`../backend-api/data/ais-<network>-<start of the Auctions address>.sqlite`,
created on first start with the deployer as the only user (an admin). Each
deployment gets its own file because trip records are keyed by tender id, and
ids start again at 0 on a new `Auctions` contract; redeploying therefore
starts from an empty database automatically (or from the old one's users,
with `migrate.js`). Set `DB_DRIVER=mysql` (and `DB_HOST`, …) to use the
original MySQL server instead.
