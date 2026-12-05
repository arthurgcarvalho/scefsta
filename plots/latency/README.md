# Latency of the auction workflow

How long an auction takes on the deployed contracts, from the hirer's request
to the moment the winning provider knows it has the job, and how that changes
with the length of the commit and reveal periods, the number of bidders, the
number of auctions running at once, and with failures.

* **Results:** [results.md](results.md) (tables), [end-to-end.svg](end-to-end.svg)
  and [end-to-end.png](end-to-end.png) (figure; the band marks the five to ten
  minutes that the practitioners interviewed for the paper called a reasonable
  length for an auction). Measured on 27 and 28 November
  2026: 200 auctions, 1,983 transactions.
* **Table for a document:** [end-to-end-table.html](end-to-end-table.html) is
  the end-to-end table as a real HTML table in the paper's terms; open it in a
  browser, select the table and paste it into a word processor.
* **Data:** [auctions.csv](auctions.csv), [transactions.csv](transactions.csv)
  (every transaction, with its hash), [summary.json](summary.json), and the
  raw records in [raw](raw).
* **Scripts:** [`testnet/latency.js`](../../testnet/latency.js) takes the
  measurements, [`latency-report.js`](../../testnet/latency-report.js) writes
  the tables and [`latency-figure.js`](../../testnet/latency-figure.js) the
  figure.

## What is measured

The measurements run against the contracts listed in the repository's README
(the addresses in [`testnet/deployments.json`](../../testnet/deployments.json)),
on Ethereum Sepolia, Polygon Amoy and Avalanche Fuji, through the public RPC
endpoints in [`testnet/networks.js`](../../testnet/networks.js).

Scripted agents play the roles. Nobody clicks anything and no browser is
involved: the figures are the time the protocol and the network need, which is
the floor under any deployment, with or without people in the loop.

| Step | Who | When the agent acts |
| --- | --- | --- |
| `postTender(Tc, Tr, …)` | hirer | at the request; the clock starts here |
| read the new tender | providers | they poll the contract every 250 ms (it emits no event for a new tender) |
| `secretBid` | each provider | as soon as it has read the tender |
| `revealBid` | each provider | when its clock reaches the commit deadline `tc` |
| `determineWinner` | hirer | when its clock reaches the reveal deadline `tr` |
| read `WinnerDetermined` | winner | from the event log of the block that included the call; the clock stops here |
| `verifyDelivery` | verifier | straight after the award (no patient is moved; this times the payment) |

* **End-to-end time** of an auction: from the hirer's agent starting to sign
  `postTender` to the winning provider's agent holding the `WinnerDetermined`
  event. The contract has no separate acceptance step: a revealed bid is a
  binding offer, so the award is the assignment, and the provider can plan
  the trip as soon as it has read it.
* **Confirmation time** of a transaction: from the agent starting to sign it
  to the agent holding its receipt, that is, included in a block that the
  agent has seen (one confirmation). Finality comes later on some networks;
  the age of the `finalized` block at the time of the run is reported with the
  conditions.
* **Settlement time**: the confirmation time of `verifyDelivery`, the call
  that pays the provider.

The agents sign locally with a tracked nonce, a preset gas limit and a preset
fee, so the only thing sent to the network for a call is the transaction
itself. They follow the chain by asking for the head block every 200 ms.
Deadlines are compared with the local clock, corrected against NTP at the
start of each run (the correction is in the raw file). On Sepolia and Fuji the
tip is set far above the going rate, so that fees never delay a transaction;
the gas prices paid are in the results.

## Scenarios

| Scenario | What varies | Networks |
| --- | --- | --- |
| Period sweep | commit and reveal periods of equal length, from too short for any bid to comfortable; one auction at a time, two bidders | all three |
| Sending ahead | reveal and winner determination are sent 6 s before their deadline, so that they land in the block stamped with it | Sepolia |
| Bidders | 5 and 10 bidders in one auction | Sepolia, Fuji |
| Concurrency | 5, 10 and 20 auctions started in the same instant by one hirer, five bidders each, drawn from ten provider accounts | Fuji (10 auctions on Sepolia) |
| Failures | one of five bidders does not reveal; neither of two reveals; nobody bids; one bid is sent half a second after the commit deadline; one reveal half a second after the reveal deadline; the hirer never triggers winner determination and a bidder does it one block later | Sepolia, Fuji |

The number of auctions per setting is in the results. Fuji carries the full
plan (138 auctions). The Sepolia plan is shorter (46 auctions) because those
contracts also serve the hosted demo, whose pages list every tender. On Amoy
test tokens are rationed and gas cost 56 gwei on the day, so only the period
sweep was run there, with sixteen auctions: windows of 3 s and 5 s on
27 November, and of 8 s and 10 s on 28 November.

## What the runs leave on the deployed contracts

* **Accounts.** The agents are twelve accounts of their own (one hirer, one
  verifier, ten providers; two providers on Amoy), registered by each
  network's `superAdmin` through `Accounts.addInitiator`, `addHospital` and
  `addAmbulance`. Their addresses are in the first line of each raw file. The
  role accounts of the DApp and of `e2e.js` are not used, so their records are
  unchanged.
* **Tenders.** Every auction of a run is a tender with a made-up address. All
  of them end closed (delivered and paid) or unawarded, with nothing left in
  escrow.
* **Reveal policy.** For the length of a run `setRevealPolicy` raises the
  number of failed reveals that suspends a provider to 1,000,000, so that the
  failure scenarios can be repeated; the previous policy is put back when the
  run ends. Failed reveals are still recorded against the agents' addresses.

## Running it

```bash
cd testnet
node latency.js fuji                 # or sepolia, amoy; add --pilot for one repetition of each setting
node latency.js fuji --only sweep,failures
node latency.js mainnets             # block intervals of the three main networks (read-only)
node latency-report.js               # results.md, summary.json, the two CSV files
node latency-figure.js               # end-to-end.svg
```

The deployer of the network pays for the agents' gas. If a run is interrupted,
`node latency.js <network> --restore-policy` puts the reveal policy back.

## Reading the results with care

* **Test networks.** They run the software of their main networks, with less
  traffic. Block intervals of the main networks, read on the same day, are in
  the last table of the results; a busy main network can add waiting time that
  these runs did not see.
* **One client, public endpoints.** All agents ran on one machine and reached
  each network through one public RPC endpoint. The delay between a block's
  timestamp and the client seeing it (the head lag in the results) is part of
  every figure; a node of one's own would see blocks sooner. On Fuji the
  network put a transaction in a block within about a second of its being
  sent, and the endpoint showed that block about two seconds later.
* **An endpoint that stops answering.** During one batch on Fuji the public
  endpoint refused the client's requests twice, for about ten and about ninety
  seconds (61 failed requests). The transactions sent in those moments were in
  a block within a second, and the auctions of the batch were awarded on time,
  because the agents act on their own clocks; but the client learned of 60
  confirmations only when the endpoint answered again. These transactions are
  kept in every figure, which is why some maxima and means on Fuji are far
  above the medians. A client that must not go blind needs a second endpoint
  or its own node.
* **One confirmation.** A transaction counts when it is in a block. On
  Ethereum a block becomes final about a quarter of an hour later, and an
  award could in principle be undone by a reorganisation before that.
* **No people.** A person reading a tender, deciding on a price and approving
  a wallet prompt takes far longer than any figure here. The figures apply to
  automated bidding.
* **Gas.** The agents use preset gas limits, so the gas figures in the CSV
  files are not a cost measurement; the cost analysis in the repository's
  README is. One thing they do show: on Fuji no transaction was charged for
  less than half of its gas limit. The 158 transactions that needed less
  (every `determineWinner`, and the rejected late bids and reveals) were
  charged exactly half. On Sepolia and Amoy the charge was the gas used.
