"use strict";

const { ethers } = require("ethers");
const { getRelayerWallet, sendManagedTransaction } = require("../services/signer");

const DEFAULT_MAX_SBT_ATTEMPTS = 5;

const sbtAbi = [
  "function mintMembership(address to, string memory orgId) external returns (uint256)",
  "event MembershipMinted(address indexed to, uint256 indexed tokenId, string orgId)",
];

/**
 * L-23: Core SBT minting call. Throws explicit errors on failure when `throwOnError: true`
 * (or called via `mintSBTStrict` / `mintSBTWithPersistence`).
 */
async function mintSBT(walletAddress, orgId, options = {}) {
  const { throwOnError = false } = options;
  try {
    const contractAddress = process.env.SBT_CONTRACT_ADDRESS;

    if (!contractAddress || !ethers.isAddress(contractAddress) || !getRelayerWallet()) {
      const err = new Error(
        "SBT minting unavailable: BACKEND_WALLET_PRIVATE_KEY or SBT_CONTRACT_ADDRESS not configured"
      );
      if (throwOnError) throw err;
      console.log(`Skipping SBT Mint: ${err.message}`);
      return null;
    }

    if (!walletAddress || !ethers.isAddress(walletAddress)) {
      const err = new Error("Invalid recipient walletAddress for SBT mint");
      if (throwOnError) throw err;
      console.warn(`Skipping SBT Mint: ${err.message}`);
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

    console.log(
      `SBT Minted successfully! TX Hash: ${receipt.hash}${mintedTokenId ? ` (Token ID: #${mintedTokenId})` : ""}`
    );

    return mintedTokenId ? `#${mintedTokenId} (${receipt.hash})` : receipt.hash;
  } catch (error) {
    console.error("Failed to mint SBT:", error.message || error);
    if (throwOnError) throw error;
    return null;
  }
}

/**
 * L-23: Mints a membership SBT and persists either success (`sbtStatus: "minted"`)
 * or failure (`sbtStatus: "failed"`, incremented `sbtAttempts`, `sbtLastError`,
 * `sbtLastAttemptAt`) on the user's membership subdocument so failures are never
 * silently dropped and can be retried automatically.
 */
async function mintSBTWithPersistence({
  userId,
  walletAddress,
  orgId,
  UserModel = null,
  mintFn = null,
} = {}) {
  const User = UserModel || require("../models/User");
  const execMint =
    typeof mintFn === "function"
      ? mintFn
      : (w, o) => mintSBT(w, o, { throwOnError: true });
  const now = new Date();

  try {
    const tokenId = await execMint(walletAddress, String(orgId));
    if (!tokenId) {
      throw new Error("SBT mint returned no token ID or transaction hash");
    }

    await User.updateOne(
      { _id: userId, "memberships.organization": orgId },
      {
        $set: {
          "memberships.$.hasSBT": true,
          "memberships.$.sbtTokenId": tokenId,
          "memberships.$.sbtStatus": "minted",
          "memberships.$.sbtLastError": "",
          "memberships.$.sbtLastAttemptAt": now,
        },
        $inc: { "memberships.$.sbtAttempts": 1 },
      }
    );

    return { ok: true, status: "minted", tokenId };
  } catch (err) {
    const errMsg = String(err?.message || err || "Unknown SBT mint error").slice(0, 500);
    await User.updateOne(
      { _id: userId, "memberships.organization": orgId },
      {
        $set: {
          "memberships.$.sbtStatus": "failed",
          "memberships.$.sbtLastError": errMsg,
          "memberships.$.sbtLastAttemptAt": now,
        },
        $inc: { "memberships.$.sbtAttempts": 1 },
      }
    );

    return { ok: false, status: "failed", error: errMsg };
  }
}

/**
 * L-23: Scans active memberships with persisted `failed` or `pending` SBT state
 * under `maxAttempts` and retries them deterministically.
 */
async function retryFailedSbtMints({
  UserModel = null,
  mintFn = null,
  maxAttempts = DEFAULT_MAX_SBT_ATTEMPTS,
  limit = 50,
} = {}) {
  const User = UserModel || require("../models/User");
  const candidates = await User.find({
    isActive: true,
    walletAddress: { $exists: true, $nin: [null, ""] },
    memberships: {
      $elemMatch: {
        isActive: true,
        hasSBT: false,
        sbtStatus: { $in: ["failed", "pending"] },
        sbtAttempts: { $lt: maxAttempts },
      },
    },
  }).limit(limit);

  let scanned = 0;
  let minted = 0;
  let failed = 0;

  for (const user of candidates) {
    for (const membership of user.memberships || []) {
      if (
        membership.isActive &&
        !membership.hasSBT &&
        ["failed", "pending"].includes(membership.sbtStatus) &&
        (membership.sbtAttempts || 0) < maxAttempts
      ) {
        scanned++;
        const res = await mintSBTWithPersistence({
          userId: user._id,
          walletAddress: user.walletAddress,
          orgId: membership.organization,
          UserModel: User,
          mintFn,
        });
        if (res.ok) minted++;
        else failed++;
      }
    }
  }

  return { scanned, minted, failed };
}

module.exports = {
  mintSBT,
  mintSBTWithPersistence,
  retryFailedSbtMints,
  DEFAULT_MAX_SBT_ATTEMPTS,
};
