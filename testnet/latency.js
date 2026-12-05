// End-to-end latency of the auction workflow on the deployed contracts
// (deployments.json), measured with scripted agents that call the contracts
// directly: no browser and no people in the loop.
//
//   node latency.js <sepolia|amoy|fuji> [--only sweep,slotaware,bidders,concurrency,failures] [--pilot]
//   node latency.js amoy --only sweep --windows 8,10   only these windows of the sweep
//   node latency.js <network> --restore-policy     after an interrupted run
//   node latency.js mainnets                       block intervals of the three main networks
//
// One hirer agent, one verifier agent and up to ten provider agents play a
// tender from the hirer's request to the moment the winning provider's client
// has the award in hand:
//
//   hirer      postTender(Tc, Tr, ...)                      at the request
//   providers  read the new tender from the contract, then secretBid at once
//   providers  revealBid when the clock reaches tc
//   hirer      determineWinner when the clock reaches tr
//   winner     reads the WinnerDetermined event            = end of the auction
//   verifier   verifyDelivery, sent straight away: it times the settlement and
//              leaves the tender closed, with nothing held in escrow
//
// Every transaction is timed from the moment the agent starts signing it to
// the moment its receipt is in the agent's hands. The scenarios vary the
// length of the commit and reveal periods, the number of bidders and the
// number of auctions running at the same time, and inject failures: providers
// that do not reveal, bid late or reveal late, tenders nobody bids on, and a
// hirer that never triggers winner determination.
//
// The agents are accounts of their own (accounts.json -> bench), registered on
// the deployed Accounts contract by the superAdmin the first time the script
// runs, so the role accounts used by the Dapp and by e2e.js keep their
// records. For the length of a run the reveal policy is set so that failed
// reveals are recorded without suspending anyone (as e2e.js does with its own
// policy), and put back afterwards.
//
// Raw results: ../plots/latency/raw/<network>-<start time>.jsonl, one line per
// auction with every transaction in it. latency-report.js summarises them.
const dgram = require("dgram");
const fs = require("fs");
const path = require("path");
const { randomInt } = require("crypto");
const {
  JsonRpcProvider,
  Wallet,
  Contract,
  Interface,
  keccak256,
  parseEther,
  parseUnits,
  formatEther,
  formatUnits,
  ZeroAddress,
} = require("ethers");
const { getNetwork } = require("./networks");
const { loadAccounts, ACCOUNTS_FILE } = require("./accounts");
const { compile } = require("./compile");
const { sealedBid } = require("./sealed-bid");
const { randomAddress } = require("./sample-data");
const { newTrip } = require("./trip-record");
const { syncDatabase } = require("./sync-db");

const RAW_DIR = path.join(__dirname, "..", "plots", "latency", "raw");
const DEPLOYMENTS_FILE = path.join(__dirname, "deployments.json");
// the reveal policy to put back, kept on disk in case a run is interrupted
const STATE_FILE = path.join(__dirname, "latency-state.json");

const MAX_BID = 100000n; // wei placed in escrow per tender
const DELIVERY_TIME = 3600; // seconds; deliveries are confirmed at once here
const LATE_BY = 0.5; // seconds after a deadline at which a "late" agent acts
const NEVER_SUSPEND = 1000000n; // failed reveals needed for a suspension during a run

// Per network: how the agents price and time their transactions, and the
// plan. Windows are [seconds, repetitions]; a window W means Tc = Tr = W.
// Gas limits are about 1.5 to 2 times the gas the calls used in the
// end-to-end runs on these deployments (see the README).
const SETTINGS = {
  sepolia: {
    providers: 10,
    bidders: 2,
    tipGwei: "0.01", // far above the going tip, so fees never delay inclusion
    feeMultiplier: 3n, // max fee = 3 x base fee + tip
    funding: { hirer: "0.03", provider: "0.01", verifier: "0.01" },
    guard: 0, // seconds after a deadline at which agents send
    blockSeconds: 12,
    inclusionTimeout: 240,
    base: 36,
    // kept short: these contracts also serve the hosted demo, which lists
    // every tender
    sweep: [[12, 2], [24, 8], [36, 8]],
    // [Tc, Tr, lead, repetitions]: agents send `lead` seconds before the
    // deadline, so that the transaction is in the block stamped with it
    slotAware: [[24, 12, 6, 8]],
    bidderCounts: [[5, 2], [10, 2]],
    concurrency: [[10, 1]],
    concurrencyBidders: 5,
    failureReps: 1,
    gas: { postTender: 3600000, secretBid: 700000, revealBid: 400000, determineBase: 600000, determinePerBidder: 600000, verifyDelivery: 450000 },
  },
  fuji: {
    providers: 10,
    bidders: 2,
    tipGwei: "0.000001",
    feeMultiplier: 3n,
    funding: { hirer: "0.0002", provider: "0.0001", verifier: "0.0001" },
    guard: 0.25,
    blockSeconds: 2,
    inclusionTimeout: 90,
    base: 10,
    sweep: [[2, 6], [3, 10], [5, 10], [8, 10], [10, 10], [15, 6]],
    bidderCounts: [[5, 6], [10, 6]],
    concurrency: [[5, 2], [10, 2], [20, 1]],
    concurrencyBidders: 5,
    failureReps: 4,
    gas: { postTender: 650000, secretBid: 170000, revealBid: 110000, determineBase: 120000, determinePerBidder: 120000, verifyDelivery: 150000 },
  },
  amoy: {
    // gas costs real faucet money here (about 56 gwei): two providers and a
    // handful of auctions
    providers: 2,
    bidders: 2,
    tipGwei: "26",
    feeMultiplier: null, // the base fee sits at its floor: max fee = 1.25 x base + tip
    funding: { hirer: "0.31", provider: "0.12", verifier: "0.075" },
    guard: 0.25,
    blockSeconds: 1,
    inclusionTimeout: 90,
    base: 5,
    sweep: [[5, 4], [3, 4], [8, 4], [10, 4]],
    gas: { postTender: 700000, secretBid: 220000, revealBid: 170000, determineBase: 150000, determinePerBidder: 150000, verifyDelivery: 220000 },
  },
};

const MAINNETS = {
  ethereum: { label: "Ethereum", chainId: 1, rpcUrl: "https://ethereum-rpc.publicnode.com" },
  polygon: { label: "Polygon PoS", chainId: 137, rpcUrl: "https://gateway.tenderly.co/public/polygon" },
  avalanche: { label: "Avalanche C-Chain", chainId: 43114, rpcUrl: "https://avalanche-c-chain-rpc.publicnode.com" },
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// The agents act on deadlines, so the local clock is corrected against NTP.
const clock = { offsetMs: 0 };
const now = () => (Date.now() + clock.offsetMs) / 1000;
const sleepUntil = (t) => sleep(Math.max(0, (t - now()) * 1000));
const hex = (n) => "0x" + BigInt(n).toString(16);
const ms = (seconds) => Math.round(seconds * 1000) / 1000;
const messageOf = (error) =>
  String((error && error.error && error.error.message) || (error && error.shortMessage) || (error && error.message) || error);
const median = (values) => {
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
};
const quantile = (values, q) => {
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : null;
};

// offset to add to the local clock, in milliseconds (one SNTP exchange)
function sntpOffset(host, timeoutMs = 2500) {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket("udp4");
    const packet = Buffer.alloc(48);
    packet[0] = 0x1b; // version 3, client
    let sent;
    const finish = (fn, value) => {
      clearTimeout(timer);
      try { socket.close(); } catch (error) { /* already closed */ }
      fn(value);
    };
    const timer = setTimeout(() => finish(reject, new Error("timeout")), timeoutMs);
    socket.on("error", (error) => finish(reject, error));
    socket.on("message", (msg) => {
      const received = Date.now();
      const at = (offset) =>
        (msg.readUInt32BE(offset) - 2208988800) * 1000 + (msg.readUInt32BE(offset + 4) / 2 ** 32) * 1000;
      finish(resolve, (at(32) - sent + (at(40) - received)) / 2);
    });
    sent = Date.now();
    socket.send(packet, 123, host);
  });
}

async function measureClockOffset() {
  const samples = [];
  for (const host of ["time.windows.com", "pool.ntp.org", "time.cloudflare.com"]) {
    for (let i = 0; i < 2; i++) {
      try { samples.push(await sntpOffset(host)); } catch (error) { /* try the next */ }
    }
  }
  return samples.length ? median(samples) : null;
}

class Rpc {
  constructor(url, chainId) {
    this.provider = new JsonRpcProvider(url, chainId, { staticNetwork: true, batchMaxCount: 1 });
    this.calls = 0;
    this.errors = 0;
    this.errorSamples = [];
  }
  note(method, error) {
    this.errors++;
    if (this.errorSamples.length < 20) this.errorSamples.push(`${method}: ${messageOf(error).slice(0, 160)}`);
  }
  // quiet: an error is an expected answer (a read of something not there yet)
  async call(method, params = [], { retries = 2, quiet = false } = {}) {
    for (let attempt = 0; ; attempt++) {
      this.calls++;
      try {
        return await this.provider.send(method, params);
      } catch (error) {
        if (!quiet) this.note(method, error);
        if (attempt >= retries) throw error;
        await sleep(100 * (attempt + 1));
      }
    }
  }
}

// Follows the head of the chain by polling. A transaction counts as included
// when a block that lists it has been loaded.
class ChainWatcher {
  constructor(rpc, pollMs) {
    this.rpc = rpc;
    this.pollMs = pollMs;
    this.head = null;
    this.latest = null;
    this.blocks = [];
    this.waiters = new Map(); // tx hash -> resolvers
    this.running = false;
  }
  async start() {
    this.running = true;
    this.loop = this.run();
    while (!this.latest) await sleep(50);
  }
  async stop() {
    this.running = false;
    await this.loop;
  }
  async run() {
    while (this.running) {
      const started = Date.now();
      try {
        const n = Number(await this.rpc.call("eth_blockNumber", [], { retries: 0 }));
        const seen = now();
        if (this.head === null) await this.load(n, seen, true);
        else for (let k = this.head + 1; k <= n; k++) await this.load(k, seen, false);
      } catch (error) { /* counted by the Rpc; poll again */ }
      await sleep(Math.max(0, this.pollMs - (Date.now() - started)));
    }
  }
  async load(number, seen, first) {
    let block = null;
    for (let attempt = 0; attempt < 200 && !block; attempt++) {
      // a node of the endpoint that has not caught up yet answers null
      block = await this.rpc.call("eth_getBlockByNumber", [hex(number), false], { retries: 0 }).catch(() => null);
      if (!block) await sleep(40);
    }
    this.head = number;
    if (!block) return;
    const info = {
      number,
      timestamp: Number(block.timestamp),
      seen, // when the new head number was first seen
      loaded: now(),
      txCount: block.transactions.length,
      gasUsed: Number(block.gasUsed),
      gasLimit: Number(block.gasLimit),
      baseFee: block.baseFeePerGas ? BigInt(block.baseFeePerGas) : 0n,
      first, // the block that was the head when the watcher started
    };
    this.latest = info;
    this.blocks.push(info);
    for (const hash of block.transactions) {
      const resolvers = this.waiters.get(hash);
      if (resolvers) {
        this.waiters.delete(hash);
        for (const resolve of resolvers) resolve(info);
      }
    }
  }
  // resolves with the block that includes the transaction, or null on timeout
  waitFor(hash, timeoutSeconds) {
    return new Promise((resolve) => {
      const done = (info) => {
        clearTimeout(timer);
        resolve(info);
      };
      const timer = setTimeout(() => {
        const rest = (this.waiters.get(hash) || []).filter((fn) => fn !== done);
        if (rest.length) this.waiters.set(hash, rest);
        else this.waiters.delete(hash);
        resolve(null);
      }, timeoutSeconds * 1000);
      this.waiters.set(hash, [...(this.waiters.get(hash) || []), done]);
    });
  }
}

// How a provider's client learns of new tenders: the contract has no event
// for them, so it reads the next tender id until it exists.
class TenderScanner {
  constructor(rpc, iface, address, nextId, pollMs) {
    Object.assign(this, { rpc, iface, address, nextId, pollMs });
    this.expected = new Map(); // trip commitment -> resolve
    this.running = true;
    this.loop = this.run();
  }
  async stop() {
    this.running = false;
    await this.loop;
  }
  expect(commitment, timeoutSeconds) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.expected.delete(commitment);
        resolve(null);
      }, timeoutSeconds * 1000);
      this.expected.set(commitment, (tender) => {
        clearTimeout(timer);
        resolve(tender);
      });
    });
  }
  async run() {
    while (this.running) {
      let found = false;
      if (this.expected.size) {
        try {
          const data = await this.rpc.call(
            "eth_call",
            [{ to: this.address, data: this.iface.encodeFunctionData("tenders", [this.nextId]) }, "latest"],
            { retries: 0, quiet: true }
          );
          const [details] = this.iface.decodeFunctionResult("tenders", data);
          const id = this.nextId++;
          found = true;
          // a tender posted by someone else (the Dapp) is skipped
          const resolve = this.expected.get(details.tripCommitment);
          if (resolve) {
            this.expected.delete(details.tripCommitment);
            resolve({
              id,
              t0: Number(details.postDate),
              tc: Number(details.auctionDate),
              tr: Number(details.revealDate),
              discovered: now(),
            });
          }
        } catch (error) { /* no such tender yet */ }
      }
      if (!found) await sleep(this.pollMs);
    }
  }
}

// An account that signs with a locally tracked nonce and preset fees and gas
// limits, so that nothing but the transaction itself goes to the network.
class Agent {
  constructor(name, privateKey, ctx) {
    this.name = name;
    this.wallet = new Wallet(privateKey);
    this.address = this.wallet.address;
    this.ctx = ctx;
    this.nonce = null;
  }
  async init() {
    this.nonce = Number(await this.ctx.rpc.call("eth_getTransactionCount", [this.address, "pending"]));
  }
  // Never throws for an on-chain failure: the record says what happened.
  async transact(method, data, gasLimit, value = 0n) {
    const { rpc, chain, chainId, auctionsAddress, settings } = this.ctx;
    const fees = this.ctx.fees();
    const nonce = this.nonce++;
    const record = { method, from: this.name, nonce, gasLimit, tSubmit: ms(now()) };
    const raw = await this.wallet.signTransaction({
      type: 2,
      chainId,
      to: auctionsAddress,
      data,
      nonce,
      gasLimit,
      value,
      maxFeePerGas: fees.maxFeePerGas,
      maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
    });
    const hash = keccak256(raw);
    record.hash = hash;
    const inclusion = chain.waitFor(hash, settings.inclusionTimeout);
    for (let attempt = 0; ; attempt++) {
      try {
        await rpc.provider.send("eth_sendRawTransaction", [raw]);
        break;
      } catch (error) {
        const message = messageOf(error);
        if (/already known|already imported|known transaction|already exists/i.test(message)) break;
        rpc.note("eth_sendRawTransaction", error);
        if (attempt >= 3 || /nonce|underpriced|insufficient|exceeds|invalid|intrinsic/i.test(message)) {
          throw new Error(`${this.name} could not submit ${method}: ${message}`);
        }
        await sleep(150);
      }
    }
    record.tAck = ms(now());
    const block = await inclusion;
    let receipt = null;
    for (let attempt = 0; attempt < 200 && !receipt; attempt++) {
      receipt = await rpc.call("eth_getTransactionReceipt", [hash], { retries: 0 }).catch(() => null);
      if (!receipt) {
        if (!block && attempt >= 5) break;
        await sleep(40);
      }
    }
    if (!receipt) throw new Error(`${this.name}: ${method} ${hash} was not included within ${settings.inclusionTimeout}s`);
    record.tIncluded = ms(now());
    record.blockNumber = Number(receipt.blockNumber);
    const info = block || chain.blocks.find((b) => b.number === record.blockNumber);
    record.blockTimestamp = info
      ? info.timestamp
      : Number((await rpc.call("eth_getBlockByNumber", [receipt.blockNumber, false])).timestamp);
    if (info && !info.first) {
      record.tBlockSeen = ms(info.seen);
      record.tBlockLoaded = ms(info.loaded);
    }
    record.status = Number(receipt.status);
    record.gasUsed = Number(receipt.gasUsed);
    record.gasPrice = BigInt(receipt.effectiveGasPrice).toString();
    record.outOfGas = record.status === 0 && record.gasUsed >= gasLimit * 0.98;
    record.logs = receipt.logs;
    return record;
  }
}

// ---------------------------------------------------------------- one auction

async function runAuction(ctx, spec) {
  const { iface, scanner, hirer, verifier, settings, rpc } = ctx;
  const lead = spec.lead || 0;
  const guard = spec.lead ? 0 : settings.guard;
  // the trip record stays off chain: the tender carries its level of care
  // and a commitment to the pick-up address
  const trip = ctx.newTrip();
  const count = spec.bidders.length;
  const rec = {
    type: "auction",
    network: ctx.net.name,
    scenario: spec.scenario,
    label: spec.label,
    batch: spec.batch,
    concurrent: spec.concurrent,
    Tc: spec.Tc,
    Tr: spec.Tr,
    lead,
    guard,
    bidders: count,
    trigger: spec.trigger || "hirer",
    grace: spec.grace || 0,
    txs: [],
  };
  const keep = (tx, role, extra = {}) => {
    const { logs, ...rest } = tx;
    rec.txs.push({ ...rest, role, ...extra });
    return tx;
  };
  // a call that ran out of gas doubles the limit for that call from then on
  const sendWith = async (agent, method, args, role, extra) => {
    const tx = keep(
      await agent.transact(method, iface.encodeFunctionData(method, args), ctx.gasLimit(method, count), method === "postTender" ? MAX_BID : 0n),
      role,
      extra
    );
    if (tx.outOfGas) ctx.gasBoost[method] = (ctx.gasBoost[method] || 1) * 2;
    return tx;
  };

  const discovery = scanner.expect(trip.commitment, settings.inclusionTimeout + 30);
  rec.tRequest = ms(now());
  const posting = sendWith(
    hirer,
    "postTender",
    [spec.Tc, spec.Tr, DELIVERY_TIME, trip.commitment, [verifier.address]],
    "hirer"
  );
  const tender = await discovery; // what the providers see
  if (!tender) {
    await posting;
    rec.outcome = "post-failed";
    return rec;
  }
  Object.assign(rec, { tenderId: tender.id, t0: tender.t0, tc: tender.tc, tr: tender.tr, tDiscovered: ms(tender.discovered) });

  const bidderFlow = async (bidder) => {
    const mode = bidder.mode || "normal";
    const out = { provider: bidder.agent.name, mode, commit: "none", reveal: "none", revealAttempts: 0 };
    if (mode === "noBid") return out;
    const sealed = sealedBid(tender.id, bidder.agent.address, BigInt(1000 + randomInt(98000)));
    out.bid = Number(sealed.bid);
    if (mode === "lateCommit") await sleepUntil(tender.tc + LATE_BY);
    let commit;
    for (let attempt = 1; ; attempt++) {
      commit = await sendWith(bidder.agent, "secretBid", [tender.id, sealed.commitment], "provider", { attempt });
      if (!(commit.outOfGas && attempt < 3)) break;
    }
    out.commitLag = commit.blockTimestamp - tender.t0;
    if (commit.status !== 1) {
      out.commit = commit.blockTimestamp >= tender.tc ? "late" : "failed";
      return out;
    }
    out.commit = "ok";
    if (mode === "noReveal") return out;
    await sleepUntil(mode === "lateReveal" ? tender.tr + LATE_BY : tender.tc - lead + guard);
    for (;;) {
      out.revealAttempts++;
      const reveal = await sendWith(bidder.agent, "revealBid", [tender.id, sealed.bid, sealed.nonce], "provider", { attempt: out.revealAttempts });
      out.revealLag = reveal.blockTimestamp - tender.tc;
      if (reveal.status === 1) {
        out.reveal = "ok";
        break;
      }
      // sent too early for the chain's clock, or with too little gas: again
      if ((reveal.blockTimestamp < tender.tc || reveal.outOfGas) && out.revealAttempts < 5) continue;
      out.reveal = reveal.blockTimestamp >= tender.tr ? "late" : "failed";
      break;
    }
    return out;
  };

  const determineFlow = async () => {
    const backup = rec.trigger === "backup";
    await sleepUntil(tender.tr - lead + guard + rec.grace);
    for (let attempt = 1; attempt <= 6; attempt++) {
      const tx = await sendWith(backup ? spec.bidders[0].agent : hirer, "determineWinner", [tender.id], backup ? "provider" : "hirer", { attempt });
      if (tx.status === 1) return tx;
      if (tx.blockTimestamp >= tender.tr && !tx.outOfGas) return null;
    }
    return null;
  };

  const flows = spec.bidders.map(bidderFlow);
  const determining = determineFlow();
  await posting;
  rec.bids = await Promise.all(flows);
  const award = await determining;
  if (!award) {
    rec.outcome = "determine-failed";
    return rec;
  }
  const winnerEvent = award.logs
    .map((log) => {
      try { return iface.parseLog(log); } catch (error) { return null; }
    })
    .find((parsed) => parsed && parsed.name === "WinnerDetermined");
  rec.winner = winnerEvent.args.winner;
  rec.winningBid = Number(winnerEvent.args.winningBid);
  rec.failedReveals = award.logs.filter((log) => log.topics[0] === ctx.topics.RevealFailed).length;
  rec.outcome = rec.winner === ZeroAddress ? "unawarded" : "awarded";
  rec.tAwardIncluded = award.tIncluded;
  // The winner's client learns of the award from the event log of that block:
  // one more read, starting when the block is known.
  const started = now();
  for (let attempt = 0; attempt < 100; attempt++) {
    const logs = await rpc
      .call("eth_getLogs", [{ address: ctx.auctionsAddress, fromBlock: hex(award.blockNumber), toBlock: hex(award.blockNumber), topics: [ctx.topics.WinnerDetermined] }], { retries: 0 })
      .catch(() => []);
    if (logs.some((log) => log.transactionHash === award.hash)) break;
    await sleep(40);
  }
  rec.notifyRead = ms(now() - started);
  rec.tNotified = ms((award.tBlockLoaded || award.tIncluded) + rec.notifyRead);
  rec.endToEnd = ms(rec.tNotified - rec.tRequest);

  // what the contract should have decided, from the bids that were revealed
  const revealed = rec.bids.filter((b) => b.reveal === "ok");
  const lowest = revealed.length ? Math.min(...revealed.map((b) => b.bid)) : null;
  rec.winnerAsExpected = lowest === null ? rec.winner === ZeroAddress : rec.winningBid === lowest;
  rec.unintendedMisses = rec.bids.filter((b) => b.mode === "normal" && (b.commit !== "ok" || b.reveal !== "ok")).length;

  if (rec.outcome === "awarded") {
    const paid = await sendWith(verifier, "verifyDelivery", [tender.id], "verifier");
    rec.settlement = paid.status === 1 ? ms(paid.tIncluded - paid.tSubmit) : null;
  }
  return rec;
}

// --------------------------------------------------------------------- plans

// A batch is a list of auctions started together. Returns the batches of the
// scenarios asked for, in the order they are run.
function buildPlan(settings, providers, only, pilot, windows) {
  const batches = [];
  const reps = (n) => (pilot ? Math.min(n, 1) : n);
  const pick = (count, offset = 0) =>
    Array.from({ length: Math.min(count, providers.length) }, (_, i) => ({ agent: providers[(offset + i) % providers.length] }));
  const wanted = (name) => !only || only.includes(name);
  const base = settings.base;
  const n = settings.bidders;

  if (wanted("sweep")) {
    for (const [w, count] of settings.sweep) {
      if (windows && !windows.includes(w)) continue;
      for (let r = 0; r < reps(count); r++) {
        batches.push([{ scenario: "sweep", label: `W=${w}`, Tc: w, Tr: w, bidders: pick(n, 2 * r) }]);
      }
    }
  }
  if (wanted("slotaware") && settings.slotAware) {
    for (const [tc, tr, lead, count] of settings.slotAware) {
      for (let r = 0; r < reps(count); r++) {
        batches.push([{ scenario: "slotaware", label: `Tc=${tc},Tr=${tr},lead=${lead}`, Tc: tc, Tr: tr, lead, bidders: pick(n, 2 * r) }]);
      }
    }
  }
  if (wanted("bidders") && settings.bidderCounts) {
    for (const [count, repetitions] of settings.bidderCounts) {
      for (let r = 0; r < reps(repetitions); r++) {
        batches.push([{ scenario: "bidders", label: `N=${count}`, Tc: base, Tr: base, bidders: pick(count, r) }]);
      }
    }
  }
  if (wanted("concurrency") && settings.concurrency) {
    const each = settings.concurrencyBidders;
    for (const [count, repetitions] of settings.concurrency) {
      for (let r = 0; r < reps(repetitions); r++) {
        batches.push(
          Array.from({ length: count }, (_, j) => ({
            scenario: "concurrency", label: `C=${count}`, Tc: base, Tr: base, bidders: pick(each, j * each),
          }))
        );
      }
    }
  }
  if (wanted("failures") && settings.failureReps) {
    const five = 5;
    const lastHas = (mode, offset) => pick(five, offset).map((b, i) => (i === five - 1 ? { ...b, mode } : b));
    for (let r = 0; r < reps(settings.failureReps); r++) {
      const common = { scenario: "failures", Tc: base, Tr: base };
      batches.push([
        { ...common, label: "one of five bidders does not reveal", bidders: lastHas("noReveal", r) },
        { ...common, label: "neither of two bidders reveals", bidders: pick(2, r + 5).map((b) => ({ ...b, mode: "noReveal" })) },
        { ...common, label: "no bids", bidders: [] },
        { ...common, label: "one of five bids arrives after the commit deadline", bidders: lastHas("lateCommit", r + 2) },
        { ...common, label: "one of five reveals arrives after the reveal deadline", bidders: lastHas("lateReveal", r + 4) },
        { ...common, label: "hirer absent: a bidder triggers winner determination", bidders: pick(five, r + 6), trigger: "backup", grace: settings.blockSeconds },
      ]);
    }
  }
  return batches.map((batch, index) => batch.map((spec) => ({ ...spec, batch: index, concurrent: batch.length })));
}

// ---------------------------------------------------------------------- setup

// the agents' keys: accounts.json -> bench (created on first use)
function benchAccounts(providerCount) {
  const stored = loadAccounts();
  const bench = (stored.bench = stored.bench || {});
  const make = (description) => {
    const wallet = Wallet.createRandom();
    return { description, address: wallet.address, privateKey: wallet.privateKey, source: "generated" };
  };
  let changed = false;
  if (!bench.hirer) (bench.hirer = make("Transportation hirer of latency.js")), (changed = true);
  if (!bench.verifier) (bench.verifier = make("Delivery verifier of latency.js")), (changed = true);
  bench.providers = bench.providers || [];
  while (bench.providers.length < providerCount) {
    bench.providers.push(make(`Transportation provider ${bench.providers.length + 1} of latency.js`));
    changed = true;
  }
  if (changed) fs.writeFileSync(ACCOUNTS_FILE, JSON.stringify(stored, null, 2) + "\n");
  return bench;
}

const loadState = () => (fs.existsSync(STATE_FILE) ? JSON.parse(fs.readFileSync(STATE_FILE, "utf8")) : {});
function saveState(state) {
  if (Object.keys(state).length) fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + "\n");
  else if (fs.existsSync(STATE_FILE)) fs.unlinkSync(STATE_FILE);
}

// --------------------------------------------------------------------- main

async function measure(name, flags) {
  const pilot = flags.includes("--pilot");
  const onlyFlag = flags.indexOf("--only");
  const only = onlyFlag >= 0 ? flags[onlyFlag + 1].split(",") : null;
  const windowsFlag = flags.indexOf("--windows");
  const windows = windowsFlag >= 0 ? flags[windowsFlag + 1].split(",").map(Number) : null;
  const settings = SETTINGS[name];
  if (!settings) throw new Error(`No latency plan for "${name}"`);
  const log = (...args) => console.log(new Date().toISOString().slice(11, 19), ...args);

  const net = getNetwork(name);
  const deployment = JSON.parse(fs.readFileSync(DEPLOYMENTS_FILE, "utf8"))[name];
  if (!deployment) throw new Error(`Nothing deployed on ${name}`);
  const keys = benchAccounts(settings.providers);

  const offset = await measureClockOffset();
  if (offset === null) log("no NTP server answered: using the local clock as it is");
  clock.offsetMs = offset || 0;
  log(`${net.label}; local clock corrected by ${Math.round(clock.offsetMs)} ms`);
  log(`Accounts ${deployment.accountsAddress}, Auctions ${deployment.auctionsAddress}`);

  const rpc = new Rpc(net.rpcUrl, net.chainId);
  const setupProvider = new JsonRpcProvider(net.rpcUrl, net.chainId, { staticNetwork: true });
  setupProvider.pollingInterval = 1000;
  const admin = new Wallet(loadAccounts().deployers[name].privateKey, setupProvider);
  const artifacts = compile();
  const iface = new Interface(artifacts.Auctions.abi);
  const accounts = new Contract(deployment.accountsAddress, artifacts.Accounts.abi, admin);
  const auctions = new Contract(deployment.auctionsAddress, artifacts.Auctions.abi, admin);

  const chain = new ChainWatcher(rpc, 200);
  await chain.start();
  const tip = parseUnits(settings.tipGwei, "gwei");
  // the same pricing for the measured transactions and for the setup
  const fees = () => {
    const base = chain.latest.baseFee;
    return {
      maxPriorityFeePerGas: tip,
      maxFeePerGas: settings.feeMultiplier ? base * settings.feeMultiplier + tip : (base * 5n) / 4n + tip,
    };
  };

  // the reveal policy in force before this run (or before an interrupted one)
  const policyNow = async () => (await Promise.all([auctions.failedRevealLimit(), auctions.failedRevealWindow(), auctions.suspensionPeriod()])).map(String);
  const restorePolicy = async () => {
    const saved = loadState()[name];
    if (!saved) return;
    log(`reveal policy restored: ${saved.previousPolicy.join(" / ")}`);
    await (await auctions.setRevealPolicy(...saved.previousPolicy, fees())).wait();
    const rest = loadState();
    delete rest[name];
    saveState(rest);
  };
  if (flags.includes("--restore-policy")) {
    await restorePolicy();
    await chain.stop();
    return;
  }

  const ctx = {
    net, settings, rpc, chain, iface, fees,
    chainId: net.chainId,
    auctionsAddress: deployment.auctionsAddress,
    topics: {
      WinnerDetermined: iface.getEvent("WinnerDetermined").topicHash,
      RevealFailed: iface.getEvent("RevealFailed").topicHash,
    },
    gasBoost: {},
  };
  ctx.gasLimit = (method, bidders) =>
    (method === "determineWinner"
      ? settings.gas.determineBase + bidders * settings.gas.determinePerBidder
      : settings.gas[method]) * (ctx.gasBoost[method] || 1);
  const hirer = new Agent("hirer", keys.hirer.privateKey, ctx);
  const verifier = new Agent("verifier", keys.verifier.privateKey, ctx);
  const providers = keys.providers.slice(0, settings.providers).map((p, i) => new Agent(`provider${i + 1}`, p.privateKey, ctx));
  Object.assign(ctx, { hirer, verifier, providers });
  const agents = [hirer, verifier, ...providers];

  // gas money, from the network's deployer
  for (const agent of agents) {
    const target = parseEther(settings.funding[agent === hirer ? "hirer" : agent === verifier ? "verifier" : "provider"]);
    const balance = await setupProvider.getBalance(agent.address);
    if (balance >= (target * 9n) / 10n) continue;
    log(`funding ${agent.name} ${agent.address} with ${formatEther(target - balance)} ${net.currency}`);
    await (await admin.sendTransaction({ to: agent.address, value: target - balance, ...fees() })).wait();
  }
  // roles, granted by the superAdmin
  const roles = [[hirer, "isInitiator", "addInitiator"], [verifier, "isHospital", "addHospital"], ...providers.map((p) => [p, "isAmbulance", "addAmbulance"])];
  for (const [agent, isRole, add] of roles) {
    if (await accounts[isRole](agent.address)) continue;
    log(`registering ${agent.name} ${agent.address}`);
    await (await accounts[add](agent.address, fees())).wait();
  }
  for (const provider of providers) {
    const until = Number(await auctions.suspendedUntil(provider.address));
    if (until > now()) throw new Error(`${provider.name} is suspended from bidding until ${new Date(until * 1000).toISOString()}`);
  }
  // failed reveals are recorded but suspend nobody while the run lasts
  // (the file is shared by runs on other networks: read it again right before
  // writing, so that their entries are kept)
  const previousPolicy = (loadState()[name] || {}).previousPolicy || (await policyNow());
  saveState({ ...loadState(), [name]: { previousPolicy } });
  const [, window, suspension] = previousPolicy;
  if ((await auctions.failedRevealLimit()) !== NEVER_SUSPEND) {
    log(`reveal policy for this run: no suspension (was ${previousPolicy.join(" / ")})`);
    await (await auctions.setRevealPolicy(NEVER_SUSPEND, window, suspension, fees())).wait();
  }

  fs.mkdirSync(RAW_DIR, { recursive: true });
  const startedAt = new Date();
  const file = path.join(RAW_DIR, `${name}-${startedAt.toISOString().replace(/[:.]/g, "-")}${pilot ? "-pilot" : ""}.jsonl`);
  const write = (object) =>
    fs.appendFileSync(file, JSON.stringify(object, (key, value) => (typeof value === "bigint" ? value.toString() : value)) + "\n");
  const finality = async () => {
    const out = {};
    for (const tag of ["safe", "finalized"]) {
      try {
        const [latest, tagged] = await Promise.all([
          rpc.call("eth_getBlockByNumber", ["latest", false], { quiet: true }),
          rpc.call("eth_getBlockByNumber", [tag, false], { quiet: true }),
        ]);
        out[tag] = Number(latest.timestamp) - Number(tagged.timestamp);
      } catch (error) {
        out[tag] = null;
      }
    }
    return out;
  };

  let failure = null;
  try {
    for (const agent of agents) await agent.init();
    const firstId = (await auctions.getAllTenders()).length;
    ctx.scanner = new TenderScanner(rpc, iface, deployment.auctionsAddress, firstId, 250);
    ctx.newTrip = () => newTrip(name, deployment.auctionsAddress, randomAddress());

    write({
      type: "run",
      network: name,
      label: net.label,
      chainId: net.chainId,
      rpcUrl: net.rpcUrl,
      pilot,
      only,
      windows,
      startedAt: startedAt.toISOString(),
      clockOffsetMs: Math.round(clock.offsetMs),
      accountsAddress: deployment.accountsAddress,
      auctionsAddress: deployment.auctionsAddress,
      hirer: hirer.address,
      verifier: verifier.address,
      providers: providers.map((p) => p.address),
      firstTenderId: firstId,
      tipGwei: settings.tipGwei,
      baseFeeGwei: formatUnits(chain.latest.baseFee, "gwei"),
      guard: settings.guard,
      pollMs: { head: 200, tenders: 250 },
      gasLimits: settings.gas,
      finalityLagSeconds: await finality(),
    });

    const plan = buildPlan(settings, providers, only, pilot, windows);
    log(`${plan.length} batches, ${plan.reduce((sum, batch) => sum + batch.length, 0)} auctions`);
    for (const batch of plan) {
      const results = await Promise.all(batch.map((spec) => runAuction(ctx, spec)));
      for (const rec of results) {
        write(rec);
        const bids = (rec.bids || []).map((b) => `${b.commit[0]}${b.reveal[0]}`).join(" ");
        log(
          `${rec.scenario.padEnd(11)} ${rec.label.slice(0, 34).padEnd(34)} tender ${String(rec.tenderId).padStart(4)}  ${String(rec.outcome).padEnd(9)}` +
            `  end-to-end ${rec.endToEnd !== undefined ? rec.endToEnd.toFixed(1).padStart(6) + " s" : "   n/a  "}  bids [${bids}]` +
            (rec.unintendedMisses ? `  MISSES ${rec.unintendedMisses}` : "") +
            (rec.winnerAsExpected === false ? "  WINNER NOT AS EXPECTED" : "")
        );
      }
      // every agent's transactions must have been mined before the next batch
      for (const agent of agents) {
        for (let attempt = 0; ; attempt++) {
          const mined = Number(await rpc.call("eth_getTransactionCount", [agent.address, "latest"]));
          if (mined >= agent.nonce) break;
          if (attempt > 120) throw new Error(`${agent.name}: nonce ${agent.nonce} locally, ${mined} on chain`);
          await sleep(500);
        }
      }
      await sleep(Math.min(settings.blockSeconds, 3) * 1000);
    }
  } catch (error) {
    failure = error;
    log(`stopped: ${messageOf(error)}`);
  }

  const blocks = chain.blocks.filter((b) => !b.first);
  const intervals = blocks.slice(1).map((b, i) => b.timestamp - blocks[i].timestamp);
  const headLag = blocks.map((b) => b.seen - b.timestamp);
  write({
    type: "end",
    network: name,
    endedAt: new Date().toISOString(),
    failure: failure ? messageOf(failure) : null,
    gasBoost: ctx.gasBoost,
    rpc: { calls: rpc.calls, errors: rpc.errors, errorSamples: rpc.errorSamples },
    blocks: {
      count: blocks.length,
      first: blocks.length ? blocks[0].number : null,
      last: blocks.length ? blocks[blocks.length - 1].number : null,
      intervalMean: intervals.length ? ms(intervals.reduce((a, b) => a + b, 0) / intervals.length) : null,
      intervalMedian: median(intervals),
      intervalP95: quantile(intervals, 0.95),
      intervalMax: intervals.length ? Math.max(...intervals) : null,
      headLagMedian: headLag.length ? ms(median(headLag)) : null,
      headLagP95: headLag.length ? ms(quantile(headLag, 0.95)) : null,
      gasLimit: blocks.length ? blocks[blocks.length - 1].gasLimit : null,
      gasUsedMean: blocks.length ? Math.round(blocks.reduce((sum, b) => sum + b.gasUsed, 0) / blocks.length) : null,
      baseFeeGweiLast: blocks.length ? formatUnits(blocks[blocks.length - 1].baseFee, "gwei") : null,
    },
    finalityLagSeconds: await finality(),
    clockOffsetMsAtEnd: await measureClockOffset(),
  });

  if (ctx.scanner) await ctx.scanner.stop();
  try {
    await restorePolicy();
  } catch (error) {
    log(`COULD NOT RESTORE THE REVEAL POLICY (${messageOf(error)}); run "node latency.js ${name} --restore-policy"`);
    failure = failure || error;
  }
  await chain.stop();
  log(`raw results: ${file}`);
  try {
    // keep the Dapp's local database paired with the tenders created above
    await syncDatabase(name);
  } catch (error) {
    log(`local database not synchronised: ${messageOf(error)}`);
  }
  if (failure) throw failure;
}

// Block intervals of the three main networks, for comparison with the
// testnets (read-only).
async function mainnetIntervals() {
  const out = { measuredAt: new Date().toISOString(), networks: {} };
  for (const [name, net] of Object.entries(MAINNETS)) {
    const provider = new JsonRpcProvider(net.rpcUrl, net.chainId, { staticNetwork: true, batchMaxCount: 1 });
    // a few requests at a time, each retried: public endpoints throttle bursts
    const ask = async (method, params) => {
      for (let attempt = 0; ; attempt++) {
        try {
          return await provider.send(method, params);
        } catch (error) {
          if (attempt >= 5) throw error;
          await sleep(1000 * (attempt + 1));
        }
      }
    };
    const head = Number(await ask("eth_blockNumber", []));
    const count = 300;
    const stamps = [];
    for (let start = 0; start <= count; start += 3) {
      const part = await Promise.all(
        Array.from({ length: Math.min(3, count + 1 - start) }, (_, i) =>
          ask("eth_getBlockByNumber", [hex(head - count + start + i), false])
        )
      );
      stamps.push(...part.map((block) => Number(block.timestamp)));
    }
    const intervals = stamps.slice(1).map((t, i) => t - stamps[i]);
    out.networks[name] = {
      label: net.label,
      rpcUrl: net.rpcUrl,
      blocks: [head - count, head],
      mean: ms(intervals.reduce((a, b) => a + b, 0) / intervals.length),
      median: median(intervals),
      p95: quantile(intervals, 0.95),
      max: Math.max(...intervals),
    };
    console.log(`${net.label}: ${JSON.stringify(out.networks[name])}`);
  }
  fs.mkdirSync(path.dirname(RAW_DIR), { recursive: true });
  fs.writeFileSync(path.join(path.dirname(RAW_DIR), "mainnet-block-intervals.json"), JSON.stringify(out, null, 2) + "\n");
}

const [target, ...flags] = process.argv.slice(2);
(target === "mainnets" ? mainnetIntervals() : measure(target, flags)).then(
  () => process.exit(0),
  (error) => {
    console.error("\nLATENCY RUN FAILED:", messageOf(error));
    process.exit(1);
  }
);
