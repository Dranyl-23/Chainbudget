import hardhat from "hardhat";
const { ethers } = hardhat;

async function main() {
  const [deployer] = await ethers.getSigners();
  const initialOwnerRaw = (process.env.ORG_REGISTRY_INITIAL_OWNER || "").trim();
  const initialOwner = initialOwnerRaw
    ? ethers.getAddress(initialOwnerRaw)
    : deployer.address;

  console.log("Deploying OrgRegistry with account:", deployer.address);
  console.log("OrgRegistry initialOwner:          ", initialOwner);

  const OrgRegistry = await ethers.getContractFactory("OrgRegistry");
  const registry = await OrgRegistry.deploy(initialOwner);

  const deployTx = registry.deploymentTransaction();
  await registry.waitForDeployment();
  const address = await registry.getAddress();

  console.log("OrgRegistry deployed to:", address);
  if (deployTx) console.log("Deployment tx hash:     ", deployTx.hash);
  console.log("Verified on-chain owner:", await registry.owner());
  console.log("Set ORG_REGISTRY_CONTRACT_ADDRESS=" + address + " in backend/.env and Fly secrets");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
