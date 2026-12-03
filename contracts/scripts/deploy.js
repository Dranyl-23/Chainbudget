import hardhat from "hardhat";
const { ethers, network } = hardhat;

function isLocalNetwork() {
  return network.name === "hardhat" || network.name === "localhost";
}

function resolveAddressEnv(varNames, fallback, label, requiredOnLive = false) {
  for (const name of varNames) {
    const raw = (process.env[name] || "").trim();
    if (raw && !raw.startsWith("your_")) {
      if (!ethers.isAddress(raw) || raw === ethers.ZeroAddress) {
        throw new Error(`Invalid ${name} address in environment: ${raw}`);
      }
      return ethers.getAddress(raw);
    }
  }
  if (requiredOnLive && !isLocalNetwork()) {
    throw new Error(
      `Missing ${varNames.join(" / ")} for live network '${network.name}'. Refusing to deploy ${label} to single deployer key.`
    );
  }
  return ethers.getAddress(fallback);
}

function resolveInitialApprovers(signers, deployerAddress) {
  const fromList = (process.env.INITIAL_APPROVERS || "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith("your_"));

  const secondaryRaw = (process.env.SECONDARY_APPROVER_ADDRESS || "").trim();
  const hasSecondary = Boolean(secondaryRaw && !secondaryRaw.startsWith("your_"));

  let approvers;
  if (fromList.length > 0) {
    approvers = fromList;
  } else if (hasSecondary) {
    approvers = [deployerAddress, secondaryRaw];
  } else if (isLocalNetwork()) {
    approvers = signers.length >= 2 ? [signers[0].address, signers[1].address] : [deployerAddress];
  } else {
    throw new Error(
      "Missing SECONDARY_APPROVER_ADDRESS or INITIAL_APPROVERS in contracts/.env for live network deployment."
    );
  }

  const deduped = [];
  for (const addr of approvers) {
    if (!ethers.isAddress(addr) || addr === ethers.ZeroAddress) {
      throw new Error(`Invalid approver address in environment: ${addr}`);
    }
    const checksum = ethers.getAddress(addr);
    if (!deduped.includes(checksum)) {
      deduped.push(checksum);
    }
  }
  return deduped;
}

async function main() {
  const signers = await ethers.getSigners();
  if (!signers.length) {
    throw new Error(
      "No deployer signer available for network '" +
        network.name +
        "'. Set a valid 64-hex PRIVATE_KEY in contracts/.env before deploying."
    );
  }

  const deployer = signers[0];
  console.log(`Deploying ChainBudget contracts on '${network.name}' with deployer:`, deployer.address);

  const balance = await ethers.provider.getBalance(deployer.address);
  console.log("Account balance:", ethers.formatEther(balance), "POL");
  if (!isLocalNetwork() && balance === 0n) {
    throw new Error(
      `Deployer ${deployer.address} has 0 POL on '${network.name}'. Fund it before deploying.`
    );
  }

  // D-2 / C-05: Require explicit Multisig Safe owner on live networks; separate narrow relayer address
  const safeOwner = resolveAddressEnv(
    ["SAFE_OWNER_ADDRESS", "INITIAL_OWNER_ADDRESS"],
    deployer.address,
    "Multisig Safe owner",
    true
  );
  const relayerAddress = resolveAddressEnv(
    ["RELAYER_ADDRESS", "BACKEND_RELAYER_ADDRESS"],
    deployer.address,
    "Backend relayer",
    false
  );

  const initialApprovers = resolveInitialApprovers(signers, deployer.address);
  const requiredApprovals = Number(
    process.env.REQUIRED_APPROVALS || (initialApprovers.length >= 2 ? 2 : 1)
  );
  if (
    !Number.isInteger(requiredApprovals) ||
    requiredApprovals < 1 ||
    requiredApprovals > initialApprovers.length
  ) {
    throw new Error(
      `Invalid REQUIRED_APPROVALS=${requiredApprovals} for ${initialApprovers.length} initial approver(s).`
    );
  }
  const initialQuorum = Number(process.env.DAO_INITIAL_QUORUM || requiredApprovals);
  if (!Number.isInteger(initialQuorum) || initialQuorum < 1) {
    throw new Error(`Invalid DAO_INITIAL_QUORUM=${initialQuorum}`);
  }
  const maxExecutionValuePol = (process.env.DAO_MAX_EXECUTION_VALUE_POL || "10").trim();
  const maxExecutionValueWei = ethers.parseEther(maxExecutionValuePol);

  console.log("Safe Owner (owner()):       ", safeOwner);
  console.log("Backend Relayer (relayer()):", relayerAddress);
  console.log("Initial approvers:          ", initialApprovers);
  console.log("Required approvals:         ", requiredApprovals);
  console.log("DAO initial quorum:         ", initialQuorum);
  console.log("DAO max execution cap:      ", maxExecutionValuePol, "POL");

  // 1. Deploy ChainBudget Vault
  const ChainBudget = await ethers.getContractFactory("ChainBudget");
  const chainBudget = await ChainBudget.deploy(
    initialApprovers,
    requiredApprovals,
    safeOwner,
    relayerAddress
  );
  await chainBudget.waitForDeployment();
  const address = await chainBudget.getAddress();

  // 2. Deploy ChainBudgetDAO
  const ChainBudgetDAO = await ethers.getContractFactory("ChainBudgetDAO");
  const chainBudgetDAO = await ChainBudgetDAO.deploy(
    initialQuorum,
    safeOwner,
    maxExecutionValueWei
  );
  await chainBudgetDAO.waitForDeployment();
  const daoAddress = await chainBudgetDAO.getAddress();

  // 3. Deploy MembershipSBT
  const MembershipSBT = await ethers.getContractFactory("MembershipSBT");
  const membershipSBT = await MembershipSBT.deploy(safeOwner, relayerAddress);
  await membershipSBT.waitForDeployment();
  const sbtAddress = await membershipSBT.getAddress();

  // 4. Deploy ChainBudgetTreasury
  const ChainBudgetTreasury = await ethers.getContractFactory("ChainBudgetTreasury");
  const chainBudgetTreasury = await ChainBudgetTreasury.deploy(
    initialApprovers,
    requiredApprovals,
    safeOwner
  );
  await chainBudgetTreasury.waitForDeployment();
  const treasuryAddress = await chainBudgetTreasury.getAddress();

  // 5. Deploy OrgRegistry
  const OrgRegistry = await ethers.getContractFactory("OrgRegistry");
  const orgRegistry = await OrgRegistry.deploy(safeOwner, relayerAddress);
  await orgRegistry.waitForDeployment();
  const orgRegistryAddress = await orgRegistry.getAddress();

  console.log("=============================================");
  console.log("All 5 Contracts Deployed Successfully:");
  console.log("ChainBudget (Vault):        ", address, "| owner:", await chainBudget.owner(), "| relayer:", await chainBudget.relayer());
  console.log("ChainBudgetDAO:             ", daoAddress, "| owner:", await chainBudgetDAO.owner());
  console.log("MembershipSBT:              ", sbtAddress, "| owner:", await membershipSBT.owner(), "| relayer:", await membershipSBT.relayer());
  console.log("ChainBudgetTreasury:        ", treasuryAddress, "| owner:", await chainBudgetTreasury.owner());
  console.log("OrgRegistry:                ", orgRegistryAddress, "| owner:", await orgRegistry.owner(), "| relayer:", await orgRegistry.relayer());
  console.log("=============================================");
  console.log("\n# backend/.env & Fly.io secrets:");
  console.log(`CONTRACT_ADDRESS=${address}`);
  console.log(`DAO_CONTRACT_ADDRESS=${daoAddress}`);
  console.log(`SBT_CONTRACT_ADDRESS=${sbtAddress}`);
  console.log(`ORG_REGISTRY_CONTRACT_ADDRESS=${orgRegistryAddress}`);
  console.log("\n# frontend/.env.local & Vercel env vars:");
  console.log(`NEXT_PUBLIC_CONTRACT_ADDRESS=${address}`);
  console.log(`NEXT_PUBLIC_DAO_CONTRACT_ADDRESS=${daoAddress}`);
  console.log(`NEXT_PUBLIC_SBT_CONTRACT_ADDRESS=${sbtAddress}`);
  console.log("\n# mobile/.env:");
  console.log(`EXPO_PUBLIC_CONTRACT_ADDRESS=${address}`);
  console.log(`EXPO_PUBLIC_DAO_CONTRACT_ADDRESS=${daoAddress}`);
  console.log(`EXPO_PUBLIC_SBT_CONTRACT_ADDRESS=${sbtAddress}`);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
