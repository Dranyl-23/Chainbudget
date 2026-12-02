"use strict";

const { ethers } = require("ethers");
const { getRelayerWallet, sendManagedTransaction } = require("../services/signer");

const sbtAbi = [
  "function mintMembership(address to, string memory orgId) external returns (uint256)",
  "event MembershipMinted(address indexed to, uint256 indexed tokenId, string orgId)",
];

async function mintSBT(walletAddress, orgId) {
  try {
    const contractAddress = process.env.SBT_CONTRACT_ADDRESS;

    if (!contractAddress || !ethers.isAddress(contractAddress) || !getRelayerWallet()) {
      console.log("Skipping SBT Mint: BACKEND_WALLET_PRIVATE_KEY or SBT_CONTRACT_ADDRESS not configured in .env");
      return null;
    }

    if (!walletAddress || !ethers.isAddress(walletAddress)) {
      console.warn("Skipping SBT Mint: invalid recipient walletAddress");
      return null;
    }

    const checksumRecipient = ethers.getAddress(walletAddress);
    const checksumContract = ethers.getAddress(contractAddress);
    const sbtInterface = new ethers.Interface(sbtAbi);

    console.log(`Minting SBT for ${checksumRecipient} (Org: ${orgId})...`);

    const { receipt } = await sendManagedTransaction(
      async ({ wallet, nonce }) => {
        const sbtContract = new ethers.Contract(checksumContract, sbtAbi, wallet);
        return sbtContract.mintMembership(checksumRecipient, orgId.toString(), { nonce });
      },
      {
        waitForReceipt: true,
        timeoutMs: 60000,
        timeoutLabel: "SBT mint transaction timeout (60s)",
      }
    );

    let mintedTokenId = null;
    if (receipt && Array.isArray(receipt.logs)) {
      for (const log of receipt.logs) {
        try {
          const parsed = sbtInterface.parseLog(log);
          if (parsed && parsed.name === "MembershipMinted") {
            mintedTokenId = parsed.args.tokenId.toString();
            break;
          }
        } catch {
          // Ignore logs from other contracts
        }
      }
    }

    console.log(`SBT Minted successfully! TX Hash: ${receipt.hash}${mintedTokenId ? ` (Token ID: #${mintedTokenId})` : ""}`);

    return mintedTokenId ? `#${mintedTokenId} (${receipt.hash})` : receipt.hash;
  } catch (error) {
    console.error("Failed to mint SBT:", error.message || error);
    return null;
  }
}

module.exports = { mintSBT };
