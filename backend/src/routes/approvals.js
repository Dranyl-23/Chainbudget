const express = require("express");
const mongoose = require("mongoose");
const { ethers } = require("ethers");
const router = express.Router();
const Approval = require("../models/Approval");
const Transaction = require("../models/Transaction");
const Organization = require("../models/Organization");
const AuditLog = require("../models/AuditLog");
const User = require("../models/User");
const { authenticate, requireRole } = require("../middleware/auth");
const { requireIdempotency } = require("../middleware/idempotency");
const { sendPushNotifications } = require("./users");
const {
  getChainId,
  getReceiptByHash,
  getRelayerWallet,
  sendManagedTransaction,
} = require("../services/signer");
const {
  APPROVAL_TYPES,
  buildApprovalTypedData,
  computeAmountWei,
  isValidNonZeroAddress,
  normalizeChecksumAddress,
  parsePositiveIntegerAmount,
  resolveVerifyingContract,
} = require("../utils/eip712");

const TX_HASH_REGEX = /^0x[0-9a-fA-F]{64}$/;

/**
 * H-15 & L-20: Verify a client-supplied blockchain transaction hash on-chain before persisting.
 * Uses centralized provider + timer-safe timeout from services/signer.js.
 */
async function defaultVerifyTxHashOnChain(txHash, allowedTargets = []) {
  if (!TX_HASH_REGEX.test(String(txHash || ""))) {
    return { valid: false, reason: "Invalid blockchain transaction hash format." };
  }
  const receipt = await getReceiptByHash(txHash, 15000);
  if (!receipt) {
    return { valid: false, reason: "Transaction receipt not found on-chain." };
  }
  if (Number(receipt.status) !== 1) {
    return { valid: false, reason: "On-chain transaction reverted or failed." };
  }
  const normalizedTargets = allowedTargets
    .filter((a) => typeof a === "string" && ethers.isAddress(a))
    .map((a) => a.toLowerCase());
  if (normalizedTargets.length > 0) {
    const toLower = receipt.to ? receipt.to.toLowerCase() : "";
    if (!normalizedTargets.includes(toLower)) {
      return {
        valid: false,
        reason: "On-chain transaction target does not match the organization contract.",
      };
    }
  }
  return { valid: true, receipt };
}

/**
 * H-01, M-12, M-13, H-17, L-20:
 * Broadcasts ChainBudgetTreasury.executeWithSignatures AFTER the MongoDB commit via the
 * centralized nonce-queued relayer signer. Throws on any failure so errors are surfaced
 * to the caller instead of silently swallowed.
 */
async function defaultRelayTreasuryExecution({
  contractAddress,
  action,
  txId,
  amountStr,
  amountWei,
  description,
  toAddress,
  deadline,
  signatures,
  onBroadcast,
}) {
  if (!getRelayerWallet()) {
    throw new Error("BACKEND_WALLET_PRIVATE_KEY not set in environment");
  }

  let treasuryAbi;
  try {
    treasuryAbi = require("../lib/ChainBudgetTreasury.json").abi;
  } catch {
    throw new Error("ChainBudgetTreasury ABI not found on server");
  }

  if (
    process.env.NODE_ENV === "production" &&
    !process.env.PHP_TO_WEI_RATE &&
    amountWei === amountStr
  ) {
    throw new Error(
      "Treasury execution blocked in production: PHP_TO_WEI_RATE env var must be configured before executing real MATIC transfers."
    );
  }

  const checksumContract = normalizeChecksumAddress(contractAddress, "org.contractAddress");
  const checksumTo = normalizeChecksumAddress(toAddress, "toAddress");
  const integerAmountWei = BigInt(parsePositiveIntegerAmount(amountWei, "amountWei"));

  const { receipt } = await sendManagedTransaction(
    async ({ wallet, nonce }) => {
      const contract = new ethers.Contract(checksumContract, treasuryAbi, wallet);
      return contract.executeWithSignatures(
        action,
        txId,
        amountStr,
        integerAmountWei,
        description,
        checksumTo,
        deadline,
        signatures,
        { nonce }
      );
    },
    {
      waitForReceipt: true,
      timeoutMs: 60000,
      timeoutLabel: "Treasury relayer execution timed out (60s)",
      onBroadcast: typeof onBroadcast === "function" ? onBroadcast : null,
    }
  );

  if (Number(receipt.status) !== 1) {
    throw new Error(`Treasury transaction reverted on-chain (${receipt.hash})`);
  }

  return { blockchainTxHash: receipt.hash };
}

let verifyTxHashOnChain = defaultVerifyTxHashOnChain;
let relayTreasuryExecution = defaultRelayTreasuryExecution;

/// POST /api/approvals/:txId — Submit approval/rejection (Level 1 and 2)
router.post("/:txId", authenticate, requireRole(2), requireIdempotency, async (req, res) => {
  const session = await mongoose.startSession();
  session.startTransaction();
  let committed = false;

  try {
    const { action, comment, blockchainTxHash, signature } = req.body;

    // Input validation
    if (!action || !["approved", "rejected"].includes(action)) {
      await session.abortTransaction();
      return res.status(400).json({ error: "action must be 'approved' or 'rejected'" });
    }
    if (comment && typeof comment !== "string") {
      await session.abortTransaction();
      return res.status(400).json({ error: "comment must be a string" });
    }
    if (!signature) {
      await session.abortTransaction();
      return res.status(400).json({ error: "Web3 digital signature is required" });
    }

    // M-15: Approving user must have at least one valid linked wallet before approving
    const approverWallets = [
      req.user.walletAddress,
      ...(Array.isArray(req.user.linkedWallets) ? req.user.linkedWallets : []),
    ]
      .filter((w) => isValidNonZeroAddress(w))
      .map((w) => ethers.getAddress(w));

    if (approverWallets.length === 0) {
      await session.abortTransaction();
      return res.status(400).json({
        error: "You must link a valid wallet address before approving or rejecting transactions.",
      });
    }

    const txn = await Transaction.findById(req.params.txId)
      .populate("organization")
      .session(session);
    if (!txn) {
      await session.abortTransaction();
      return res.status(404).json({ error: "Transaction not found" });
    }
    if (txn.status !== "pending_approval") {
      await session.abortTransaction();
      return res.status(400).json({ error: "Transaction is not pending approval" });
    }

    // BUG-1 / Phase 1 FIX: Verify BOTH actual org membership on txn.organization AND any claimed orgId
    const txnOrgId = (txn.organization._id || txn.organization).toString();
    const claimedOrgId = req.body.organizationId || req.query.orgId;
    if (claimedOrgId && txnOrgId !== claimedOrgId.toString()) {
      await session.abortTransaction();
      return res.status(403).json({ error: "Transaction does not belong to this organization" });
    }
    const actualRoleLevel = req.user.getRoleInOrg(txnOrgId);
    if (!req.user.isSuperAdmin && (actualRoleLevel === null || actualRoleLevel > 2)) {
      await session.abortTransaction();
      return res.status(403).json({ error: "Access denied. Requires role level 2 or above in this transaction's organization." });
    }

    // Maker-checker: the submitter of a transaction may NEVER approve their own request.
    if (action === "approved" && txn.submittedBy && txn.submittedBy.toString() === req.user._id.toString()) {
      await session.abortTransaction();
      return res.status(403).json({ error: "You cannot approve a transaction you submitted. Another approver must sign it." });
    }

    // H-02: Require a valid approvalDeadline and enforce expiration (never fabricate a different deadline at relay time)
    if (!Number.isSafeInteger(txn.approvalDeadline) || txn.approvalDeadline <= 0) {
      await session.abortTransaction();
      return res.status(400).json({
        error: "Transaction is missing a valid approvalDeadline and cannot be approved.",
      });
    }
    const isExpired = Math.floor(Date.now() / 1000) > txn.approvalDeadline;
    if (isExpired && action !== "rejected") {
      await session.abortTransaction();
      return res.status(400).json({ error: "Transaction approval window has expired." });
    }
    const isExpiredDismissal = isExpired && action === "rejected";

    // Prevent duplicate votes (within transaction lock), except allowing an officer
    // who already signed before expiry to dismiss an expired, un-approvable item.
    const existing = await Approval.findOne({
      transaction: txn._id,
      approver: req.user._id,
    }).session(session);
    if (existing && !isExpiredDismissal) {
      await session.abortTransaction();
      return res.status(400).json({ error: "You have already voted on this transaction" });
    }

    // M-14: Require integer minor-unit / wei amounts
    let canonicalAmountStr;
    let canonicalAmountWei;
    try {
      canonicalAmountStr = parsePositiveIntegerAmount(txn.amount, "amount");
      canonicalAmountWei = txn.amountWei
        ? parsePositiveIntegerAmount(txn.amountWei, "amountWei")
        : computeAmountWei(canonicalAmountStr);
    } catch (amtErr) {
      await session.abortTransaction();
      return res.status(400).json({ error: amtErr.message });
    }

    // M-15: Require a valid linked non-zero wallet on the transaction submitter; checksum-normalize
    let canonicalTo;
    try {
      const submitterId = txn.submittedBy?._id || txn.submittedBy;
      const submitter = submitterId
        ? await User.findById(submitterId).select("walletAddress").lean()
        : null;
      if (!submitter || !isValidNonZeroAddress(submitter.walletAddress)) {
        await session.abortTransaction();
        return res.status(400).json({
          error: "Transaction submitter must have a valid linked wallet address before approval.",
        });
      }
      canonicalTo = normalizeChecksumAddress(submitter.walletAddress, "submitterWallet");
    } catch (addrErr) {
      await session.abortTransaction();
      return res.status(400).json({ error: addrErr.message });
    }

    // H-01 / H-02 / M-14 / M-15: Verify EIP-712 Signature against canonical domain (chainId + verifyingContract)
    let recoveredAddress;
    try {
      const verifyingContract = resolveVerifyingContract(txn.organization?.contractAddress);
      const { domain, types, message } = buildApprovalTypedData({
        chainId: getChainId(),
        verifyingContract,
        action,
        txId: txn._id.toString(),
        amount: canonicalAmountStr,
        amountWei: canonicalAmountWei,
        description: txn.description || "",
        to: canonicalTo,
        deadline: txn.approvalDeadline,
      });

      recoveredAddress = ethers.getAddress(
        ethers.verifyTypedData(domain, types, message, signature)
      );

      if (!approverWallets.includes(recoveredAddress)) {
        await session.abortTransaction();
        return res.status(401).json({
          code: "SIGNATURE_MISMATCH",
          error: "Cryptographic signature verification failed. Wallet mismatch.",
        });
      }
    } catch (sigErr) {
      console.error("Signature verification error:", sigErr.message);
      await session.abortTransaction();
      return res.status(400).json({ error: "Invalid digital signature format or domain configuration." });
    }

    // Record approval within transaction (preserve prior vote record if same officer dismisses an expired item)
    let approvalRecord = existing || null;
    if (!existing) {
      const created = await Approval.create(
        [{
          transaction: txn._id,
          organization: txn.organization._id,
          approver: req.user._id,
          action,
          comment: comment || (isExpiredDismissal ? "Dismissed expired transaction" : undefined),
          walletAddress: recoveredAddress.toLowerCase(),
          digitalSignature: signature,
        }],
        { session }
      );
      approvalRecord = created && created[0] ? created[0] : null;
    }

    // Count approvals for this transaction (within lock)
    const approvalCount = await Approval.countDocuments({
      transaction: txn._id,
      action: "approved",
    }).session(session);

    txn.approvalCount = approvalCount;
    if (approvalRecord && !txn.approvals.includes(approvalRecord._id)) {
      txn.approvals.push(approvalRecord._id);
    }
    await txn.save({ session });

    const org = txn.organization;
    let relayPayload = null;

    if (action === "approved") {
      // Check if approval threshold is now met
      if (approvalCount >= org.requiredApprovals) {
        txn.status = "approved";
        // H-15: Do not blindly overwrite blockchainTxHash from client payload.
        if (blockchainTxHash && !txn.blockchainTxHash) {
          if (!TX_HASH_REGEX.test(String(blockchainTxHash))) {
            await session.abortTransaction();
            return res.status(400).json({ error: "Invalid blockchainTxHash format." });
          }
          const check = await verifyTxHashOnChain(blockchainTxHash, [
            org.contractAddress,
            process.env.CONTRACT_ADDRESS,
          ]);
          if (!check.valid) {
            await session.abortTransaction();
            return res.status(400).json({ error: check.reason || "Transaction hash failed on-chain verification." });
          }
          txn.blockchainTxHash = blockchainTxHash;
        }
        await txn.save({ session });

        // M-12 & C-03: Gather signatures inside the DB transaction, but DO NOT broadcast until AFTER commit.
        // Strictly disburse via ChainBudgetTreasury ONLY for non-escrow expense payouts (never income deposits).
        if (txn.type === "expense" && !txn.isEscrow && isValidNonZeroAddress(org.contractAddress) && !txn.executed) {
          const approvalsList = await Approval.find({
            transaction: txn._id,
            action: "approved",
          }).session(session);
          const signatures = approvalsList.map((a) => a.digitalSignature).filter(Boolean);
          if (signatures.length >= org.requiredApprovals) {
            relayPayload = {
              contractAddress: ethers.getAddress(org.contractAddress),
              action: "approved",
              txId: txn._id.toString(),
              amountStr: canonicalAmountStr,
              amountWei: canonicalAmountWei,
              description: txn.description || "",
              toAddress: canonicalTo,
              deadline: txn.approvalDeadline,
              signatures,
            };
          }
        }
      }
    } else if (action === "rejected") {
      if (isExpiredDismissal) {
        // Expired items can no longer be approved/relayed on-chain; a single officer's
        // signed dismissal cleanly clears the expired request from the pending queue.
        txn.status = "rejected";
        await txn.save({ session });
      } else {
        // BUG-3 FIX: Rejection also requires threshold (symmetric with approval)
        const rejectionCount = await Approval.countDocuments({
          transaction: txn._id,
          action: "rejected",
        }).session(session);
        if (rejectionCount >= org.requiredApprovals) {
          txn.status = "rejected";
          await txn.save({ session });
        }
      }
    }

    // Audit log (within transaction)
    const auditLogs = await AuditLog.create(
      [{
        organization: org._id,
        actor: req.user._id,
        actorWallet: recoveredAddress.toLowerCase(),
        action: `transaction.${action}`,
        targetType: "Transaction",
        targetId: txn._id,
        details: {
          action,
          approvalCount,
          comment: comment || (isExpiredDismissal ? "Dismissed expired transaction" : undefined),
          ...(isExpiredDismissal ? { expiredDismissal: true, approvalDeadline: txn.approvalDeadline } : {}),
        },
        blockchainTxHash: blockchainTxHash || txn.blockchainTxHash,
        onChainTxId: txn.onChainTxId,
      }],
      { session }
    );
    const createdAuditId = Array.isArray(auditLogs) && auditLogs[0] ? auditLogs[0]._id : null;

    // M-12: Commit MongoDB transaction FIRST so an on-chain transfer can never commit while DB rolls back
    await session.commitTransaction();
    committed = true;

    // ── Post-Commit Relayer Execution (M-12, H-01, M-13, H-17) ────────────────
    let relayerStatus = "not_applicable";
    let relayerError = null;
    if (relayPayload) {
      try {
        console.log(`[Relayer] Executing Gasless Transaction ${txn._id} post-commit...`);
        const relayResult = await relayTreasuryExecution({
          ...relayPayload,
          onBroadcast: async (txResponse) => {
            if (txResponse?.hash) {
              await Transaction.findByIdAndUpdate(txn._id, {
                blockchainPendingTxHash: txResponse.hash,
                isBlockchainPending: true,
                lastSyncAttemptAt: new Date(),
              });
            }
          },
        });

        txn.blockchainTxHash = relayResult.blockchainTxHash;
        txn.executed = true;
        txn.isRecordedOnChain = true;
        txn.isBlockchainPending = false;
        txn.blockchainPendingTxHash = undefined;
        txn.syncLastError = undefined;
        await Transaction.findByIdAndUpdate(txn._id, {
          blockchainTxHash: relayResult.blockchainTxHash,
          executed: true,
          isRecordedOnChain: true,
          isBlockchainPending: false,
          $unset: { blockchainPendingTxHash: 1, syncLastError: 1 },
        });
        if (createdAuditId) {
          await AuditLog.findByIdAndUpdate(createdAuditId, {
            blockchainTxHash: relayResult.blockchainTxHash,
          }).catch(() => {});
        }
        relayerStatus = "executed";
      } catch (relayerErr) {
        console.error("[Relayer] Gasless execution failed:", relayerErr.message);
        relayerStatus = "failed";
        relayerError = relayerErr.message || "On-chain relayer execution failed";
        await Transaction.findByIdAndUpdate(txn._id, {
          $inc: { syncAttempts: 1 },
          syncLastError: String(relayerError).slice(0, 500),
          lastSyncAttemptAt: new Date(),
        }).catch(() => {});
      }
    }

    // Emit socket event — scoped to the org room so only members receive it
    const io = req.app.get("io");
    if (io) {
      io.to(`org:${org._id}`).emit("transaction_updated", { orgId: org._id });
    }

    // ── In-App Notifications (Persisted to MongoDB) ───────────────────────────
    try {
      const Notification = require("../models/Notification");
      const notifTitle = isExpiredDismissal
        ? "Expired Request Dismissed"
        : txn.status === "approved"
          ? "Transaction Approved"
          : txn.status === "rejected"
            ? "Transaction Rejected"
            : "Approval Granted";
      const notifMessage = isExpiredDismissal
        ? `${req.user.displayName || "An Executive"} dismissed expired request "${txn.description.slice(0, 40)}" for ₱${txn.amount.toLocaleString()}.`
        : `${req.user.displayName || "An Executive"} ${action} request "${txn.description.slice(0, 40)}" for ₱${txn.amount.toLocaleString()}.`;
      const newNotif = await Notification.create({
        organization: org._id,
        title: notifTitle,
        message: notifMessage,
        type: txn.status === "approved" ? "success" : txn.status === "rejected" ? "error" : "info",
        targetId: txn._id,
        targetType: "Transaction",
        readBy: [req.user.id],
      });

      if (io) {
        io.to(`org:${org._id}`).emit("new_notification", {
          orgId: org._id,
          id: newNotif._id,
          title: notifTitle,
          message: notifMessage,
          type: newNotif.type,
          timestamp: newNotif.createdAt,
        });
      }
    } catch (notifErr) {
      console.warn("[approvals] In-app notification creation warning:", notifErr.message);
    }

    // ── Push Notifications ────────────────────────────────────────────────────
    try {
      const actorId = (req.user._id || req.user.id).toString();
      if (txn.submittedBy && (txn.status === "approved" || txn.status === "rejected")) {
        const submitterId = txn.submittedBy.toString();
        if (submitterId !== actorId) {
          const notifTitle = isExpiredDismissal
            ? "Expired Request Dismissed"
            : txn.status === "approved"
              ? "Transaction Approved"
              : "Transaction Rejected";
          const notifBody = isExpiredDismissal
            ? `Your expired ₱${Number(txn.amount).toLocaleString()} request for "${txn.description.slice(0, 40)}" was dismissed.`
            : `Your ₱${Number(txn.amount).toLocaleString()} request for "${txn.description.slice(0, 40)}" was ${txn.status}.`;
          sendPushNotifications(
            [submitterId],
            notifTitle,
            notifBody,
            {
              txId: txn._id.toString(),
              orgId: org._id.toString(),
              screen: "TransactionDetail",
              channelId: "chainbudget-approvals",
              category: "transactions",
            }
          );
        }
      } else if (txn.status === "pending_approval" && action === "approved") {
        // Multi-sig partial approval (e.g. 1 of 2): alert remaining co-approvers who haven't signed yet
        const [approvers, existingApprovals] = await Promise.all([
          User.find({
            memberships: {
              $elemMatch: { organization: org._id, roleLevel: { $lte: 2 }, isActive: true },
            },
          }).select("_id").lean(),
          Approval.find({ transaction: txn._id, action: "approved" }).select("approver").lean(),
        ]);
        const signedSet = new Set(existingApprovals.map((a) => String(a.approver)));
        signedSet.add(actorId);
        if (txn.submittedBy) signedSet.add(txn.submittedBy.toString());

        const remainingApproverIds = approvers
          .map((u) => u._id.toString())
          .filter((id) => !signedSet.has(id));

        if (remainingApproverIds.length > 0) {
          sendPushNotifications(
            remainingApproverIds,
            "Co-Signature Needed",
            `${req.user.displayName || "An officer"} signed "${txn.description.slice(0, 35)}" (₱${Number(txn.amount).toLocaleString()}). Your approval is needed to finalize.`,
            {
              txId: txn._id.toString(),
              orgId: org._id.toString(),
              screen: "Approvals",
              channelId: "chainbudget-approvals",
              category: "approvals",
            }
          );
        }
      }
    } catch (pushErr) {
      console.warn("[approvals] Push notification warning:", pushErr.message);
    }

    // H-01: Surface relayer failure explicitly to the caller instead of returning silent 200
    if (relayerStatus === "failed") {
      return res.status(502).json({
        error: `Approval saved, but on-chain treasury execution failed: ${relayerError}`,
        relayerError,
        relayerStatus,
        approval: approvalRecord,
        transaction: txn,
      });
    }

    res.json({
      approval: approvalRecord,
      transaction: txn,
      relayerStatus,
      ...(isExpiredDismissal ? { expiredDismissal: true } : {}),
      ...(txn.blockchainTxHash ? { blockchainTxHash: txn.blockchainTxHash } : {}),
    });
  } catch (err) {
    if (!committed) {
      await session.abortTransaction();
    }
    console.error("Approval error:", err.message);
    res.status(500).json({ error: err.message });
  } finally {
    session.endSession();
  }
});

/// GET /api/approvals/:txId — Get approvals for a transaction
router.get("/:txId", authenticate, async (req, res) => {
  try {
    const txn = await Transaction.findById(req.params.txId);
    if (!txn) {
      return res.status(404).json({ error: "Transaction not found" });
    }

    // B-7 & P1-12 FIX: User must be an active member of the transaction's organization or SuperAdmin
    // and respect role visibility rules (Level 3/4 cannot inspect pending/rejected drafts of others).
    const roleLevel = req.user.getRoleInOrg(txn.organization);
    if (!req.user.isSuperAdmin && roleLevel === null) {
      return res.status(403).json({ error: "Access denied. You are not a member of this organization." });
    }
    const isSubmitter = txn.submittedBy && txn.submittedBy.toString() === req.user._id.toString();
    if (!req.user.isSuperAdmin && roleLevel >= 3 && txn.status !== "approved" && !(roleLevel === 3 && isSubmitter)) {
      return res.status(403).json({ error: "Access denied. Only officers can inspect pending or rejected approval records." });
    }

    const selectFields = (!req.user.isSuperAdmin && roleLevel >= 3) ? "-digitalSignature" : "";
    const approvals = await Approval.find({ transaction: req.params.txId })
      .select(selectFields)
      .populate("approver", "walletAddress displayName");
    res.json(approvals);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/// PATCH /api/approvals/:txId/hash — Update blockchain hash after MetaMask confirmation
router.patch("/:txId/hash", authenticate, async (req, res) => {
  try {
    const { blockchainTxHash } = req.body;
    if (!blockchainTxHash || typeof blockchainTxHash !== "string") {
      return res.status(400).json({ error: "blockchainTxHash is required" });
    }
    if (!TX_HASH_REGEX.test(blockchainTxHash)) {
      return res.status(400).json({ error: "Invalid blockchainTxHash format. Expected 0x followed by 64 hex characters." });
    }

    const txn = await Transaction.findById(req.params.txId).populate("organization", "contractAddress");
    if (!txn) return res.status(404).json({ error: "Transaction not found" });

    // Authorization check (M-4): User must have role level <= 2 in the org
    const orgId = txn.organization?._id || txn.organization;
    const roleLevel = req.user.getRoleInOrg(orgId);
    if (!req.user.isSuperAdmin && (roleLevel === null || roleLevel > 2)) {
      return res.status(403).json({ error: "Access denied. Requires role level 2 or above." });
    }

    // H-15: Restrict hash recording to executed, approved transactions and disallow overwriting
    if (txn.status !== "approved" || !txn.executed) {
      return res.status(409).json({
        error: "Blockchain hash can only be recorded for approved, executed transactions.",
      });
    }
    if (txn.blockchainTxHash && txn.blockchainTxHash.toLowerCase() !== blockchainTxHash.toLowerCase()) {
      return res.status(409).json({
        error: "Transaction already has a verified blockchain hash and cannot be overwritten.",
      });
    }

    // H-15: Verify transaction receipt on-chain before persisting
    let verification;
    try {
      verification = await verifyTxHashOnChain(blockchainTxHash, [
        txn.organization?.contractAddress,
        process.env.CONTRACT_ADDRESS,
      ]);
    } catch (rpcErr) {
      return res.status(502).json({
        error: `Failed to verify transaction hash on-chain: ${rpcErr.message}`,
      });
    }
    if (!verification.valid) {
      return res.status(400).json({
        error: verification.reason || "Blockchain transaction hash could not be verified on-chain.",
      });
    }

    // Update the blockchain hash on the transaction
    txn.blockchainTxHash = blockchainTxHash;
    txn.isRecordedOnChain = true;
    await txn.save();

    // Also update the approval record
    await Approval.findOneAndUpdate(
      { transaction: txn._id, approver: req.user._id },
      { blockchainTxHash }
    );

    res.json({ success: true, transaction: txn });
  } catch (err) {
    console.error("Hash update error:", err.message);
    res.status(500).json({ error: err.message });
  }
});

router._setTxVerifier = (fn) => {
  verifyTxHashOnChain = typeof fn === "function" ? fn : defaultVerifyTxHashOnChain;
};

router._setRelayerExecutor = (fn) => {
  relayTreasuryExecution = typeof fn === "function" ? fn : defaultRelayTreasuryExecution;
};

// Export APPROVAL_TYPES reference for diagnostics/tests
router.APPROVAL_TYPES = APPROVAL_TYPES;

module.exports = router;
