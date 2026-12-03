import hardhat from "hardhat";
const { ethers, network } = hardhat;

async function main() {
  const [deployer] = await ethers.getSigners();
  const isLocal = network.name === "hardhat" || network.name === "localhost";

  const initialOwnerRaw = (
    process.env.ORG_REGISTRY_INITIAL_OWNER ||
    process.env.SAFE_OWNER_ADDRESS ||
    ""
  ).trim();
  if (!initialOwnerRaw && !isLocal) {
    throw new Error(
      `Missing ORG_REGISTRY_INITIAL_OWNER / SAFE_OWNER_ADDRESS for live network '${network.name}'.`
    );
  }
  const initialOwner = initialOwnerRaw
    ? ethers.getAddress(initialOwnerRaw)
    : deployer.address;

  const relayerRaw = (process.env.RELAYER_ADDRESS || "").trim();
  const initialRelayer = relayerRaw ? ethers.getAddress(relayerRaw) : deployer.address;

  console.log("Deploying OrgRegistry with account:", deployer.address);
  console.log("OrgRegistry initialOwner (Safe):   ", initialOwner);
  console.log("OrgRegistry initialRelayer:        ", initialRelayer);

  const OrgRegistry = await ethers.getContractFactory("OrgRegistry");
  const registry = await OrgRegistry.deploy(initialOwner, initialRelayer);

  const deployTx = registry.deploymentTransaction();
  await registry.waitForDeployment();
  const address = await registry.getAddress();

  console.log("OrgRegistry deployed to:  ", address);
  if (deployTx) console.log("Deployment tx hash:       ", deployTx.hash);
  console.log("Verified on-chain owner:  ", await registry.owner());
  console.log("Verified on-chain relayer:", await registry.relayer());
  console.log("Set ORG_REGISTRY_CONTRACT_ADDRESS=" + address + " in backend/.env and Fly secrets");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
