/**
 * blockchainSyncWorker.js
 *
 * Enterprise Asynchronous Blockchain Reconciliation & Auto-Retry Worker.
 * Automatically discovers approved transactions that failed or were skipped during on-chain
 * anchoring and syncs them idempotently to Polygon Amoy.
 *
 * Phase 2 Hardening:
 *   - M-13: Uses centralized nonce-queued signer (`signer.js`) — no standalone Wallet instances
 *   - H-16: Tracks `syncAttempts`, `syncLastError`, and `syncFailedPermanently` to quarantine poison pills
 *   - H-17: Persists `dataHash` + `blockchainPendingTxHash` before `tx.wait()` and checks receipt before retry
 *   - H-18: Acquires fail-closed Redis lock with periodic TTL renewal; aborts batch immediately if lock is lost
 */

const { ethers } = require("ethers");
const Transaction = require("../models/Transaction");
const {
  buildTransactionPayload,
  reconcilePendingTxReceipt,
  recordTransactionOnChain,
} = require("./blockchain");
const { getRelayerBalance, getRelayerWallet } = require("./signer");
const { parsePositiveIntegerAmount } = require("../utils/eip712");
const redisService = require("./redis");

const LOCK_KEY = "blockchain_sync_worker";
const LOCK_TTL_SECONDS = Number(process.env.BLOCKCHAIN_SYNC_LOCK_TTL_SECONDS || 90);
const LOCK_RENEW_INTERVAL_MS = Math.max(5000, Math.floor((LOCK_TTL_SECONDS * 1000) / 3));
const MAX_SYNC_ATTEMPTS = Number(process.env.BLOCKCHAIN_SYNC_MAX_ATTEMPTS || 5);

let isSyncing = false;

/**
 * Records a sync failure on a transaction and quarantines it after MAX_SYNC_ATTEMPTS (H-16).
 */
async function markSyncFailure(txn, reason) {
  const nextAttempts = (txn.syncAttempts || 0) + 1;
  txn.syncAttempts = nextAttempts;
  txn.syncLastError = String(reason || "Unknown sync error").slice(0, 500);
  txn.lastSyncAttemptAt = new Date();
  if (nextAttempts >= MAX_SYNC_ATTEMPTS) {
    txn.syncFailedPermanently = true;
  }
  await txn.save();
}

/**
 * Checks backend relayer wallet balance and reconciles unanchored transactions.
 * @param {object} io - Socket.io instance for real-time client updates
 */
const syncPendingTransactions = async (io = null) => {
  if (isSyncing) {
    return { status: "already_running" };
  }

  const contractAddress = process.env.CONTRACT_ADDRESS;
  if (!contractAddress || !ethers.isAddress(contractAddress) || !getRelayerWallet()) {
    return { status: "skipped", reason: "Blockchain not configured" };
  }

  // H-18: Acquire fail-closed distributed lock
  const lockToken = await redisService.acquireLock(LOCK_KEY, LOCK_TTL_SECONDS);
  if (!lockToken) {
    return { status: "already_running_cluster" };
  }

  isSyncing = true;
  let syncedCount = 0;
  let errorCount = 0;
  let lockLost = false;
  let renewTimer = null;

  try {
    // H-18: Periodically renew the distributed lock while the batch is running
    renewTimer = setInterval(async () => {
      try {
        const renewed = await redisService.renewLock(LOCK_KEY, lockToken, LOCK_TTL_SECONDS);
        if (!renewed) {
          lockLost = true;
          console.warn("[BlockchainSyncWorker] Distributed lock lost during batch — stopping further writes.");
        }
      } catch (renewErr) {
        lockLost = true;
        console.warn("[BlockchainSyncWorker] Lock renewal error — stopping batch:", renewErr.message);
      }
    }, LOCK_RENEW_INTERVAL_MS);
    if (typeof renewTimer.unref === "function") {
      renewTimer.unref();
    }

    // 1. Check Relayer Gas Balance via centralized signer (M-13)
    const balanceInfo = await getRelayerBalance();
    const balancePol = balanceInfo ? balanceInfo.balancePol : 0;

    if (balancePol < 0.015) {
      console.warn(
        `[BlockchainSyncWorker] Relayer gas low: ${balancePol.toFixed(4)} POL. Minimum needed: 0.015 POL. Waiting for faucet funding.`
      );
      return { status: "low_gas", balance: balancePol };
    }

    // 2. H-16: Query unanchored candidates while excluding quarantined poison-pill records
    const pendingTxns = await Transaction.find({
      status: { $in: ["approved", "completed"] },
      amount: { $gt: 0 },
      syncFailedPermanently: { $ne: true },
      $and: [
        {
          $or: [
            { syncAttempts: { $lt: MAX_SYNC_ATTEMPTS } },
            { syncAttempts: { $exists: false } },
          ],
        },
        {
          $or: [
            { isRecordedOnChain: false },
            { isRecordedOnChain: { $exists: false } },
            { blockchainTxHash: null },
            { blockchainTxHash: { $exists: false } },
          ],
        },
      ],
    })
      .populate("submittedBy", "walletAddress displayName")
      .limit(10)
      .sort({ lastSyncAttemptAt: 1, createdAt: 1 });

    if (pendingTxns.length === 0) {
      return { status: "up_to_date", synced: 0 };
    }

    console.log(
      `[BlockchainSyncWorker] Found ${pendingTxns.length} unanchored transaction(s). Starting on-chain synchronization...`
    );

    for (const txn of pendingTxns) {
      if (lockLost) {
        console.warn("[BlockchainSyncWorker] Aborting remaining batch because distributed lock was lost.");
        break;
      }

      try {
        // H-17: If a previous attempt broadcast a tx whose wait() timed out, reconcile by hash FIRST
        if (txn.blockchainPendingTxHash) {
          const check = await reconcilePendingTxReceipt(
            txn.blockchainPendingTxHash,
            txn.lastSyncAttemptAt
          );
          if (check.state === "confirmed") {
            txn.onChainTxId = check.onChainTxId;
            txn.blockchainTxHash = check.blockchainTxHash;
            txn.isRecordedOnChain = true;
            txn.isBlockchainPending = false;
            txn.blockchainPendingTxHash = undefined;
            txn.syncLastError = undefined;
            await txn.save();

            syncedCount++;
            if (io && txn.organization) {
              io.to(`org:${txn.organization}`).emit("transaction_updated", {
                txId: txn._id,
                orgId: txn.organization,
                isRecordedOnChain: true,
                blockchainTxHash: check.blockchainTxHash,
                onChainTxId: check.onChainTxId,
              });
            }
            continue;
          }
          if (check.state === "pending") {
            console.log(
              `[BlockchainSyncWorker] Tx ${txn._id} pending hash ${txn.blockchainPendingTxHash} still awaiting confirmation — skipping re-broadcast.`
            );
            continue;
          }
          // Reverted or dropped after staleness window: clear stale marker and allow retry
          txn.blockchainPendingTxHash = undefined;
          txn.isBlockchainPending = false;
          await txn.save();
        }

        const recipientWallet = txn.submittedBy?.walletAddress;
        if (
          !recipientWallet ||
          !ethers.isAddress(recipientWallet) ||
          ethers.getAddress(recipientWallet) === ethers.ZeroAddress
        ) {
          console.warn(
            `[syncWorker] Skipping on-chain sync for txn ${txn._id}: submitter has no valid linked wallet address.`
          );
          errorCount++;
          await markSyncFailure(txn, "Submitter has no valid linked wallet address");
          continue;
        }

        let integerAmount;
        try {
          integerAmount = parsePositiveIntegerAmount(txn.amount, "amount");
        } catch (amtErr) {
          console.warn(`[syncWorker] Skipping txn ${txn._id}: ${amtErr.message}`);
          errorCount++;
          await markSyncFailure(txn, amtErr.message);
          continue;
        }

        const checksumRecipient = ethers.getAddress(recipientWallet);
        const payload = buildTransactionPayload(txn, checksumRecipient);

        const result = await recordTransactionOnChain(
          payload,
          integerAmount,
          checksumRecipient,
          txn.isHighValue || false,
          txn.isEscrow === true,
          {
            // H-17: Persist pending marker + dataHash BEFORE waiting for receipt
            onBroadcast: async ({ txHash, dataHash }) => {
              txn.dataHash = dataHash;
              txn.blockchainPendingTxHash = txHash;
              txn.isBlockchainPending = true;
              txn.lastSyncAttemptAt = new Date();
              await txn.save();
            },
          }
        );

        if (result && !result.skipped && result.blockchainTxHash) {
          txn.onChainTxId = result.onChainTxId;
          txn.blockchainTxHash = result.blockchainTxHash;
          txn.dataHash = result.dataHash;
          txn.isRecordedOnChain = true;
          txn.isBlockchainPending = false;
          txn.blockchainPendingTxHash = undefined;
          txn.syncLastError = undefined;
          txn.syncFailedPermanently = false;
          await txn.save();

          syncedCount++;
          console.log(
            `[BlockchainSyncWorker] Successfully anchored Tx ${txn._id} on Polygon Amoy! Hash: ${result.blockchainTxHash}`
          );

          // Broadcast real-time update to Mobile and Web clients (scoped to org room)
          if (io && txn.organization) {
            io.to(`org:${txn.organization}`).emit("transaction_updated", {
              txId: txn._id,
              orgId: txn.organization,
              isRecordedOnChain: true,
              blockchainTxHash: result.blockchainTxHash,
              onChainTxId: result.onChainTxId,
            });
          }
        }
      } catch (txErr) {
        errorCount++;
        console.error(
          `[BlockchainSyncWorker] Failed to anchor Tx ${txn._id}:`,
          txErr.message
        );
        // If out of gas during loop, stop processing rest of batch without burning attempt budget
        if (txErr.message && txErr.message.includes("insufficient funds")) {
          break;
        }
        await markSyncFailure(txn, txErr.message);
      }
    }

    // 3. Reconcile approved organization applications whose on-chain attestation is still pending
    if (!lockLost) {
      try {
        const { reconcilePendingOrgAttestations } = require("./orgAttestation");
        if (typeof reconcilePendingOrgAttestations === "function") {
          await reconcilePendingOrgAttestations({ io, limit: 5 });
        }
      } catch (orgSyncErr) {
        console.warn("[BlockchainSyncWorker] Org attestation reconciliation warning:", orgSyncErr.message);
      }
    }
  } catch (globalErr) {
    console.error("[BlockchainSyncWorker] Worker error:", globalErr.message);
  } finally {
    if (renewTimer) {
      clearInterval(renewTimer);
      renewTimer = null;
    }
    isSyncing = false;
    await redisService.releaseLock(LOCK_KEY, lockToken);
  }

  return {
    status: lockLost ? "lock_lost" : "completed",
    synced: syncedCount,
    errors: errorCount,
  };
};

/**
 * Initializes the background recurring worker.
 * @param {object} io - Socket.io instance
 * @param {number} intervalMs - Poll interval in milliseconds (default: 45s)
 */
const startBlockchainSyncWorker = (io, intervalMs = 45000) => {
  console.log(
    `[BlockchainSyncWorker] Initializing Blockchain Reconciliation Worker (Interval: ${intervalMs / 1000}s)...`
  );

  // Initial delayed run (10 seconds after server boot)
  setTimeout(() => {
    syncPendingTransactions(io).catch((err) =>
      console.error("[BlockchainSyncWorker] Initial sync error:", err.message)
    );
  }, 10000);

  // Recurring cron worker
  setInterval(() => {
    syncPendingTransactions(io).catch((err) =>
      console.error("[BlockchainSyncWorker] Interval sync error:", err.message)
    );
  }, intervalMs);
};

module.exports = {
  MAX_SYNC_ATTEMPTS,
  LOCK_TTL_SECONDS,
  startBlockchainSyncWorker,
  syncPendingTransactions,
};
