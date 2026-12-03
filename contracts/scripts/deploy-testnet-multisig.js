import hardhat from "hardhat";
const { ethers, network } = hardhat;

/**
 * deploy-testnet-multisig.js
 *
 * Deploys an M-of-N AdminMultisig contract first, then deploys all 5 hardened Phase 6
 * contracts with `owner() = AdminMultisig` and `relayer() = RELAYER_ADDRESS`, and
 * verifies on-chain `owner()` and `relayer()` via read calls.
 *
 * Intended for Polygon Amoy testnet (chainId 80002) or local Hardhat.
 * For Polygon Mainnet (137), use `scripts/deploy.js` with your Safe{Wallet} SAFE_OWNER_ADDRESS.
 */
async function main() {
  if (network.name === "polygon") {
    throw new Error(
      "Refusing to run testnet AdminMultisig deployment on Polygon Mainnet. Use Safe{Wallet} + scripts/deploy.js --network polygon."
    );
  }

  const signers = await ethers.getSigners();
  if (!signers.length) {
    throw new Error("No deployer signer available. Check PRIVATE_KEY in contracts/.env.");
  }
  const deployer = signers[0];
  const balance = await ethers.provider.getBalance(deployer.address);
  console.log(`Network: ${network.name} | Deployer: ${deployer.address}`);
  console.log(`Balance: ${ethers.formatEther(balance)} POL`);
  if (network.name !== "hardhat" && network.name !== "localhost" && balance === 0n) {
    throw new Error(`Deployer ${deployer.address} has 0 POL on ${network.name}.`);
  }

  const relayerAddr = ethers.getAddress(
    (process.env.RELAYER_ADDRESS || deployer.address).trim()
  );

  const secondaryRaw = (process.env.SECONDARY_APPROVER_ADDRESS || "").trim();
  const approversList = (process.env.INITIAL_APPROVERS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  let multisigSigners;
  if (approversList.length >= 2) {
    multisigSigners = approversList.map((a) => ethers.getAddress(a));
  } else if (secondaryRaw && ethers.isAddress(secondaryRaw)) {
    multisigSigners = [ethers.getAddress(relayerAddr), ethers.getAddress(secondaryRaw)];
  } else if (signers.length >= 2) {
    multisigSigners = [signers[0].address, signers[1].address];
  } else {
    throw new Error("Provide at least 2 signer addresses via INITIAL_APPROVERS or SECONDARY_APPROVER_ADDRESS.");
  }
  multisigSigners = [...new Set(multisigSigners)];

  const threshold = Number(process.env.REQUIRED_APPROVALS || Math.min(2, multisigSigners.length));
  const initialQuorum = Number(process.env.DAO_INITIAL_QUORUM || threshold);
  const maxExecWei = ethers.parseEther((process.env.DAO_MAX_EXECUTION_VALUE_POL || "10").trim());

  // Dynamic EIP-1559 fee estimation respecting Polygon Amoy's 25 gwei minimum tip
  // while avoiding inflated public-RPC maxPriorityFeePerGas spikes.
  async function getAmoyFeeOverrides() {
    if (network.name === "hardhat" || network.name === "localhost") return {};
    const [block, feeData] = await Promise.all([
      ethers.provider.getBlock("latest"),
      ethers.provider.getFeeData(),
    ]);
    const minTip = ethers.parseUnits("26", "gwei");
    const maxTip = ethers.parseUnits("35", "gwei");
    const rawTip = feeData.maxPriorityFeePerGas || minTip;
    const priorityFee = rawTip < minTip ? minTip : rawTip > maxTip ? maxTip : rawTip;
    const baseFee = block?.baseFeePerGas || ethers.parseUnits("1", "gwei");
    const maxFeePerGas = baseFee * 2n + priorityFee;
    return { maxPriorityFeePerGas: priorityFee, maxFeePerGas };
  }

  console.log("Multisig Signers:  ", multisigSigners);
  console.log("Multisig Threshold:", threshold);
  console.log("Backend Relayer:   ", relayerAddr);

  const feeOverrides = await getAmoyFeeOverrides();
  if (feeOverrides.maxFeePerGas) {
    console.log(
      `EIP-1559 Fees:      maxPriority=${ethers.formatUnits(feeOverrides.maxPriorityFeePerGas, "gwei")} gwei, maxFee=${ethers.formatUnits(feeOverrides.maxFeePerGas, "gwei")} gwei`
    );
  }

  // 0. Reuse existing AdminMultisig if SAFE_OWNER_ADDRESS is provided, else deploy a new one
  const AdminMultisig = await ethers.getContractFactory("AdminMultisig");
  let multisig;
  let multisigAddr;
  const existingSafeRaw = (process.env.SAFE_OWNER_ADDRESS || "").trim();
  if (existingSafeRaw && ethers.isAddress(existingSafeRaw) && existingSafeRaw !== ethers.ZeroAddress) {
    multisigAddr = ethers.getAddress(existingSafeRaw);
    const code = await ethers.provider.getCode(multisigAddr);
    if (!code || code === "0x") {
      throw new Error(`SAFE_OWNER_ADDRESS ${multisigAddr} has no contract bytecode on ${network.name}.`);
    }
    multisig = AdminMultisig.attach(multisigAddr);
    console.log("Reusing AdminMultisig: ", multisigAddr);
  } else {
    multisig = await AdminMultisig.deploy(multisigSigners, threshold, feeOverrides);
    await multisig.waitForDeployment();
    multisigAddr = await multisig.getAddress();
    console.log("Deployed AdminMultisig:", multisigAddr);
  }

  // 1. Deploy ChainBudget Vault
  const ChainBudget = await ethers.getContractFactory("ChainBudget");
  const vault = await ChainBudget.deploy(
    multisigSigners,
    threshold,
    multisigAddr,
    relayerAddr,
    await getAmoyFeeOverrides()
  );
  await vault.waitForDeployment();
  const vaultAddr = await vault.getAddress();
  console.log("Deployed ChainBudget:  ", vaultAddr);

  // 2. Deploy ChainBudgetDAO
  const ChainBudgetDAO = await ethers.getContractFactory("ChainBudgetDAO");
  const dao = await ChainBudgetDAO.deploy(
    initialQuorum,
    multisigAddr,
    maxExecWei,
    await getAmoyFeeOverrides()
  );
  await dao.waitForDeployment();
  const daoAddr = await dao.getAddress();
  console.log("Deployed ChainBudgetDAO:", daoAddr);

  // 3. Deploy MembershipSBT
  const MembershipSBT = await ethers.getContractFactory("MembershipSBT");
  const sbt = await MembershipSBT.deploy(multisigAddr, relayerAddr, await getAmoyFeeOverrides());
  await sbt.waitForDeployment();
  const sbtAddr = await sbt.getAddress();
  console.log("Deployed MembershipSBT:", sbtAddr);

  // 4. Deploy ChainBudgetTreasury
  const ChainBudgetTreasury = await ethers.getContractFactory("ChainBudgetTreasury");
  const treasury = await ChainBudgetTreasury.deploy(
    multisigSigners,
    threshold,
    multisigAddr,
    await getAmoyFeeOverrides()
  );
  await treasury.waitForDeployment();
  const treasuryAddr = await treasury.getAddress();
  console.log("Deployed ChainBudgetTreasury:", treasuryAddr);

  // 5. Deploy OrgRegistry
  const OrgRegistry = await ethers.getContractFactory("OrgRegistry");
  const registry = await OrgRegistry.deploy(
    multisigAddr,
    relayerAddr,
    await getAmoyFeeOverrides()
  );
  await registry.waitForDeployment();
  const registryAddr = await registry.getAddress();
  console.log("Deployed OrgRegistry:  ", registryAddr);

  // On-chain verification read calls (Phase 6 exit criterion)
  const verifications = [
    { name: "ChainBudget", addr: vaultAddr, owner: await vault.owner(), relayer: await vault.relayer() },
    { name: "ChainBudgetDAO", addr: daoAddr, owner: await dao.owner(), relayer: "n/a" },
    { name: "MembershipSBT", addr: sbtAddr, owner: await sbt.owner(), relayer: await sbt.relayer() },
    { name: "ChainBudgetTreasury", addr: treasuryAddr, owner: await treasury.owner(), relayer: "permissionless-eip712" },
    { name: "OrgRegistry", addr: registryAddr, owner: await registry.owner(), relayer: await registry.relayer() },
  ];

  console.log("\n=============================================================");
  console.log("ON-CHAIN VERIFICATION (owner() === AdminMultisig)");
  console.log("AdminMultisig:", multisigAddr, "| signers:", await multisig.getSigners(), "| threshold:", (await multisig.threshold()).toString());
  for (const v of verifications) {
    if (v.owner.toLowerCase() !== multisigAddr.toLowerCase()) {
      throw new Error(`Owner mismatch on ${v.name}: expected ${multisigAddr}, got ${v.owner}`);
    }
    console.log(`  [OK] ${v.name.padEnd(20)} ${v.addr} | owner=${v.owner} | relayer=${v.relayer}`);
  }
  console.log("=============================================================");
  console.log("\n# Env vars to update (backend/.env, Fly.io, Vercel, mobile):");
  console.log(`SAFE_OWNER_ADDRESS=${multisigAddr}`);
  console.log(`CONTRACT_ADDRESS=${vaultAddr}`);
  console.log(`DAO_CONTRACT_ADDRESS=${daoAddr}`);
  console.log(`SBT_CONTRACT_ADDRESS=${sbtAddr}`);
  console.log(`TREASURY_CONTRACT_ADDRESS=${treasuryAddr}`);
  console.log(`ORG_REGISTRY_CONTRACT_ADDRESS=${registryAddr}`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Deployment failed:", err.message || err);
    process.exit(1);
  });
