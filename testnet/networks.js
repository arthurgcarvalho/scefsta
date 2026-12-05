// Public testnets that mirror the three networks evaluated in the paper
// (Ethereum, Polygon, Avalanche). RPC URLs are public endpoints and can be
// overridden with <NAME>_RPC_URL environment variables, e.g. SEPOLIA_RPC_URL.
const networks = {
  sepolia: {
    label: "Ethereum Sepolia",
    chainId: 11155111,
    currency: "ETH",
    rpcUrl: "https://ethereum-sepolia-rpc.publicnode.com",
    explorer: "https://sepolia.etherscan.io",
    // native tokens each role account gets from fund-roles.js
    roleFunding: { default: "0.05" },
  },
  amoy: {
    label: "Polygon Amoy",
    chainId: 80002,
    currency: "POL",
    rpcUrl: "https://polygon-amoy-bor-rpc.publicnode.com",
    explorer: "https://amoy.polygonscan.com",
    // gas is 56 gwei here at the least (base fee 30, tip 26): a full e2e run
    // costs the hirer ~0.13 POL, a provider up to ~0.06 and the facility ~0.02
    roleFunding: { default: "0.07", initiator: "0.16", facility: "0.035" },
    // Here fees are real faucet money. Most of the time the base fee sits at
    // its 30 gwei floor and blocks are nearly empty, so the network's minimum
    // tip is enough (the node suggests several times that). Now and then
    // someone fills the blocks for a few minutes and the base fee multiplies
    // within seconds: the scripts then wait instead of paying. (On 3 December
    // 2026, before these settings, a deployment sent at the node's suggested
    // fee during such a burst cost three times the usual.)
    fees: { tipGwei: "26", baseFeeMultiplier: 1.25, maxBaseFeeGwei: "36" },
  },
  fuji: {
    label: "Avalanche Fuji (C-Chain)",
    chainId: 43113,
    currency: "AVAX",
    rpcUrl: "https://api.avax-test.network/ext/bc/C/rpc",
    explorer: "https://testnet.snowtrace.io",
    roleFunding: { default: "0.0005" },
  },
};

for (const [name, net] of Object.entries(networks)) {
  const override = process.env[`${name.toUpperCase()}_RPC_URL`];
  if (override) net.rpcUrl = override;
}

function getNetwork(name) {
  const net = networks[name];
  if (!net) {
    throw new Error(
      `Unknown network "${name}". Use one of: ${Object.keys(networks).join(", ")}`
    );
  }
  return { name, ...net };
}

// Fee fields for a transaction on this network: the network's own setting
// (see "fees" above) or, without one, nothing, which leaves it to the node's
// suggestion. With a limit on the base fee, waits while the network is above
// it, and never offers more than the limit: a transaction caught by a rise
// stays in the queue until the base fee is back down.
async function feeOverrides(net, provider) {
  if (!net.fees) return {};
  const { parseUnits, formatUnits } = require("ethers");
  const tip = parseUnits(net.fees.tipGwei, "gwei");
  const limit = net.fees.maxBaseFeeGwei ? parseUnits(net.fees.maxBaseFeeGwei, "gwei") : null;
  let base;
  for (let waited = 0; ; waited += 5) {
    base = (await provider.getBlock("latest")).baseFeePerGas ?? 0n;
    if (limit === null || base <= limit) break;
    if (waited % 60 === 0) {
      console.log(`  … base fee on ${net.label} is ${Number(formatUnits(base, "gwei")).toFixed(0)} gwei; waiting for it to return below ${net.fees.maxBaseFeeGwei}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
  let offered = (base * BigInt(Math.round(net.fees.baseFeeMultiplier * 100))) / 100n;
  if (limit !== null && offered > limit) offered = limit;
  return { maxPriorityFeePerGas: tip, maxFeePerGas: offered + tip };
}

module.exports = { networks, getNetwork, feeOverrides };
