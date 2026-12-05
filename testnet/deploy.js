// Deploys Accounts and Auctions to a testnet and records the addresses.
//
//   node deploy.js <sepolia|amoy|fuji> [--accounts <address> <deployment tx hash>]
//
// With --accounts, only Auctions is deployed, constructed with an Accounts
// contract already on the network (one that an interrupted run deployed).
//
// The deployer (accounts.json -> deployers.<network>) becomes the contract's
// superAdmin. Addresses are written to ./deployments.json and mirrored to
// ../project_code/deployments.json, which the Next.js app reads.
const fs = require("fs");
const path = require("path");
const {
  JsonRpcProvider,
  Wallet,
  ContractFactory,
  formatEther,
  formatUnits,
} = require("ethers");
const { getNetwork, feeOverrides } = require("./networks");
const { loadAccounts } = require("./accounts");
const { compile } = require("./compile");

const DEPLOYMENTS_FILE = path.join(__dirname, "deployments.json");
const APP_DEPLOYMENTS_FILE = path.join(
  __dirname,
  "..",
  "project_code",
  "deployments.json"
);

function loadDeployments() {
  return fs.existsSync(DEPLOYMENTS_FILE)
    ? JSON.parse(fs.readFileSync(DEPLOYMENTS_FILE, "utf8"))
    : {};
}

function saveDeployments(deployments) {
  const json = JSON.stringify(deployments, null, 2) + "\n";
  fs.writeFileSync(DEPLOYMENTS_FILE, json);
  fs.writeFileSync(APP_DEPLOYMENTS_FILE, json);
}

async function deployContract(label, artifact, wallet, args, fees) {
  const factory = new ContractFactory(artifact.abi, artifact.bytecode, wallet);
  const contract = await factory.deploy(...args, fees);
  const tx = contract.deploymentTransaction();
  console.log(`  ${label}: tx ${tx.hash}`);
  const receipt = await tx.wait(2);
  const address = await contract.getAddress();
  console.log(
    `  ${label}: deployed at ${address} (block ${receipt.blockNumber}, gas ${receipt.gasUsed})`
  );
  return {
    address,
    txHash: tx.hash,
    blockNumber: receipt.blockNumber,
    gasUsed: receipt.gasUsed.toString(),
    feePaid: formatEther(receipt.gasUsed * receipt.gasPrice),
  };
}

// The record of an Accounts contract deployed earlier, by the transaction
// that created it. Refuses anything but this source's Accounts.
async function deployedAccounts(address, txHash, artifact, provider) {
  if (!address || !txHash) throw new Error("Usage: --accounts <address> <hash of the transaction that deployed it>");
  const receipt = await provider.getTransactionReceipt(txHash);
  if (!receipt || !receipt.contractAddress || receipt.contractAddress.toLowerCase() !== address.toLowerCase()) {
    throw new Error(`${txHash} did not deploy ${address}`);
  }
  // all but the trailing metadata hash, which follows the checkout's line endings
  const body = (code) => code.slice(0, -106);
  if (body(await provider.getCode(address)) !== body(artifact.deployedBytecode)) {
    throw new Error(`The code at ${address} is not this source's Accounts contract`);
  }
  console.log(`  Accounts: already deployed at ${receipt.contractAddress} (block ${receipt.blockNumber}, gas ${receipt.gasUsed})`);
  return {
    address: receipt.contractAddress,
    txHash,
    blockNumber: receipt.blockNumber,
    gasUsed: receipt.gasUsed.toString(),
    feePaid: formatEther(receipt.gasUsed * receipt.gasPrice),
  };
}

async function main() {
  const net = getNetwork(process.argv[2]);
  const deployer = loadAccounts().deployers[net.name];
  if (!deployer) throw new Error(`No deployer for ${net.name}; run "node accounts.js"`);

  const provider = new JsonRpcProvider(net.rpcUrl, net.chainId, {
    staticNetwork: true,
  });
  const wallet = new Wallet(deployer.privateKey, provider);
  const balance = await provider.getBalance(wallet.address);
  const fees = await provider.getFeeData();
  console.log(`Deploying to ${net.label} (chainId ${net.chainId})`);
  console.log(`  deployer ${wallet.address}, balance ${formatEther(balance)} ${net.currency}`);
  console.log(`  gas price ~${formatUnits(fees.maxFeePerGas ?? fees.gasPrice, "gwei")} gwei`);
  if (balance === 0n) throw new Error("Deployer has no funds on this network");

  const artifacts = compile();
  const existing = process.argv.indexOf("--accounts");
  const accounts =
    existing > 0
      ? await deployedAccounts(process.argv[existing + 1], process.argv[existing + 2], artifacts.Accounts, provider)
      : await deployContract("Accounts", artifacts.Accounts, wallet, [], await feeOverrides(net, provider));
  const auctions = await deployContract("Auctions", artifacts.Auctions, wallet, [
    accounts.address,
  ], await feeOverrides(net, provider));

  // keep the addresses of earlier deployments on this network for the record
  const deployments = loadDeployments();
  const replaced = deployments[net.name];
  const previous = replaced
    ? [
        ...(replaced.previous || []),
        {
          deployedAt: replaced.deployedAt,
          accountsAddress: replaced.accountsAddress,
          auctionsAddress: replaced.auctionsAddress,
        },
      ]
    : [];
  deployments[net.name] = {
    network: net.label,
    chainId: net.chainId,
    currency: net.currency,
    rpcUrl: net.rpcUrl,
    explorer: net.explorer,
    deployer: wallet.address,
    deployedAt: new Date().toISOString(),
    accountsAddress: accounts.address,
    auctionsAddress: auctions.address,
    transactions: { accounts, auctions },
    previous,
  };
  saveDeployments(deployments);

  console.log(`\nSaved to ${DEPLOYMENTS_FILE}`);
  console.log(`  ${net.explorer}/address/${accounts.address}`);
  console.log(`  ${net.explorer}/address/${auctions.address}`);
}

main().catch((error) => {
  console.error(error.shortMessage || error);
  process.exit(1);
});
