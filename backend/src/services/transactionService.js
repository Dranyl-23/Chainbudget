const Transaction = require("../models/Transaction");
const Organization = require("../models/Organization");
const Budget = require("../models/Budget");
const Approval = require("../models/Approval");
const AuditLog = require("../models/AuditLog");
const {
  buildTransactionPayload,
  reconcilePendingTxReceipt,
  recordTransactionOnChain,
} = require("./blockchain");
const {
  isValidNonZeroAddress,
  normalizeChecksumAddress,
  parsePositiveIntegerAmount,
} = require("../utils/eip712");

/**
 * TransactionService (B-1, B-3, H-17, M-14)
 *
 * Encapsulates core financial transaction workflows, budget validation,
 * approval resolution, and idempotent asynchronous blockchain recording.
 */
class TransactionService {
  /**
   * Evaluates whether a transaction is approved based on collected approvals
   * vs organization requirements.
   *
   * @param {string} transactionId
   * @param {object} organization
   * @returns {Promise<boolean>}
   */
  static async checkApprovalThreshold(transactionId, organization) {
    const requiredCount = organization.requiredApprovals || 2;
    const approvalCount = await Approval.countDocuments({
      transaction: transactionId,
      $or: [{ action: "approved" }, { status: "approved" }],
    });
    return approvalCount >= requiredCount;
  }

  /**
   * Triggers non-blocking background on-chain recording for approved transactions.
   * Persists pending marker + dataHash before tx.wait() and checks receipt by hash
   * before retrying so timed-out sends never double-anchor (H-17, M-14).
   *
   * @param {object} txn - Mongoose Transaction document
   * @param {object} io - Socket.io instance for async status updates
   */
  static triggerAsyncBlockchainSync(txn, io) {
    setImmediate(async () => {
      try {
        if (txn.onChainTxId || txn.blockchainTxHash || txn.isRecordedOnChain) {
          return;
        }

        // H-17: Check receipt of any previously broadcast pending hash before re-broadcasting
        if (txn.blockchainPendingTxHash) {
          const check = await reconcilePendingTxReceipt(
            txn.blockchainPendingTxHash,
            txn.lastSyncAttemptAt
          );
          if (check.state === "confirmed") {
            await Transaction.findByIdAndUpdate(txn._id, {
              blockchainTxHash: check.blockchainTxHash,
              onChainTxId: check.onChainTxId,
              isRecordedOnChain: true,
              isBlockchainPending: false,
              $unset: { blockchainPendingTxHash: 1, syncLastError: 1 },
            });
            if (io && txn.organization) {
              io.to(`org:${txn.organization}`).emit("transaction_onchain_confirmed", {
                transactionId: txn._id,
                blockchainTxHash: check.blockchainTxHash,
              });
            }
            return;
          }
          if (check.state === "pending") {
            return; // Still pending in mempool — do not re-broadcast
          }
        }

        const candidateRecipient = txn.recipientAddress || txn.submittedBy?.walletAddress || "";
        if (!isValidNonZeroAddress(candidateRecipient)) {
          await Transaction.findByIdAndUpdate(txn._id, {
            $inc: { syncAttempts: 1 },
            syncLastError: "Missing valid non-zero recipient wallet address",
            lastSyncAttemptAt: new Date(),
          });
          return;
        }

        const checksumRecipient = normalizeChecksumAddress(candidateRecipient, "recipientAddress");
        const integerAmount = parsePositiveIntegerAmount(txn.amount, "amount");
        const payload = buildTransactionPayload(txn, checksumRecipient);

        const result = await recordTransactionOnChain(
          payload,
          integerAmount,
          checksumRecipient,
          txn.isHighValue || false,
          txn.isEscrow || false,
          {
            onBroadcast: async ({ txHash, dataHash }) => {
              await Transaction.findByIdAndUpdate(txn._id, {
                dataHash,
                blockchainPendingTxHash: txHash,
                isBlockchainPending: true,
                lastSyncAttemptAt: new Date(),
              });
            },
          }
        );

        if (result && !result.skipped && result.blockchainTxHash) {
          await Transaction.findByIdAndUpdate(txn._id, {
            blockchainTxHash: result.blockchainTxHash,
            onChainTxId: result.onChainTxId,
            dataHash: result.dataHash,
            isRecordedOnChain: true,
            isBlockchainPending: false,
            $unset: { blockchainPendingTxHash: 1, syncLastError: 1 },
          });

          if (io && txn.organization) {
            io.to(`org:${txn.organization}`).emit("transaction_onchain_confirmed", {
              transactionId: txn._id,
              blockchainTxHash: result.blockchainTxHash,
            });
          }
        }
      } catch (err) {
        console.error(`[TransactionService] Background on-chain sync error for ${txn._id}:`, err.message);
        await Transaction.findByIdAndUpdate(txn._id, {
          $inc: { syncAttempts: 1 },
          syncLastError: String(err.message || err).slice(0, 500),
          lastSyncAttemptAt: new Date(),
        }).catch(() => {});
      }
    });
  }

  /**
   * Safely deducts amount from matching budget category.
   *
   * @param {string} organizationId
   * @param {string} budgetCategory
   * @param {number} amount
   * @param {object} session - Optional mongoose transaction session
   */
  static async applyBudgetDeduction(organizationId, budgetCategory, amount, session = null) {
    if (!budgetCategory || !amount) return null;

    const query = {
      organization: organizationId,
      $or: [{ name: budgetCategory }, { category: budgetCategory }],
    };

    const update = {
      $inc: { spent: amount },
    };

    const options = session ? { session, new: true } : { new: true };
    return await Budget.findOneAndUpdate(query, update, options);
  }
}

module.exports = TransactionService;
