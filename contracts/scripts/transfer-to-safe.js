import hardhat from "hardhat";
const { ethers, network } = hardhat;

/**
 * transfer-to-safe.js (C-05 / D-2)
 *
 * Initiates Ownable2Step `transferOwnership(SAFE_OWNER_ADDRESS)` on deployed
 * ChainBudget contracts and prints verification status.
 * Defaults to DRY RUN — pass `--execute` (or EXECUTE=true) to broadcast.
 *
 * After running, the Multisig Safe must call `acceptOwnership()` on each contract
 * to complete the two-step handover.
 */

const OWNABLE2STEP_ABI = [
  "function owner() view returns (address)",
  "function pendingOwner() view returns (address)",
  "function transferOwnership(address newOwner) external",
];

async function main() {
  const execute = process.argv.includes("--execute") || process.env.EXECUTE === "true";
  const safeRaw = (process.env.SAFE_OWNER_ADDRESS || "").trim();
  if (!safeRaw || !ethers.isAddress(safeRaw) || safeRaw === ethers.ZeroAddress) {
    throw new Error("Missing or invalid SAFE_OWNER_ADDRESS environment variable.");
  }
  const safeAddress = ethers.getAddress(safeRaw);

  const [signer] = await ethers.getSigners();
  console.log(`Network: ${network.name} | Mode: ${execute ? "EXECUTE" : "DRY RUN"}`);
  console.log(`Signer:  ${signer.address}`);
  console.log(`Target Safe Owner: ${safeAddress}\n`);

  const targets = [
    { name: "ChainBudget", address: process.env.CONTRACT_ADDRESS },
    { name: "ChainBudgetDAO", address: process.env.DAO_CONTRACT_ADDRESS },
    { name: "MembershipSBT", address: process.env.SBT_CONTRACT_ADDRESS },
    { name: "OrgRegistry", address: process.env.ORG_REGISTRY_CONTRACT_ADDRESS },
    { name: "ChainBudgetTreasury", address: process.env.TREASURY_CONTRACT_ADDRESS },
  ].filter((t) => t.address && ethers.isAddress(t.address.trim()));

  if (targets.length === 0) {
    throw new Error(
      "No contract addresses provided (set CONTRACT_ADDRESS, DAO_CONTRACT_ADDRESS, SBT_CONTRACT_ADDRESS, ORG_REGISTRY_CONTRACT_ADDRESS, or TREASURY_CONTRACT_ADDRESS)."
    );
  }

  for (const target of targets) {
    const addr = ethers.getAddress(target.address.trim());
    const contract = new ethers.Contract(addr, OWNABLE2STEP_ABI, signer);
    const currentOwner = await contract.owner();
    const pendingOwner = await contract.pendingOwner();

    if (currentOwner.toLowerCase() === safeAddress.toLowerCase()) {
      console.log(`[OK] ${target.name} (${addr}) is ALREADY owned by Safe ${safeAddress}.`);
      continue;
    }

    if (currentOwner.toLowerCase() !== signer.address.toLowerCase()) {
      console.warn(
        `[SKIP] ${target.name} (${addr}) is owned by ${currentOwner}, not signer ${signer.address}.`
      );
      continue;
    }

    if (!execute) {
      console.log(
        `[DRY RUN] Would call transferOwnership(${safeAddress}) on ${target.name} (${addr}) [currentOwner=${currentOwner}, pendingOwner=${pendingOwner}].`
      );
      continue;
    }

    const tx = await contract.transferOwnership(safeAddress);
    console.log(`[SENT] ${target.name} (${addr}) transferOwnership tx: ${tx.hash}`);
    await tx.wait();
    const newPending = await contract.pendingOwner();
    console.log(
      `[PENDING] ${target.name} (${addr}) pendingOwner is now ${newPending}. Safe must call acceptOwnership() to finalize.`
    );
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Handover failed:", err.message || err);
    process.exit(1);
  });
