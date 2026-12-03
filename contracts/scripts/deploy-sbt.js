import hardhat from "hardhat";
const { ethers, network } = hardhat;

async function main() {
  const [deployer] = await ethers.getSigners();
  const isLocal = network.name === "hardhat" || network.name === "localhost";

  const safeOwnerRaw = (process.env.SAFE_OWNER_ADDRESS || process.env.INITIAL_OWNER_ADDRESS || "").trim();
  if (!safeOwnerRaw && !isLocal) {
    throw new Error(
      `Missing SAFE_OWNER_ADDRESS for live network '${network.name}'. Refusing to deploy MembershipSBT to a single hot key.`
    );
  }
  const initialOwner = safeOwnerRaw ? ethers.getAddress(safeOwnerRaw) : deployer.address;

  const relayerRaw = (process.env.RELAYER_ADDRESS || "").trim();
  const initialRelayer = relayerRaw ? ethers.getAddress(relayerRaw) : deployer.address;

  console.log("Deploying MembershipSBT with account:", deployer.address);
  console.log("MembershipSBT initialOwner (Safe):   ", initialOwner);
  console.log("MembershipSBT initialRelayer:        ", initialRelayer);

  const balance = await ethers.provider.getBalance(deployer.address);
  console.log("Account balance:", ethers.formatEther(balance), "POL");

  const MembershipSBT = await ethers.getContractFactory("MembershipSBT");
  const sbt = await MembershipSBT.deploy(initialOwner, initialRelayer);
  await sbt.waitForDeployment();
  const address = await sbt.getAddress();

  console.log("MembershipSBT deployed to:", address);
  console.log("Verified on-chain owner:  ", await sbt.owner());
  console.log("Verified on-chain relayer:", await sbt.relayer());
  console.log("─────────────────────────────────────────────");
  console.log(`SBT_CONTRACT_ADDRESS=${address}`);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
