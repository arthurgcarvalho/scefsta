// Summarises the raw results of latency.js (../plots/latency/raw/*.jsonl):
//
//   node latency-report.js
//
// writes, next to the raw folder,
//   results.md         the tables
//   summary.json       the same figures, machine-readable
//   end-to-end-table.html   the end-to-end table, to paste into a document
//   auctions.csv       one row per auction
//   transactions.csv   one row per transaction
// Pilot runs (file names ending in -pilot) are left out.
const fs = require("fs");
const path = require("path");

const DIR = path.join(__dirname, "..", "plots", "latency");
const RAW_DIR = path.join(DIR, "raw");
const ORDER = ["sepolia", "amoy", "fuji"];
const METHODS = ["postTender", "secretBid", "revealBid", "determineWinner", "verifyDelivery"];

const sorted = (values) => values.slice().sort((a, b) => a - b);
const quantile = (values, q) => {
  const s = sorted(values);
  if (!s.length) return null;
  const position = (s.length - 1) * q;
  const low = Math.floor(position);
  const high = Math.ceil(position);
  return s[low] + (s[high] - s[low]) * (position - low);
};
const mean = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);
const stats = (values) => ({
  n: values.length,
  median: quantile(values, 0.5),
  mean: mean(values),
  p90: quantile(values, 0.9),
  min: values.length ? Math.min(...values) : null,
  max: values.length ? Math.max(...values) : null,
});
const f1 = (x) => (x === null || x === undefined ? "n/a" : x.toFixed(1));
const f2 = (x) => (x === null || x === undefined ? "n/a" : x.toFixed(2));
const range = (s) => (s.n ? `${f1(s.median)} (${f1(s.min)} to ${f1(s.max)})` : "n/a");
const counts = (values) => {
  const out = {};
  for (const v of values) out[v] = (out[v] || 0) + 1;
  return Object.keys(out).sort((a, b) => a - b).map((k) => `${k} s: ${out[k]}`).join(", ");
};
const table = (head, rows) =>
  [`| ${head.join(" | ")} |`, `| ${head.map((h, i) => (i === 0 ? "---" : "---:")).join(" | ")} |`, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");

// ------------------------------------------------------------------- load

const runs = {}; // network -> { headers, ends, auctions }
for (const file of fs.readdirSync(RAW_DIR).filter((f) => f.endsWith(".jsonl") && !f.includes("-pilot")).sort()) {
  for (const line of fs.readFileSync(path.join(RAW_DIR, file), "utf8").split("\n").filter(Boolean)) {
    const record = JSON.parse(line);
    const run = (runs[record.network] = runs[record.network] || { files: new Set(), headers: [], ends: [], auctions: [] });
    run.files.add(file);
    if (record.type === "run") run.headers.push(record);
    else if (record.type === "end") run.ends.push(record);
    else if (record.type === "auction") run.auctions.push(record);
  }
}
const names = ORDER.filter((n) => runs[n]);
if (!names.length) throw new Error(`No results in ${RAW_DIR}`);

const summary = { generatedAt: new Date().toISOString(), networks: {} };
const out = [];
const section = (title, ...paragraphs) => out.push(`## ${title}`, "", ...paragraphs.flatMap((p) => [p, ""]));

const label = (name) => runs[name].headers[0].label;
const ok = (tx) => tx.status === 1;
const latency = (tx) => tx.tIncluded - tx.tSubmit;
const awardedClean = (a) => a.outcome === "awarded" && a.unintendedMisses === 0;
const normalBids = (a) => (a.bids || []).filter((b) => b.mode === "normal");

// ------------------------------------------------------------- conditions

{
  const rows = [];
  for (const name of names) {
    const run = runs[name];
    const first = run.headers[0];
    const last = run.ends[run.ends.length - 1] || {};
    const blocks = run.ends.reduce((sum, e) => sum + (e.blocks ? e.blocks.count : 0), 0);
    const weighted = (key) => {
      const parts = run.ends.filter((e) => e.blocks && e.blocks[key] !== null);
      const total = parts.reduce((sum, e) => sum + e.blocks.count, 0);
      return total ? parts.reduce((sum, e) => sum + e.blocks[key] * e.blocks.count, 0) / total : null;
    };
    const txs = run.auctions.flatMap((a) => a.txs);
    const prices = txs.filter((t) => t.gasPrice).map((t) => Number(t.gasPrice) / 1e9);
    const info = {
      label: first.label,
      chainId: first.chainId,
      rpcUrl: first.rpcUrl,
      accountsAddress: first.accountsAddress,
      auctionsAddress: first.auctionsAddress,
      from: first.startedAt,
      to: last.endedAt,
      // one entry per run on this network
      periods:
        run.headers
          .map((h, i) => `${h.startedAt.slice(0, 16).replace("T", " ")} to ${((run.ends[i] || {}).endedAt || "").slice(11, 16)}`)
          .join("; ") + " UTC",
      auctions: run.auctions.length,
      transactions: txs.length,
      blocksObserved: blocks,
      blockIntervalMean: weighted("intervalMean"),
      blockIntervalMax: Math.max(...run.ends.map((e) => (e.blocks ? e.blocks.intervalMax : 0))),
      headLagMedian: weighted("headLagMedian"),
      gasPriceGweiMedian: quantile(prices, 0.5),
      finalityLag: (last.finalityLagSeconds || first.finalityLagSeconds || {}),
      clockOffsetMs: first.clockOffsetMs,
      rpcCalls: run.ends.reduce((sum, e) => sum + (e.rpc ? e.rpc.calls : 0), 0),
      rpcErrors: run.ends.reduce((sum, e) => sum + (e.rpc ? e.rpc.errors : 0), 0),
      failures: run.ends.map((e) => e.failure).filter(Boolean),
    };
    summary.networks[name] = { conditions: info };
    rows.push([
      info.label,
      info.periods,
      info.auctions,
      info.transactions,
      info.blocksObserved,
      `${f2(info.blockIntervalMean)} (max ${info.blockIntervalMax})`,
      f2(info.headLagMedian),
      info.gasPriceGweiMedian < 0.001 ? info.gasPriceGweiMedian.toExponential(1) : f2(info.gasPriceGweiMedian),
      info.finalityLag.finalized === null || info.finalityLag.finalized === undefined ? "n/a" : info.finalityLag.finalized,
      `${info.rpcErrors} of ${info.rpcCalls}`,
    ]);
  }
  section(
    "1. Conditions of the runs",
    table(
      ["Network", "Period", "Auctions", "Transactions", "Blocks observed", "Block interval, mean s", "Head lag, median s", "Gas price paid, gwei", "Finalized block behind head, s", "Failed RPC requests"],
      rows
    ),
    "Head lag: the time between a block's timestamp and the moment the client saw it through the public RPC endpoint (clock corrected against NTP). " +
      "Finalized block behind head: the age of the block the endpoint reports as `finalized`, read at the end of the run. " +
      "Contracts and endpoints:",
    names
      .map((n) => {
        const c = summary.networks[n].conditions;
        return `* ${c.label}: Auctions \`${c.auctionsAddress}\`, Accounts \`${c.accountsAddress}\`, endpoint \`${c.rpcUrl}\``;
      })
      .join("\n")
  );
}

// ------------------------------------------------- per-transaction latency

{
  const rows = [];
  for (const name of names) {
    const txs = runs[name].auctions.flatMap((a) => a.txs).filter(ok);
    summary.networks[name].transactions = {};
    for (const method of METHODS) {
      const mine = txs.filter((t) => t.method === method);
      if (!mine.length) continue;
      const s = stats(mine.map(latency));
      const chain = stats(mine.map((t) => t.blockTimestamp - t.tSubmit));
      summary.networks[name].transactions[method] = { ...s, blockTimestampMinusSubmit: chain };
      rows.push([`${label(name)}: \`${method}\``, s.n, f2(s.median), f2(s.mean), f2(s.p90), f2(s.min), f2(s.max), f2(chain.median)]);
    }
    const all = stats(txs.map(latency));
    summary.networks[name].transactions.all = all;
    rows.push([`**${label(name)}: all calls**`, all.n, f2(all.median), f2(all.mean), f2(all.p90), f2(all.min), f2(all.max), ""]);
  }
  section(
    "2. Confirmation time of one transaction",
    "Seconds from the moment an agent starts signing a transaction to the moment it holds the receipt (included in a block, one confirmation). Successful transactions of all scenarios. " +
      "The last column is the block's timestamp minus the submission time: how soon the network put the transaction in a block, without the time the block took to reach the client.",
    table(["Call", "n", "Median", "Mean", "90th pct", "Min", "Max", "Block time minus submission, median"], rows)
  );
}

// ------------------------------------------------------------ window sweep

const sweepRow = (name, auctions, title) => {
  const bids = auctions.flatMap(normalBids);
  const clean = auctions.filter(awardedClean);
  const e2e = stats(clean.map((a) => a.endToEnd));
  const all = stats(auctions.filter((a) => a.endToEnd !== undefined).map((a) => a.endToEnd));
  return {
    title,
    auctions: auctions.length,
    awardedWithAllBids: clean.length,
    awarded: auctions.filter((a) => a.outcome === "awarded").length,
    unawarded: auctions.filter((a) => a.outcome === "unawarded").length,
    commitsOk: bids.filter((b) => b.commit === "ok").length,
    revealsOk: bids.filter((b) => b.reveal === "ok").length,
    bids: bids.length,
    endToEnd: e2e,
    endToEndAnyOutcome: all,
  };
};
{
  const rows = [];
  for (const name of names) {
    const sweep = runs[name].auctions.filter((a) => a.scenario === "sweep");
    const windows = [...new Set(sweep.map((a) => a.Tc))].sort((a, b) => a - b);
    summary.networks[name].sweep = [];
    for (const w of windows) {
      const row = sweepRow(name, sweep.filter((a) => a.Tc === w), `${w} + ${w}`);
      summary.networks[name].sweep.push({ window: w, ...row });
      rows.push([
        label(name), row.title, row.auctions, `${row.commitsOk} of ${row.bids}`, `${row.revealsOk} of ${row.bids}`,
        `${row.awardedWithAllBids} of ${row.auctions}`, range(row.endToEnd), range(row.endToEndAnyOutcome),
      ]);
    }
    const aware = runs[name].auctions.filter((a) => a.scenario === "slotaware");
    for (const key of [...new Set(aware.map((a) => a.label))]) {
      const group = aware.filter((a) => a.label === key);
      const row = sweepRow(name, group, `${group[0].Tc} + ${group[0].Tr}, sent ${group[0].lead} s ahead`);
      summary.networks[name].sweep.push({ window: `${group[0].Tc}+${group[0].Tr}`, lead: group[0].lead, ...row });
      rows.push([
        label(name), row.title, row.auctions, `${row.commitsOk} of ${row.bids}`, `${row.revealsOk} of ${row.bids}`,
        `${row.awardedWithAllBids} of ${row.auctions}`, range(row.endToEnd), range(row.endToEndAnyOutcome),
      ]);
    }
  }
  section(
    "3. End-to-end time of an auction, by length of the commit and reveal periods",
    "One auction at a time, two bidders. End-to-end: from the hirer's client starting to sign `postTender` to the winning provider's client reading the `WinnerDetermined` event. " +
      "\"Sent ahead\": the agents send the reveal and the winner determination that many seconds before the deadline, so that the transaction lands in the block stamped with the deadline (Ethereum's 12-second slots make this predictable).",
    table(
      ["Network", "Commit + reveal period, s", "Auctions", "Bids committed in time", "Bids revealed in time", "Awarded with every bid counted", "End-to-end when so, median (range), s", "End-to-end, any outcome, median (range), s"],
      rows
    )
  );
}

// ------------------------------------------------- smallest feasible window

{
  const rows = [];
  for (const name of names) {
    // bids that had room: the period sweep (one auction at a time) from the
    // shortest period at which every bid was in time
    const roomy = name === "sepolia" ? 36 : 5;
    const auctions = runs[name].auctions.filter((a) => a.scenario === "sweep" && a.Tc >= roomy);
    const bids = auctions.flatMap(normalBids);
    const commit = bids.filter((b) => b.commit === "ok").map((b) => b.commitLag);
    const reveal = bids.filter((b) => b.reveal === "ok" && b.revealAttempts === 1).map((b) => b.revealLag);
    const posts = runs[name].auctions.filter((a) => a.t0 !== undefined).map((a) => a.t0 - a.tRequest);
    const afterTr = runs[name].auctions.filter((a) => !a.lead && a.trigger === "hirer" && a.tNotified !== undefined).map((a) => a.tNotified - a.tr);
    const retries = bids.filter((b) => b.revealAttempts > 1).length;
    summary.networks[name].lags = {
      commit: stats(commit), reveal: stats(reveal), commitCounts: counts(commit), revealCounts: counts(reveal),
      requestToPostBlock: stats(posts), deadlineToAwardKnown: stats(afterTr), revealRetries: retries,
    };
    rows.push([label(name), commit.length, counts(commit), counts(reveal), f1(quantile(posts, 0.5)), f1(quantile(afterTr, 0.5))]);
  }
  section(
    "4. Where the time goes",
    "Commit lag: timestamp of the block that included a bid minus the timestamp of the block that included the tender (a bid counts only if this is below the commit period). " +
      "Reveal lag: timestamp of the block that included a reveal minus the commit deadline (it counts only if below the reveal period). Bids of the period sweep (one auction at a time) with periods long enough for every bid: 36 s on Sepolia, 5 s and more on Amoy and Fuji. " +
      "The last two columns are the parts of the end-to-end time outside the two periods: from the request to the tender's block, and from the reveal deadline to the winner knowing the award.",
    table(["Network", "Bids", "Commit lag", "Reveal lag", "Request to tender's block, median s", "Reveal deadline to award known, median s"], rows)
  );
}

// ----------------------------------------------------------------- workload

{
  const rows = [];
  for (const name of names) {
    const all = runs[name].auctions;
    const base = runs[name].headers[0] && all.find((a) => a.scenario === "bidders");
    if (!base) continue;
    const w = base.Tc;
    const groups = [
      ...[...new Set(all.filter((a) => a.scenario === "bidders").map((a) => a.bidders))].sort((a, b) => a - b).map((n) => ({
        title: `1 auction, ${n} bidders`, list: all.filter((a) => a.scenario === "bidders" && a.bidders === n),
      })),
      ...[...new Set(all.filter((a) => a.scenario === "concurrency").map((a) => a.concurrent))].sort((a, b) => a - b).map((c) => ({
        title: `${c} auctions at once, ${all.find((a) => a.scenario === "concurrency").bidders} bidders each`, list: all.filter((a) => a.scenario === "concurrency" && a.concurrent === c),
      })),
    ];
    groups.unshift({ title: "1 auction, 2 bidders (from section 3)", list: all.filter((a) => a.scenario === "sweep" && a.Tc === w) });
    summary.networks[name].workload = [];
    for (const group of groups) {
      if (!group.list.length) continue;
      const row = sweepRow(name, group.list, group.title);
      const batches = [...new Set(group.list.map((a) => a.batch))];
      // how many blocks the transactions of one phase of one batch were spread over
      const spread = (method) =>
        Math.max(
          ...batches.map((b) => new Set(group.list.filter((a) => a.batch === b).flatMap((a) => a.txs.filter((t) => t.method === method && ok(t)).map((t) => t.blockNumber))).size)
        );
      const perBatch = Math.max(...batches.map((b) => group.list.filter((a) => a.batch === b).flatMap((a) => a.txs).length));
      const groupBids = group.list.flatMap(normalBids);
      const maxCommitLag = Math.max(...groupBids.filter((b) => b.commit === "ok").map((b) => b.commitLag));
      const maxRevealLag = Math.max(...groupBids.filter((b) => b.reveal === "ok").map((b) => b.revealLag));
      summary.networks[name].workload.push({ ...row, window: w, batches: batches.length, transactionsPerBatch: perBatch, blocksForBids: spread("secretBid"), blocksForTenders: spread("postTender"), maxCommitLag, maxRevealLag });
      rows.push([
        label(name), `${w} + ${w}`, group.title, row.auctions, perBatch, `${row.commitsOk} of ${row.bids}`, `${row.revealsOk} of ${row.bids}`,
        `${row.awardedWithAllBids} of ${row.auctions}`, range(row.endToEnd), spread("secretBid"), `${maxCommitLag} / ${maxRevealLag}`,
      ]);
    }
  }
  if (rows.length) {
    section(
      "5. Workload: more bidders, and auctions running at the same time",
      "Auctions at once are started in the same instant by one hirer; their bidders are drawn from ten provider accounts, so each provider bids in several auctions at the same time.",
      table(
        ["Network", "Periods, s", "Workload", "Auctions", "Transactions per batch", "Bids committed in time", "Bids revealed in time", "Awarded with every bid counted", "End-to-end, median (range), s", "Blocks the bids of a batch were spread over, max", "Largest commit / reveal lag, s"],
        rows
      )
    );
  }
}

// ----------------------------------------------------------------- failures

{
  const rows = [];
  for (const name of names) {
    const failures = runs[name].auctions.filter((a) => a.scenario === "failures");
    summary.networks[name].failures = [];
    for (const key of [...new Set(failures.map((a) => a.label))]) {
      const group = failures.filter((a) => a.label === key);
      const e2e = stats(group.filter((a) => a.endToEnd !== undefined).map((a) => a.endToEnd));
      const outcomes = [...new Set(group.map((a) => a.outcome))].join(", ");
      const counted = group.map((a) => (a.bids || []).filter((b) => b.reveal === "ok").length);
      const item = {
        scenario: key, window: group[0].Tc, auctions: group.length, outcomes, endToEnd: e2e,
        bidsCounted: [...new Set(counted)].join(" or "), bidders: group[0].bidders,
        failedRevealsRecorded: [...new Set(group.map((a) => a.failedReveals))].join(" or "),
        winnerAsExpected: group.every((a) => a.winnerAsExpected !== false),
        othersUnaffected: group.every((a) => a.unintendedMisses === 0),
      };
      summary.networks[name].failures.push(item);
      rows.push([
        label(name), `${group[0].Tc} + ${group[0].Tr}`, key, item.auctions, outcomes, `${item.bidsCounted} of ${item.bidders}`,
        item.failedRevealsRecorded, range(e2e), item.winnerAsExpected && item.othersUnaffected ? "yes" : "NO",
      ]);
    }
  }
  if (rows.length) {
    section(
      "6. Failure conditions",
      "Each row is an auction with one injected failure. \"Bids counted\" are the bids revealed in time; \"as expected\" means the lowest of them won (or the tender closed unawarded when there was none) and no other bidder was affected. " +
        "A late bid or reveal is sent half a second after its deadline. With the hirer absent, the first bidder triggers winner determination one block interval after the reveal deadline.",
      table(["Network", "Periods, s", "Failure", "Auctions", "Outcome", "Bids counted", "Failed reveals recorded", "End-to-end, median (range), s", "As expected"], rows)
    );
  }
}

// --------------------------------------------------------------- settlement

{
  const rows = [];
  for (const name of names) {
    const settle = runs[name].auctions.filter((a) => typeof a.settlement === "number").map((a) => a.settlement);
    summary.networks[name].settlement = stats(settle);
    const s = stats(settle);
    rows.push([label(name), s.n, f2(s.median), f2(s.mean), f2(s.p90), f2(s.min), f2(s.max)]);
  }
  section(
    "7. Settlement",
    "Seconds from the delivery verifier's client starting to sign `verifyDelivery` to the receipt of the transaction that pays the provider and returns the rest of the escrow to the hirer.",
    table(["Network", "n", "Median", "Mean", "90th pct", "Min", "Max"], rows)
  );
}

// ----------------------------------------------------- unplanned incidents

{
  const lines = [];
  for (const name of names) {
    const all = runs[name].auctions;
    const txs = all.flatMap((a) => a.txs);
    const reverted = txs.filter((t) => !ok(t));
    const planned = all.filter((a) => a.scenario === "failures").flatMap((a) => a.txs).filter((t) => !ok(t)).length;
    const retried = all.flatMap((a) => a.bids || []).filter((b) => b.revealAttempts > 1).length;
    const outOfGas = txs.filter((t) => t.outOfGas).length;
    const incomplete = all.filter((a) => !["awarded", "unawarded"].includes(a.outcome)).length;
    const wrong = all.filter((a) => a.winnerAsExpected === false).length;
    const c = summary.networks[name].conditions;
    // in a block within 3 s of being sent, yet the receipt reached the client more than 6 s later
    const blind = txs.filter((t) => ok(t) && t.blockTimestamp - t.tSubmit < 3 && latency(t) - (t.blockTimestamp - t.tSubmit) > 6);
    const blindBy = {};
    for (const t of blind) blindBy[t.method] = (blindBy[t.method] || 0) + 1;
    const blindRange = blind.length ? `${f1(Math.min(...blind.map(latency)))} to ${f1(Math.max(...blind.map(latency)))} s` : "";
    summary.networks[name].incidents = { reverted: reverted.length, revertedPlanned: planned, revealsSentTooEarly: retried, outOfGas, incompleteAuctions: incomplete, unexpectedWinners: wrong, seenLate: blind.length, seenLateByMethod: blindBy, seenLateRange: blindRange };
    lines.push(
      `* ${label(name)}: ${txs.length} transactions, ${reverted.length} reverted (${planned} of them injected by the failure scenarios; the rest are bids and reveals that missed a short period), ` +
        `${retried} reveals had to be sent twice because the first landed in a block stamped before the deadline, ${outOfGas} ran out of gas, ` +
        `${incomplete} auctions did not reach an outcome, ${wrong} outcomes differed from the lowest revealed bid, ${c.rpcErrors} of ${c.rpcCalls} RPC requests failed` +
        (c.failures.length ? `; run stopped early: ${c.failures.join("; ")}` : "") + "." +
        (blind.length
          ? ` ${blind.length} transactions (${Object.entries(blindBy).map(([m, n]) => `${n} \`${m}\``).join(", ")}) were in a block within three seconds of being sent, but their receipts reached the client ${blindRange} after sending, because the endpoint did not answer in between; they are included in every figure above.`
          : "")
    );
  }
  section("8. Unplanned incidents", lines.join("\n"));
}

// main networks, if measured
const mainFile = path.join(DIR, "mainnet-block-intervals.json");
if (fs.existsSync(mainFile)) {
  const main = JSON.parse(fs.readFileSync(mainFile, "utf8"));
  summary.mainnets = main;
  section(
    "9. Block intervals of the main networks",
    `The last 300 blocks of each main network, read on ${main.measuredAt.slice(0, 10)} (\`node latency.js mainnets\`), for comparison with the test networks above.`,
    table(
      ["Network", "Mean s", "Median s", "95th pct s", "Max s"],
      Object.values(main.networks).map((n) => [n.label, f2(n.mean), n.median, n.p95, n.max])
    )
  );
}

// ---------------------------------------------------------------- csv files

const csv = (rows) => rows.map((r) => r.map((v) => (v === undefined || v === null ? "" : String(v).includes(",") ? `"${v}"` : v)).join(",")).join("\n") + "\n";
const auctionRows = [["network", "scenario", "label", "batch", "concurrent", "tenderId", "Tc", "Tr", "lead", "bidders", "trigger", "outcome", "bidsCommitted", "bidsRevealed", "unintendedMisses", "failedReveals", "endToEnd", "requestToTenderBlock", "revealDeadlineToAwardKnown", "settlement", "tRequest"]];
const txRows = [["network", "scenario", "label", "tenderId", "method", "from", "attempt", "status", "latency", "ackAfter", "blockTimestampMinusSubmit", "blockNumber", "gasUsed", "gasLimit", "gasPriceWei", "hash"]];
for (const name of names) {
  for (const a of runs[name].auctions) {
    const bids = a.bids || [];
    auctionRows.push([
      name, a.scenario, a.label, a.batch, a.concurrent, a.tenderId, a.Tc, a.Tr, a.lead, a.bidders, a.trigger, a.outcome,
      bids.filter((b) => b.commit === "ok").length, bids.filter((b) => b.reveal === "ok").length, a.unintendedMisses, a.failedReveals,
      a.endToEnd, a.t0 !== undefined ? (a.t0 - a.tRequest).toFixed(3) : "", a.tNotified !== undefined ? (a.tNotified - a.tr).toFixed(3) : "", a.settlement,
      new Date(a.tRequest * 1000).toISOString(),
    ]);
    for (const t of a.txs) {
      txRows.push([
        name, a.scenario, a.label, a.tenderId, t.method, t.from, t.attempt, t.status, latency(t).toFixed(3), (t.tAck - t.tSubmit).toFixed(3),
        (t.blockTimestamp - t.tSubmit).toFixed(3), t.blockNumber, t.gasUsed, t.gasLimit, t.gasPrice, t.hash,
      ]);
    }
  }
}
fs.writeFileSync(path.join(DIR, "auctions.csv"), csv(auctionRows));
fs.writeFileSync(path.join(DIR, "transactions.csv"), csv(txRows));
fs.writeFileSync(path.join(DIR, "summary.json"), JSON.stringify(summary, null, 2) + "\n");

// The end-to-end table as a real HTML table, in the paper's terms, so that it
// can be opened in a browser, selected and pasted into a word processor as a
// table (a Markdown table pastes as text).
{
  const PAPER_NAMES = { sepolia: "Ethereum (Sepolia)", amoy: "Polygon (Amoy)", fuji: "Avalanche (Fuji)" };
  const cell = "border: 1px solid #000; padding: 4px 8px; text-align: center; vertical-align: middle; font-family: Arial, sans-serif; font-size: 10pt;";
  const td = (text, extra = "") => `<td style="${cell}${extra}">${text}</td>`;
  const body = [];
  for (const name of names) {
    summary.networks[name].sweep.forEach((item, index) => {
      const window = item.lead
        ? `${String(item.window).replace("+", " s + ")} s, transactions sent ${item.lead} s before the deadlines`
        : `${item.window} s + ${item.window} s`;
      const e = item.endToEnd;
      const latency = e.n
        ? `${e.median.toFixed(1)} s (${e.min.toFixed(1)}\u2013${e.max.toFixed(1)})`
        : item.commitsOk === 0
          ? "no commitment in time"
          : `${item.commitsOk} of ${item.bids} commitments in time`;
      body.push(`<tr>${td(index === 0 ? PAPER_NAMES[name] : "")}${td(window)}${td(`${item.awardedWithAllBids} of ${item.auctions}`)}${td(latency)}</tr>`);
    });
  }
  const head = ["Network", "Bidding + reveal window (T<sub>c</sub> + T<sub>r</sub>)", "Auctions awarded with every bid counted", "End-to-end latency, median (range)"]
    .map((h) => td(h, " font-weight: bold;"))
    .join("");
  fs.writeFileSync(
    path.join(DIR, "end-to-end-table.html"),
    [
      "<!doctype html>",
      '<html lang="en"><head><meta charset="utf-8"><title>End-to-end latency table</title></head>',
      '<body style="font-family: Arial, sans-serif; font-size: 10pt; margin: 24px;">',
      "<p><i>End-to-end latency of an auction by network and by length of the bidding and reveal windows (one auction at a time, two bidders).</i></p>",
      '<table style="border-collapse: collapse;">',
      `<tr>${head}</tr>`,
      ...body,
      "</table>",
      "</body></html>",
      "",
    ].join("\n")
  );
}
fs.writeFileSync(
  path.join(DIR, "results.md"),
  [
    "# Latency of the auction workflow: results",
    "",
    `Generated by \`testnet/latency-report.js\` from the raw results in [\`raw\`](raw) (${names.map((n) => [...runs[n].files].join(", ")).join(", ")}). ` +
      "How the measurements were taken is described in [README.md](README.md). All times are in seconds.",
    "",
    ...out,
  ].join("\n")
);
console.log(out.join("\n"));
