"use strict";

/**
 * deploy-vault.cjs
 *
 * Phase 6 (L-38 / L-39 / D-2):
 * - Uses dynamic EIP-1559 fee estimation via provider.getFeeData() (no hard-coded 35 gwei / type: 0).
 * - Fails loudly on malformed private keys or missing Multisig Safe owner address.
 * - Configures separate Multisig Safe `owner` and operational `relayer`.
 */

const path = require("path");
const { ethers } = require(path.resolve(__dirname, "../../backend/node_modules/ethers"));
const artifact = require(path.resolve(__dirname, "../../backend/src/lib/ChainBudget.json"));
require(path.resolve(__dirname, "../../backend/node_modules/dotenv")).config({
  path: path.resolve(__dirname, "../../backend/.env"),
});

async function resolveFeeOverrides(provider) {
  const feeData = await provider.getFeeData();
  if (feeData.maxFeePerGas && feeData.maxPriorityFeePerGas) {
    return {
      maxFeePerGas: feeData.maxFeePerGas,
      maxPriorityFeePerGas: feeData.maxPriorityFeePerGas,
    };
  }
  if (feeData.gasPrice) {
    return { gasPrice: feeData.gasPrice };
  }
  return {};
}

async function deployVault() {
  console.log("--------------------------------------------------");
  console.log("Deploying ChainBudget.sol with dynamic EIP-1559 fees...");
  console.log("--------------------------------------------------");

  const chainId = Number(process.env.CHAIN_ID || 80002);
  const rpcUrl =
    process.env.RPC_URL ||
    process.env.AMOY_RPC_URL ||
    "https://polygon-amoy-bor-rpc.publicnode.com";
  const privateKey =
    process.env.DEPLOYER_PRIVATE_KEY ||
    process.env.PRIVATE_KEY ||
    process.env.BACKEND_WALLET_PRIVATE_KEY;

  if (!privateKey || privateKey.includes("your_")) {
    throw new Error("Missing DEPLOYER_PRIVATE_KEY / PRIVATE_KEY in environment.");
  }

  const normalizedKey = privateKey.trim().startsWith("0x")
    ? privateKey.trim()
    : `0x${privateKey.trim()}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(normalizedKey)) {
    throw new Error("Malformed deployer private key: expected 64 hex characters.");
  }

  const provider = new ethers.JsonRpcProvider(rpcUrl, chainId, { staticNetwork: true });
  const deployer = new ethers.Wallet(normalizedKey, provider);

  const safeOwnerRaw = (process.env.SAFE_OWNER_ADDRESS || "").trim();
  if (!safeOwnerRaw || !ethers.isAddress(safeOwnerRaw) || safeOwnerRaw === ethers.ZeroAddress) {
    throw new Error(
      "Missing or invalid SAFE_OWNER_ADDRESS. Set your Multisig Safe address before deploying."
    );
  }
  const safeOwner = ethers.getAddress(safeOwnerRaw);

  const relayerRaw = (process.env.RELAYER_ADDRESS || deployer.address).trim();
  if (!ethers.isAddress(relayerRaw) || relayerRaw === ethers.ZeroAddress) {
    throw new Error(`Invalid RELAYER_ADDRESS: ${relayerRaw}`);
  }
  const relayerAddress = ethers.getAddress(relayerRaw);

  const approversRaw = (process.env.INITIAL_APPROVERS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const secondaryApprover = (process.env.SECONDARY_APPROVER_ADDRESS || "").trim();
  const initialApprovers =
    approversRaw.length > 0
      ? approversRaw.map((a) => ethers.getAddress(a))
      : secondaryApprover
      ? [deployer.address, ethers.getAddress(secondaryApprover)]
      : [deployer.address];

  const requiredApprovals = Number(
    process.env.REQUIRED_APPROVALS || (initialApprovers.length >= 2 ? 2 : 1)
  );
  if (
    !Number.isInteger(requiredApprovals) ||
    requiredApprovals < 1 ||
    requiredApprovals > initialApprovers.length
  ) {
    throw new Error(
      `Invalid REQUIRED_APPROVALS=${requiredApprovals} for ${initialApprovers.length} approver(s).`
    );
  }

  console.log("Deployer:          ", deployer.address);
  console.log("Safe Owner:        ", safeOwner);
  console.log("Backend Relayer:   ", relayerAddress);
  console.log("Initial Approvers: ", initialApprovers);
  console.log("Required Approvals:", requiredApprovals);

  const balance = await provider.getBalance(deployer.address);
  console.log("Deployer Balance:  ", ethers.formatEther(balance), "POL");
  if (balance === 0n) {
    throw new Error(`Deployer ${deployer.address} has 0 balance on chain ${chainId}.`);
  }

  const feeOverrides = await resolveFeeOverrides(provider);
  console.log("Estimated Fees:    ", feeOverrides);

  const factory = new ethers.ContractFactory(artifact.abi, artifact.bytecode, deployer);
  const contract = await factory.deploy(
    initialApprovers,
    requiredApprovals,
    safeOwner,
    relayerAddress,
    feeOverrides
  );

  console.log("Deployment Tx Hash:", contract.deploymentTransaction().hash);
  await contract.waitForDeployment();
  const newAddress = await contract.getAddress();

  console.log("==================================================");
  console.log("ChainBudget Vault DEPLOYED SUCCESSFULLY!");
  console.log("Contract Address:  ", newAddress);
  console.log("Verified Owner:    ", await contract.owner());
  console.log("Verified Relayer:  ", await contract.relayer());
  console.log("==================================================");

  return newAddress;
}

if (require.main === module) {
  deployVault()
    .then((addr) => {
      console.log("SUCCESS:", addr);
      process.exit(0);
    })
    .catch((err) => {
      console.error("DEPLOYMENT FAILED:", err.message || err);
      process.exit(1);
    });
}

module.exports = { resolveFeeOverrides, deployVault };
