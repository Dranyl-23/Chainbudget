"use strict";

/**
 * rotateBackendKey.js
 *
 * Hands contract ownership from the current backend key (BACKEND_WALLET_PRIVATE_KEY in .env)
 * to a new key, for SYSTEM_REVIEW.md Phase 0 step 3 (C-05).
 *
 * Usage (from backend/):
 *   The current owner key defaults to BACKEND_WALLET_PRIVATE_KEY. After a handover that key no longer
 *   owns the contracts, so set CURRENT_OWNER_PRIVATE_KEY to the key that does (terminal only).
 *   Dry run (default, sends nothing):
 *     $env:NEW_OWNER_ADDRESS = "0x..."            (PowerShell, public address only)
 *     node scripts/rotateBackendKey.js
 *   Execute:
 *     $env:NEW_OWNER_PRIVATE_KEY = "<new key>"   (PowerShell, this terminal only)
 *     node scripts/rotateBackendKey.js --execute
 *     Remove-Item Env:NEW_OWNER_PRIVATE_KEY
 *
 * NEW_OWNER_PRIVATE_KEY is read from the environment only. It is never written to a file or printed.
 */

require("dotenv").config({ path: require("path").join(__dirname, "../.env") });
const { ethers } = require("ethers");

const OWNABLE_ABI = [
  "function owner() view returns (address)",
  "function pendingOwner() view returns (address)",
  "function transferOwnership(address newOwner)",
  "function acceptOwnership()",
];

const TARGETS = [
  { name: "ChainBudget vault (main)", envKey: "CONTRACT_ADDRESS" },
  { name: "OrgRegistry", envKey: "ORG_REGISTRY_CONTRACT_ADDRESS" },
  { name: "MembershipSBT", envKey: "SBT_CONTRACT_ADDRESS" },
  { name: "Per-org vault (Laag Funds)", address: "0xf1f8F195963586E01Abb7516ACBe9572D7514C41" },
];

const ZERO = ethers.ZeroAddress;
const MIN_NEW_BALANCE = ethers.parseEther("0.2");

function resolveAddress(target) {
  const address = target.address || process.env[target.envKey];
  if (!address || !ethers.isAddress(address)) {
    throw new Error(`${target.name}: address is missing or invalid`);
  }
  return ethers.getAddress(address);
}

async function main() {
  const execute = process.argv.includes("--execute");
  const rpc = process.env.AMOY_RPC_URL;
  const oldKey = process.env.CURRENT_OWNER_PRIVATE_KEY || process.env.BACKEND_WALLET_PRIVATE_KEY;
  const newAddressEnv = process.env.NEW_OWNER_ADDRESS;
  const newKey = process.env.NEW_OWNER_PRIVATE_KEY;

  if (!rpc) throw new Error("AMOY_RPC_URL is not set in backend/.env");
  if (!oldKey) throw new Error("BACKEND_WALLET_PRIVATE_KEY is not set in backend/.env");
  if (!newAddressEnv || !ethers.isAddress(newAddressEnv)) {
    throw new Error("NEW_OWNER_ADDRESS must be set to the new wallet's public address (0x...).");
  }
  if (execute && !newKey) {
    throw new Error("NEW_OWNER_PRIVATE_KEY must be set for --execute. Set it in this terminal only.");
  }

  const provider = new ethers.JsonRpcProvider(rpc, 80002, { staticNetwork: true });
  const oldWallet = new ethers.Wallet(oldKey, provider);
  const newAddr = ethers.getAddress(newAddressEnv);
  const oldAddr = oldWallet.address;

  if (oldAddr.toLowerCase() === newAddr.toLowerCase()) {
    throw new Error("New owner address is the same as the current backend key. Aborting.");
  }

  let newWallet = null;
  if (execute) {
    newWallet = new ethers.Wallet(newKey, provider);
    if (newWallet.address.toLowerCase() !== newAddr.toLowerCase()) {
      throw new Error("NEW_OWNER_PRIVATE_KEY does not match NEW_OWNER_ADDRESS. Aborting.");
    }
  }

  console.log(`Mode:            ${execute ? "EXECUTE (sends transactions)" : "DRY RUN (sends nothing)"}`);
  console.log(`Current owner:   ${oldAddr}`);
  console.log(`New owner:       ${newAddr}`);

  const newBalance = await provider.getBalance(newAddr);
  console.log(`New owner POL:   ${ethers.formatEther(newBalance)}`);
  if (execute && newBalance < MIN_NEW_BALANCE) {
    throw new Error("New owner needs at least 0.2 POL before executing. Aborting.");
  }

  const plan = [];
  for (const target of TARGETS) {
    const address = resolveAddress(target);
    const contract = new ethers.Contract(address, OWNABLE_ABI, provider);
    const owner = ethers.getAddress(await contract.owner());
    const pending = await contract.pendingOwner().then(ethers.getAddress).catch(() => null);
    const twoStep = pending !== null;

    let action;
    if (owner.toLowerCase() === newAddr.toLowerCase()) {
      action = "already owned by new key (skip)";
    } else if (owner.toLowerCase() !== oldAddr.toLowerCase()) {
      throw new Error(`${target.name} (${address}) is owned by ${owner}, which is neither key. Aborting.`);
    } else if (!twoStep) {
      action = "transfer (one-step, no accept needed)";
    } else if (pending === ZERO) {
      action = "transfer, then accept";
    } else if (pending.toLowerCase() === newAddr.toLowerCase()) {
      action = "accept (transfer already pending)";
    } else {
      throw new Error(`${target.name} has a different pending owner (${pending}). Aborting.`);
    }

    plan.push({ target, address, owner, pending, twoStep, action });
    console.log(`\n${target.name}`);
    console.log(`  address:  ${address}`);
    console.log(`  owner:    ${owner}`);
    console.log(`  pending:  ${pending === null ? "n/a (one-step)" : pending}`);
    console.log(`  action:   ${action}`);
  }

  if (!execute) {
    console.log("\nDry run complete. Nothing was sent. Re-run with --execute to apply.");
    return;
  }

  console.log("\nSending transactions...");
  for (const step of plan) {
    if (step.action.startsWith("already")) continue;
    const contract = new ethers.Contract(step.address, OWNABLE_ABI, provider);
    if (step.action.startsWith("transfer")) {
      const tx = await contract.connect(oldWallet).transferOwnership(newAddr);
      console.log(`  ${step.target.name}: transferOwnership tx ${tx.hash}`);
      await tx.wait();
    }
    if (step.twoStep) {
      const pending = await contract.pendingOwner().then(ethers.getAddress);
      if (pending.toLowerCase() !== newAddr.toLowerCase()) {
        throw new Error(`${step.target.name}: pending owner is ${pending}, not the new key. Stopping.`);
      }
      const tx = await contract.connect(newWallet).acceptOwnership();
      console.log(`  ${step.target.name}: acceptOwnership tx ${tx.hash}`);
      await tx.wait();
    }
  }

  console.log("\nVerifying owners...");
  let allOk = true;
  for (const step of plan) {
    const contract = new ethers.Contract(step.address, OWNABLE_ABI, provider);
    const owner = ethers.getAddress(await contract.owner());
    const ok = owner.toLowerCase() === newAddr.toLowerCase();
    allOk = allOk && ok;
    console.log(`  ${step.target.name}: owner ${owner} ${ok ? "OK" : "MISMATCH"}`);
  }
  if (!allOk) throw new Error("One or more owners did not change. Do not switch the backend key yet.");
  console.log("\nAll owners now point to the new key. Next: set BACKEND_WALLET_PRIVATE_KEY in Fly to the new key.");
}

main().catch((err) => {
  console.error(`\nFAILED: ${err.shortMessage || err.message}`);
  process.exit(1);
});
