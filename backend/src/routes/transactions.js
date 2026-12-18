const express = require("express");
const router = express.Router();
const Transaction = require("../models/Transaction");
const Organization = require("../models/Organization");
const Budget = require("../models/Budget");
const mongoose = require("mongoose");
const AuditLog = require("../models/AuditLog");
const User = require("../models/User");
const Notification = require("../models/Notification");
const {
  buildTransactionPayload,
  reconcilePendingTxReceipt,
  recordTransactionOnChain,
  releaseEscrowOnChain,
} = require("../services/blockchain");
const { authenticate, requireRole } = require("../middleware/auth");
const { requireVerifiedOrg } = require("../middleware/orgVerification");
const { requireIdempotency } = require("../middleware/idempotency");
const { sendEmail, escapeHtml } = require("../services/email");
const { ethers } = require("ethers");
const { sendPushNotifications } = require("./users");
const { isSafeDocumentUrl } = require("../utils/urlValidation");
const { withBudgetLock } = require("../utils/budgetLock");
const {
  computeAmountWei,
  isValidNonZeroAddress,
  normalizeChecksumAddress,
  parsePositiveIntegerAmount,
} = require("../utils/eip712");

/// POST /api/transactions — Create a new transaction (Level 2+) or Request (Level 3)
router.post("/", authenticate, requireRole(3), requireIdempotency, requireVerifiedOrg, async (req, res) => {
  try {
    const {
      organizationId,
      type,
      amount,
      description,
      category,
      referenceNumber,
      budgetCategory,
      notes,
      documentHash,
      urgency,
      isEscrow,
      documentUrl,
    } = req.body;

    // Input validation
    if (!organizationId || typeof organizationId !== "string") {
      return res.status(400).json({ error: "organizationId is required and must be a string" });
    }
    if (!type || !["income", "expense"].includes(type)) {
      return res.status(400).json({ error: "type must be 'income' or 'expense'" });
    }
    // M-14: Reject non-integer amounts at the API boundary so uint256 and EIP-712 encoding never break
    const MIN_AMOUNT = 1;
    if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < MIN_AMOUNT) {
      return res.status(400).json({
        error: `amount must be a positive whole-number integer of at least ${MIN_AMOUNT}`,
      });
    }
    if (!description || typeof description !== "string" || description.trim().length === 0) {
      return res.status(400).json({ error: "description is required and must be non-empty" });
    }
    // M-04: Expenses must specify a non-empty budget category so budget caps cannot be bypassed
    if (type === "expense" && (typeof category !== "string" || category.trim().length === 0)) {
      return res.status(400).json({ error: "category is required for expense transactions" });
    }
    // H-11: Validate documentUrl scheme on create (rejects javascript:, data:text/html, SVG, etc.)
    if (documentUrl !== undefined && documentUrl !== null && documentUrl !== "") {
      if (!isSafeDocumentUrl(documentUrl)) {
        return res.status(400).json({
          error: "documentUrl must use https://, /uploads/, or a safe raster image data URL.",
        });
      }
    }

    const org = await Organization.findById(organizationId);
    if (!org) return res.status(404).json({ error: "Organization not found" });
    if (!org.isActive) {
      return res.status(400).json({ error: "Organization is inactive" });
    }

    const isHighValue = amount >= org.highValueThreshold;

    // Determine status based on role
    const roleLevel = req.user.getRoleInOrg(organizationId);
    const isRequest = roleLevel === 3;

    // M-04: Apply maker-checker to ALL expenses (no silent auto-approval for Level 1/2 expenses)
    let initialStatus;
    if (isRequest) {
      initialStatus = "requested";
    } else if (type === "expense") {
      initialStatus = "pending_approval";
    } else {
      initialStatus = isHighValue ? "pending_approval" : "approved";
    }

    const approvalDeadline = Math.floor(Date.now() / 1000) + 7 * 24 * 3600;
    const amountWei = computeAmountWei(amount);

    const buildAndSaveTxn = async () => {
      const created = new Transaction({
        organization: organizationId,
        submittedBy: req.user._id,
        type,
        amount,
        amountWei,
        description: description.trim(),
        category: category ? category.trim() : undefined,
        referenceNumber: referenceNumber ? referenceNumber.trim() : undefined,
        budgetCategory: budgetCategory ? budgetCategory.trim() : undefined,
        notes: notes ? notes.trim() : undefined,
        documentUrl: documentUrl || undefined,
        documentHash: documentHash || undefined,
        isHighValue,
        isEscrow: isEscrow === true,
        escrowStatus: "none",
        status: initialStatus,
        approvalDeadline,
        urgency: urgency && urgency === "urgent" ? "urgent" : "normal",
      });
      await created.save();
      return created;
    };

    let txn;
    if (type === "expense") {
      // M-04: Serialize budget check + insert per (organizationId, normalizedCategory)
      // so concurrent requests cannot race past the allocated budget cap.
      const trimmedCategory = category.trim();
      const normalizedCategory = trimmedCategory.toLowerCase();
      const escapedCategory = trimmedCategory.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const redisService = req.app?.get?.("redisService");
      const redisClient = redisService?.getClient?.() || null;

      const lockOutcome = await withBudgetLock(
        organizationId,
        normalizedCategory,
        async () => {
          const budget = await Budget.findOne({
            organization: organizationId,
            $or: [
              { name: trimmedCategory },
              { name: normalizedCategory },
              { name: { $regex: new RegExp(`^${escapedCategory}$`, "i") } },
            ],
          });

          if (!budget) {
            return {
              errorStatus: 400,
              error: `Budget category '${trimmedCategory}' not found. Please create it in the Budget tab first.`,
            };
          }

          const spendingAgg = await Transaction.aggregate([
            {
              $match: {
                organization: new mongoose.Types.ObjectId(organizationId),
                type: "expense",
                status: { $in: ["approved", "pending_approval", "requested"] },
                category: { $regex: new RegExp(`^${escapedCategory}$`, "i") },
              },
            },
            {
              $group: {
                _id: null,
                totalSpent: { $sum: "$amount" },
              },
            },
          ]);
          const spentSoFar = spendingAgg.length > 0 ? spendingAgg[0].totalSpent : 0;

          if (amount + spentSoFar > budget.allocated) {
            return {
              errorStatus: 400,
              error: `Transaction exceeds remaining budget allocation. Allocated: ₱${budget.allocated.toLocaleString()}, Spent/Pending: ₱${spentSoFar.toLocaleString()}, Requested: ₱${amount.toLocaleString()}.`,
            };
          }

          const saved = await buildAndSaveTxn();
          return { txn: saved };
        },
        { redisClient }
      );

      if (lockOutcome.errorStatus) {
        return res.status(lockOutcome.errorStatus).json({ error: lockOutcome.error });
      }
      txn = lockOutcome.txn;
    } else {
      txn = await buildAndSaveTxn();
    }

    let blockchainResult = null;
    
    // Only record on blockchain if it's NOT a level 3 request and submitter has a valid non-zero wallet
    if (!isRequest && isValidNonZeroAddress(req.user.walletAddress)) {
      try {
        const checksumWallet = normalizeChecksumAddress(req.user.walletAddress, "walletAddress");
        const payload = buildTransactionPayload(txn, checksumWallet);

        blockchainResult = await recordTransactionOnChain(
          payload,
          amount,
          checksumWallet,
          isHighValue,
          isEscrow === true,
          {
            // H-17: Persist pending hash + dataHash BEFORE waiting for receipt
            onBroadcast: async ({ txHash, dataHash }) => {
              txn.dataHash = dataHash;
              txn.blockchainPendingTxHash = txHash;
              txn.isBlockchainPending = true;
              txn.lastSyncAttemptAt = new Date();
              await txn.save();
            },
          }
        );

        if (blockchainResult && !blockchainResult.skipped) {
          txn.onChainTxId = blockchainResult.onChainTxId;
          txn.blockchainTxHash = blockchainResult.blockchainTxHash;
          txn.dataHash = blockchainResult.dataHash;
          txn.isRecordedOnChain = true;
          txn.isBlockchainPending = false;
          txn.blockchainPendingTxHash = undefined;
          txn.syncLastError = undefined;
          await txn.save();
        }
      } catch (blockchainError) {
        console.error("Blockchain recording failed:", blockchainError.message);
        txn.syncAttempts = (txn.syncAttempts || 0) + 1;
        txn.syncLastError = String(blockchainError.message || blockchainError).slice(0, 500);
        txn.lastSyncAttemptAt = new Date();
        await txn.save().catch(() => {});
      }
    }

    if (!isRequest) {

      // Send Email to Level 1 Approvers if high value transaction
      if (isHighValue) {
        try {
          const level1Users = await User.find({
            "memberships": {
              $elemMatch: { organization: organizationId, roleLevel: 1, isActive: true }
            },
            email: { $exists: true, $ne: "" }
          });
          const emails = level1Users.map(u => u.email);
          if (emails.length > 0) {
            sendEmail(
              emails.join(","),
              "Action Required: High-Value Transaction Pending Approval",
              `
              <div style="font-family: sans-serif; padding: 20px;">
                <h2 style="color: #4F46E5;">High-Value Transaction Alert</h2>
                <p>A new transaction requires your executive approval.</p>
                <table style="width: 100%; max-width: 400px; border-collapse: collapse; margin-bottom: 20px;">
                  <tr><td style="padding: 8px; border-bottom: 1px solid #eee;"><strong>Amount:</strong></td><td style="padding: 8px; border-bottom: 1px solid #eee;">₱${amount.toLocaleString()}</td></tr>
                  <tr><td style="padding: 8px; border-bottom: 1px solid #eee;"><strong>Description:</strong></td><td style="padding: 8px; border-bottom: 1px solid #eee;">${escapeHtml(description)}</td></tr>
                  <tr><td style="padding: 8px; border-bottom: 1px solid #eee;"><strong>Requested By:</strong></td><td style="padding: 8px; border-bottom: 1px solid #eee;">${escapeHtml(req.user.displayName)}</td></tr>
                </table>
                <a href="${(process.env.WEB_APP_URL || process.env.FRONTEND_URL || 'https://www.chainbudget.cc').replace(/\/+$/, '')}/dashboard/approvals" style="display: inline-block; padding: 12px 24px; background-color: #4F46E5; color: white; text-decoration: none; border-radius: 8px; font-weight: bold;">Review in ChainBudget</a>
              </div>
              `
            ).catch(console.error); // don't block
          }
        } catch (emailErr) {
          console.error("Email sending error:", emailErr);
        }
      }
    }

    // Audit log
    await AuditLog.create({
      organization: organizationId,
      actor: req.user._id,
      actorWallet: req.user.walletAddress,
      action: "transaction.created",
      targetType: "Transaction",
      targetId: txn._id,
      details: { amount, type, isHighValue },
      blockchainTxHash: blockchainResult?.blockchainTxHash,
      onChainTxId: blockchainResult?.onChainTxId,
    });

    // Save and Emit Notification
    const notifTitle = isRequest ? (urgency === "urgent" ? "Urgent Request" : "Budget Request") : "New Transaction";
    const notifMessage = isRequest 
      ? `${req.user.displayName || 'A member'} requested ₱${amount.toLocaleString()} for ${description.substring(0,30)}...`
      : `A new transaction of ₱${amount.toLocaleString()} was created.`;
    const notifType = (isRequest || urgency === "urgent") ? "urgent" : "blockchain";

    const newNotif = await Notification.create({
      organization: organizationId,
      title: notifTitle,
      message: notifMessage,
      type: notifType,
      readBy: []
    });

    const io = req.app.get("io");
    if (io) {
      // Scope events to the organization's room — only members in this org
      // receive this broadcast. io.emit() would leak events cross-org.
      io.to(`org:${organizationId}`).emit("transaction_updated", { orgId: organizationId });
      io.to(`org:${organizationId}`).emit("new_notification", {
        orgId: organizationId,
        id: newNotif._id,
        title: notifTitle,
        message: notifMessage,
        type: notifType,
        timestamp: newNotif.createdAt
      });
    }

    // ── Push Notifications for Organization Activity ──────────────────────────
    // Fire-and-forget — never delays the HTTP response.
    // 1. Both "pending_approval" (multi-sig) AND "requested" (Level 3 member fund requests)
    //    alert Level 1 & 2 approvers so they can review immediately.
    // 2. Auto-approved transactions alert other active organization members.
    try {
      const actorId = (req.user._id || req.user.id).toString();
      if (txn.status === "pending_approval" || txn.status === "requested") {
        const approvers = await User.find({
          memberships: {
            $elemMatch: { organization: organizationId, roleLevel: { $lte: 2 }, isActive: true },
          },
        }).select("_id").lean();
        const approverIds = approvers
          .map((u) => u._id.toString())
          .filter((id) => id !== actorId);

        if (approverIds.length > 0) {
          const pushTitle =
            txn.status === "requested"
              ? urgency === "urgent"
                ? "Urgent Fund Request"
                : "New Fund Request"
              : urgency === "urgent"
                ? "Urgent Approval Needed"
                : "New Approval Request";
          sendPushNotifications(
            approverIds,
            pushTitle,
            `${req.user.displayName || "A member"} submitted a ₱${Number(txn.amount).toLocaleString()} request: "${txn.description.slice(0, 40)}"`,
            {
              txId: txn._id.toString(),
              orgId: organizationId.toString(),
              screen: "Approvals",
              channelId: "chainbudget-approvals",
              category: "approvals",
            }
          );
        }
      } else if (txn.status === "approved") {
        const members = await User.find({
          memberships: {
            $elemMatch: { organization: organizationId, isActive: true },
          },
        }).select("_id").lean();
        const memberIds = members
          .map((u) => u._id.toString())
          .filter((id) => id !== actorId);

        if (memberIds.length > 0) {
          const verb = txn.type === "income" ? "recorded income of" : "recorded an expense of";
          sendPushNotifications(
            memberIds,
            txn.type === "income" ? "New Organization Income" : "New Expense Recorded",
            `${req.user.displayName || "An officer"} ${verb} ₱${Number(txn.amount).toLocaleString()}: "${txn.description.slice(0, 40)}"`,
            {
              txId: txn._id.toString(),
              orgId: organizationId.toString(),
              screen: "TransactionDetail",
              channelId: "chainbudget-default",
              category: "transactions",
            }
          );
        }
      }
    } catch (pushErr) {
      console.warn("[Push] Could not notify organization members:", pushErr.message);
    }

    res.status(201).json({ transaction: txn, blockchain: blockchainResult });
  } catch (err) {
    console.error("Transaction creation error:", err.message);
    res.status(500).json({ error: process.env.NODE_ENV === 'production' ? 'Internal Server Error' : err.message });
  }
});

// GET /api/transactions/pending-count?orgId=xxx
router.get("/pending-count", authenticate, async (req, res) => {
  try {
    const { orgId } = req.query;
    if (!orgId) return res.status(400).json({ error: "orgId required" });

    if (!mongoose.Types.ObjectId.isValid(orgId)) {
      return res.status(400).json({ error: "Invalid orgId" });
    }

    // L-51: Explicitly reject non-members (roleLevel === null; in JS `null > 2` is false)
    const roleLevel = req.user.getRoleInOrg(orgId);
    if (!req.user.isSuperAdmin && roleLevel === null) {
      return res.status(403).json({ error: "Access denied. You are not a member of this organization." });
    }

    // Only Level 1 & Level 2 can approve/reject
    if (!req.user.isSuperAdmin && roleLevel > 2) {
      return res.json({ count: 0 }); // They don't have pending actions
    }

    // Count both requested and pending_approval
    const count = await Transaction.countDocuments({
      organization: new mongoose.Types.ObjectId(orgId),
      status: { $in: ["requested", "pending_approval"] }
    });

    res.json({ count });
  } catch (err) {
    console.error("Failed to fetch pending count:", err);
    res.status(500).json({ error: "Server error" });
  }
});

/// GET /api/transactions?orgId=xxx — List transactions for an org
router.get("/", authenticate, async (req, res) => {
  try {
    const { orgId, status, type, page = 1, limit = 20, range, startDate, endDate } = req.query;
    if (!orgId) return res.status(400).json({ error: "orgId required" });

    const mongoose = require("mongoose");

    // Validate orgId format before creating ObjectId
    if (!mongoose.Types.ObjectId.isValid(orgId)) {
      return res.status(400).json({ error: "Invalid orgId" });
    }

    // MED-3 FIX: Cap limit to prevent a client from passing ?limit=999999 and
    // dumping the entire transaction table in one request (memory/DoS risk).
    const safeLimit = Math.min(Math.max(1, Number(limit) || 20), 100);

    const orgObjectId = new mongoose.Types.ObjectId(orgId);
    const filter = { organization: orgObjectId };
    if (type) filter.type = type;

    // Date range filter
    if (range && range !== "all") {
      const now = new Date();
      let since = new Date();
      if (range === "24h" || range === "today") since.setDate(now.getDate() - 1);
      else if (range === "7d") since.setDate(now.getDate() - 7);
      else if (range === "30d" || range === "1month") since.setDate(now.getDate() - 30);
      else if (range === "90d" || range === "3months") since.setDate(now.getDate() - 90);
      else if (range === "6months") since.setMonth(now.getMonth() - 6);
      else if (range === "1year") since.setFullYear(now.getFullYear() - 1);
      filter.createdAt = { $gte: since };
    } else if (startDate || endDate) {
      filter.createdAt = {};
      if (startDate) filter.createdAt.$gte = new Date(startDate);
      if (endDate) filter.createdAt.$lte = new Date(endDate);
    }

    // Security filters based on Role Level
    const roleLevel = req.user.getRoleInOrg(orgId);
    if (!req.user.isSuperAdmin) {
      if (!roleLevel) {
        return res.status(403).json({ error: "You are not a member of this organization." });
      }
      if (roleLevel === 4) {
        // Level 4 (Public Viewers) ONLY see approved transactions
        filter.status = "approved";
      } else if (roleLevel === 3) {
        // Level 3 can see approved and ONLY their own requested transactions
        if (status) {
          if (["approved", "requested"].includes(status)) {
            filter.status = status;
            if (status === "requested") {
              filter.submittedBy = req.user._id;
            }
          } else {
            filter.status = "unauthorized_status";
          }
        } else {
          filter.$or = [
            { status: "approved" },
            { status: "requested", submittedBy: req.user._id },
          ];
        }
      } else {
        // Admins (Level 1 & 2) can filter by any status
        if (status) filter.status = status;
      }
    } else {
      // SuperAdmins can filter by any status
      if (status) filter.status = status;
    }

    const safePage = Math.max(1, parseInt(page, 10) || 1);
    const skip = (safePage - 1) * safeLimit;

    // Aggregate to include approvalCount and organization data in one query
    const [transactions, total] = await Promise.all([
      Transaction.aggregate([
        { $match: filter },
        { $sort: { createdAt: -1 } },
        { $skip: skip },
        { $limit: safeLimit },
        // Join submittedBy user
        {
          $lookup: {
            from: "users",
            localField: "submittedBy",
            foreignField: "_id",
            as: "submittedByArr",
          },
        },
        {
          $addFields: {
            submittedBy: {
              $let: {
                vars: { u: { $arrayElemAt: ["$submittedByArr", 0] } },
                in: { _id: "$$u._id", walletAddress: "$$u.walletAddress", displayName: "$$u.displayName" },
              },
            },
          },
        },
        { $project: { submittedByArr: 0 } },
        // Join organization (for threshold info)
        {
          $lookup: {
            from: "organizations",
            localField: "organization",
            foreignField: "_id",
            as: "organizationArr",
          },
        },
        {
          $addFields: {
            organization: {
              $let: {
                vars: { o: { $arrayElemAt: ["$organizationArr", 0] } },
                in: {
                  _id: "$$o._id",
                  name: "$$o.name",
                  highValueThreshold: "$$o.highValueThreshold",
                  requiredApprovals: "$$o.requiredApprovals",
                  contractAddress: "$$o.contractAddress",
                },
              },
            },
          },
        },
        { $project: { organizationArr: 0 } },
        // Fetch the "approved" approvals and their approver details
        {
          $lookup: {
            from: "approvals",
            let: { txId: "$_id" },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $and: [
                      { $eq: ["$transaction", "$$txId"] },
                      { $eq: ["$action", "approved"] },
                    ],
                  },
                },
              },
              {
                $lookup: {
                  from: "users",
                  localField: "approver",
                  foreignField: "_id",
                  as: "approverUser"
                }
              },
              {
                $project: {
                  _id: "$approver",
                  walletAddress: { $arrayElemAt: ["$approverUser.walletAddress", 0] },
                  displayName: { $arrayElemAt: ["$approverUser.displayName", 0] },
                  memberships: {
                    $filter: {
                      input: { $ifNull: [{ $arrayElemAt: ["$approverUser.memberships", 0] }, []] },
                      as: "m",
                      cond: { $eq: ["$$m.organization", orgObjectId] }
                    }
                  }
                }
              }
            ],
            as: "approvedBy",
          },
        },
        {
          $addFields: {
            approvalCount: { $size: "$approvedBy" },
            hasVoted: {
              $in: [
                new mongoose.Types.ObjectId(req.user._id),
                "$approvedBy._id"
              ]
            }
          },
        },
      ]),
      Transaction.countDocuments(filter),
    ]);

    // Ensure legacy transactions without persisted amountWei expose the exact canonical
    // amountWei used by POST /api/approvals/:txId (PHP_TO_WEI_RATE) so EIP-712 signatures match.
    const normalizedTransactions = transactions.map((t) => {
      if ((!t.amountWei || String(t.amountWei).trim() === "") && Number.isSafeInteger(t.amount) && t.amount > 0) {
        return { ...t, amountWei: computeAmountWei(t.amount) };
      }
      return t;
    });

    res.json({ transactions: normalizedTransactions, total, page: Number(page), limit: safeLimit });
  } catch (err) {
    console.error("GET /transactions error:", err.message);
    res.status(500).json({ error: process.env.NODE_ENV === 'production' ? 'Internal Server Error' : err.message });
  }
});

/// PATCH /api/transactions/:id/process-request — Approve/Reject Level 3 Request
router.patch("/:id/process-request", authenticate, async (req, res) => {
  try {
    const { action } = req.body; // 'approve' or 'reject'
    if (!["approve", "reject"].includes(action)) {
      return res.status(400).json({ error: "Action must be 'approve' or 'reject'" });
    }

    const txn = await Transaction.findById(req.params.id).populate("organization");
    if (!txn) return res.status(404).json({ error: "Transaction not found" });

    if (txn.status !== "requested") {
      return res.status(400).json({ error: "Transaction is not in requested state" });
    }

    const orgId = txn.organization._id.toString();
    const userRole = req.user.getRoleInOrg(orgId);
    if (!req.user.isSuperAdmin && (!userRole || userRole > 2)) {
      return res.status(403).json({ error: "Insufficient permissions to process request" });
    }

    // Maker-checker (API-01): Prevent an executive/finance officer from approving their own request
    if (
      action === "approve" &&
      !req.user.isSuperAdmin &&
      txn.submittedBy &&
      txn.submittedBy.toString() === req.user._id.toString()
    ) {
      return res.status(403).json({ error: "Maker-checker violation: You cannot approve a request you submitted." });
    }

    if (action === "reject") {
      const rejectedTxn = await Transaction.findOneAndUpdate(
        { _id: req.params.id, status: "requested" },
        { $set: { status: "rejected" } },
        { new: true }
      );
      if (!rejectedTxn) {
        return res.status(409).json({ error: "Transaction request has already been processed by a concurrent request" });
      }

      await AuditLog.create({
        organization: orgId,
        actor: req.user._id,
        actorWallet: req.user.walletAddress,
        action: "transaction.request_rejected",
        targetType: "Transaction",
        targetId: rejectedTxn._id,
        details: { reason: "Rejected by admin" }
      });

      return res.json({ transaction: rejectedTxn, message: "Request rejected" });
    }

    // Process Approval (atomic CAS on status: "requested" before on-chain broadcast)
    const org = txn.organization;
    const isHighValue = txn.amount >= org.highValueThreshold;
    const nextStatus = isHighValue ? "pending_approval" : "approved";
    const updateFields = {
      isHighValue,
      status: nextStatus,
      approvalDeadline: txn.approvalDeadline || Math.floor(Date.now() / 1000) + 7 * 24 * 3600,
    };
    if (!txn.amountWei && Number.isSafeInteger(txn.amount) && txn.amount > 0) {
      updateFields.amountWei = computeAmountWei(txn.amount);
    }

    const updatedTxn = await Transaction.findOneAndUpdate(
      { _id: req.params.id, status: "requested" },
      { $set: updateFields },
      { new: true }
    );
    if (!updatedTxn) {
      return res.status(409).json({
        error: "Transaction request has already been processed by a concurrent request",
      });
    }

    // Now record on blockchain if requester has a valid non-zero linked wallet
    let blockchainResult = null;
    try {
      const requester = await User.findById(updatedTxn.submittedBy);
      const rawWallet = requester ? requester.walletAddress : "";
      if (isValidNonZeroAddress(rawWallet)) {
        const toAddress = normalizeChecksumAddress(rawWallet, "requesterWallet");
        const integerAmount = parsePositiveIntegerAmount(updatedTxn.amount, "amount");
        const payload = buildTransactionPayload(updatedTxn, toAddress);

        blockchainResult = await recordTransactionOnChain(
          payload,
          integerAmount,
          toAddress,
          isHighValue,
          updatedTxn.isEscrow === true,
          {
            onBroadcast: async ({ txHash, dataHash }) => {
              updatedTxn.dataHash = dataHash;
              updatedTxn.blockchainPendingTxHash = txHash;
              updatedTxn.isBlockchainPending = true;
              updatedTxn.lastSyncAttemptAt = new Date();
              await updatedTxn.save();
            },
          }
        );

        if (blockchainResult && !blockchainResult.skipped) {
          updatedTxn.onChainTxId = blockchainResult.onChainTxId;
          updatedTxn.blockchainTxHash = blockchainResult.blockchainTxHash;
          updatedTxn.dataHash = blockchainResult.dataHash;
          updatedTxn.isRecordedOnChain = true;
          updatedTxn.isBlockchainPending = false;
          updatedTxn.blockchainPendingTxHash = undefined;
          updatedTxn.syncLastError = undefined;
          await updatedTxn.save();
        }
      }
    } catch (blockchainError) {
      console.error("Blockchain recording failed for request:", blockchainError.message);
      updatedTxn.syncAttempts = (updatedTxn.syncAttempts || 0) + 1;
      updatedTxn.syncLastError = String(blockchainError.message || blockchainError).slice(0, 500);
      updatedTxn.lastSyncAttemptAt = new Date();
      await updatedTxn.save().catch(() => {});
    }

    await AuditLog.create({
      organization: orgId,
      actor: req.user._id,
      actorWallet: req.user.walletAddress,
      action: "transaction.request_approved",
      targetType: "Transaction",
      targetId: updatedTxn._id,
      details: { amount: updatedTxn.amount, type: updatedTxn.type, isHighValue },
      blockchainTxHash: blockchainResult?.blockchainTxHash,
      onChainTxId: blockchainResult?.onChainTxId,
    });

    res.json({ transaction: updatedTxn, blockchain: blockchainResult, message: "Request approved and processed" });
  } catch (err) {
    console.error("Process request error:", err);
    res.status(500).json({ error: process.env.NODE_ENV === 'production' ? 'Internal Server Error' : err.message });
  }
});

/// GET /api/transactions/public-overview — Get public stats and recent transactions
router.get("/public-overview", async (req, res) => {
  try {
    const publicOrgs = await Organization.find({ isActive: true, isPrivate: { $ne: true } })
      .select("_id")
      .lean();
    const publicOrgIds = publicOrgs.map((o) => o._id);

    // High-performance aggregation pipeline running inside MongoDB engine (scoped to public orgs)
    const [statsResult, recentTxns] = await Promise.all([
      Transaction.aggregate([
        {
          $match: {
            organization: { $in: publicOrgIds },
            blockchainTxHash: { $exists: true, $ne: null },
          },
        },
        {
          $group: {
            _id: null,
            totalVerified: { $sum: 1 },
            totalFunds: { $sum: "$amount" },
          },
        },
      ]),
      Transaction.find({
        organization: { $in: publicOrgIds },
        blockchainTxHash: { $exists: true, $ne: null },
      })
        .sort({ createdAt: -1 })
        .limit(5)
        .populate("organization", "name isPrivate")
        .lean(),
    ]);

    const activeOrgs = publicOrgIds.length;
    const totalVerified = statsResult[0]?.totalVerified || 0;
    const totalFunds = statsResult[0]?.totalFunds || 0;

    const formattedRecent = recentTxns
      .filter((txn) => !txn.organization?.isPrivate)
      .map((txn) => ({
        txHash: txn.blockchainTxHash,
        amount: txn.amount,
        description: txn.description,
        category: txn.category || "Uncategorized",
        status: txn.status === "approved" ? "Approved" : txn.status === "rejected" ? "Rejected" : "Pending",
        organization: txn.organization?.name || "Unknown",
        date: txn.createdAt,
      }));

    res.json({
      stats: {
        totalVerified,
        totalFunds,
        activeOrgs,
      },
      recent: formattedRecent,
    });
  } catch (error) {
    console.error("Public overview error:", error);
    res.status(500).json({ error: "Failed to fetch public overview" });
  }
});

/// GET /api/transactions/public/:hash — Verify a transaction publicly (No Auth)
router.get("/public/:hash", async (req, res) => {
  try {
    const { hash } = req.params;
    
    // Allow searching by blockchainTxHash or short reference if implemented
    const idFilter = mongoose.Types.ObjectId.isValid(hash) ? [{ _id: hash }] : [];
    const txn = await Transaction.findOne({
      $or: [
        { blockchainTxHash: hash },
        { referenceNumber: hash },
        ...idFilter,
      ]
    }).populate("organization", "name isPrivate");

    if (!txn) {
      return res.status(404).json({ error: "Transaction not found" });
    }

    if (txn.organization && txn.organization.isPrivate) {
      return res.status(403).json({ error: "This transaction belongs to a private organization" });
    }

    // Return safe public fields only
    res.json({
      txHash: txn.blockchainTxHash,
      amount: txn.amount,
      description: txn.description,
      category: txn.category || "Uncategorized",
      status: txn.status === "approved" ? "Approved" : txn.status === "rejected" ? "Rejected" : "Pending",
      organization: txn.organization?.name || "Unknown",
      date: txn.createdAt
    });
  } catch (err) {
    res.status(500).json({ error: "Server error during verification" });
  }
});

/// PATCH /api/transactions/:id/execute — Mark as executed (called by frontend after on-chain execute)
router.patch("/:id/execute", authenticate, async (req, res) => {
  if (process.env.DISABLE_MARK_EXECUTED === "true") {
    return res.status(503).json({ error: "Marking transactions as executed is temporarily disabled." });
  }
  try {
    const txn = await Transaction.findById(req.params.id);
    if (!txn) return res.status(404).json({ error: "Transaction not found" });

    // CRIT-3 FIX: requireRole(2) only proves the user has Level 2 in *some* org.
    // Explicitly verify they belong to the *same* org as this transaction.
    const txnOrgId = txn.organization.toString();
    const roleLevel = req.user.getRoleInOrg(txnOrgId);
    if (!req.user.isSuperAdmin && (roleLevel === null || roleLevel > 2)) {
      return res.status(403).json({ error: "Access denied. You are not an admin of this organization." });
    }

    // H-10: Enforce status guard — only approved, unexecuted transactions may be marked executed,
    // and never regress an already-released escrow back to "locked".
    if (txn.status !== "approved") {
      return res.status(409).json({
        error: `Cannot mark transaction as executed while status is '${txn.status}'. Transaction must be approved first.`,
      });
    }
    if (txn.executed === true) {
      return res.status(409).json({
        error: "Transaction has already been marked as executed.",
      });
    }

    const updateFields = { executed: true };
    if (txn.isEscrow && (!txn.escrowStatus || txn.escrowStatus === "none")) {
      updateFields.escrowStatus = "locked";
    }

    // Atomic CAS: prevent concurrent mark-executed requests from double-executing
    const updatedTxn = await Transaction.findOneAndUpdate(
      { _id: req.params.id, status: "approved", executed: { $ne: true } },
      { $set: updateFields },
      { new: true }
    );
    if (!updatedTxn) {
      return res.status(409).json({
        error: "Transaction has already been marked as executed or is no longer approved.",
      });
    }

    res.json({ success: true, transaction: updatedTxn });
  } catch (err) {
    res.status(500).json({ error: process.env.NODE_ENV === 'production' ? 'Internal Server Error' : err.message });
  }
});

/// POST /api/transactions/:id/release-escrow — Release escrow funds with proper identity validation
router.post("/:id/release-escrow", authenticate, async (req, res) => {
  try {
    const txn = await Transaction.findById(req.params.id).populate("submittedBy", "walletAddress displayName email");
    if (!txn) return res.status(404).json({ error: "Transaction not found" });
    if (!txn.isEscrow) return res.status(400).json({ error: "Not an escrow transaction" });
    if (txn.status !== "approved") {
      return res.status(400).json({ error: "Escrow funds can only be released after transaction approval." });
    }
    if (txn.escrowStatus === "released") return res.status(400).json({ error: "Escrow funds have already been released" });

    // Validate identity: map database user to wallet address
    const requester = txn.submittedBy;
    const requesterId = requester?._id?.toString();
    const requesterWallet = requester?.walletAddress ? requester.walletAddress.toLowerCase() : null;
    const currentUserId = req.user._id.toString();
    const currentUserWallet = req.user.walletAddress ? req.user.walletAddress.toLowerCase() : null;

    // HIGH-5 FIX: Before checking supplier/admin roles, verify the user is associated
    // with this transaction's organization at all. Without this guard, a user from
    // a different org who coincidentally matches the submittedBy ID (or wallet) could
    // interact with another org's escrow.
    const roleLevel = req.user.getRoleInOrg(txn.organization.toString());
    const isOrgMember = req.user.isSuperAdmin || roleLevel !== null;

    // A supplier is either the user who submitted the request or whose wallet matches the payee.
    // They must also be an org member.
    const isSupplier = isOrgMember && Boolean(
      (requesterId && requesterId === currentUserId) ||
      (requesterWallet && currentUserWallet && requesterWallet === currentUserWallet)
    );

    // H-14: Forbid escrow self-release — the submitter/payee may NEVER also act as the payer admin.
    // A separate executive (Level 1/2) must approve the payer side.
    const hasAdminRole = req.user.isSuperAdmin || (roleLevel !== null && roleLevel <= 2);
    const isOrgAdmin = !isSupplier && hasAdminRole;

    if (!isOrgMember) {
      return res.status(403).json({
        error: "Access denied. You are not a member of this organization.",
      });
    }

    if (isSupplier && req.body?.role === "payer") {
      return res.status(403).json({
        error: "Maker-checker violation: The transaction submitter/payee cannot also approve the payer side of escrow release.",
      });
    }

    if (!isSupplier && !isOrgAdmin) {
      return res.status(403).json({
        error: "Access denied. You are not authorized to approve or release this escrow. Only the designated payee/supplier or an organization executive (Level 1/2) can authorize release."
      });
    }

    // SC-04 / M-20: On-chain payee confirmation ALWAYS requires the payee's cryptographic signature.
    // recordOffchainPayeeConfirmation has been removed; disputes go through Multisig Safe resolveEscrowDispute.
    const payeeSig = req.body?.payeeSig || req.body?.signature;

    if (txn.onChainTxId && isSupplier && !payeeSig) {
      return res.status(400).json({
        error: "Payee cryptographic wallet signature (payeeSig / signature) is required to release on-chain escrow."
      });
    }

    // Atomically claim this party's mutually-exclusive approval before triggering any on-chain write
    const approvalField = isOrgAdmin ? "payerApproved" : "payeeApproved";
    const claimedTxn = await Transaction.findOneAndUpdate(
      {
        _id: req.params.id,
        isEscrow: true,
        status: "approved",
        escrowStatus: { $ne: "released" },
        [approvalField]: { $ne: true },
      },
      { $set: { [approvalField]: true } },
      { new: true }
    );
    if (!claimedTxn) {
      return res.status(409).json({
        error: "Escrow approval for this party has already been recorded or escrow is already released.",
      });
    }

    // Interact with smart contract via centralized nonce-queued signer (M-13, L-20, M-20)
    let blockchainTxHash = null;
    if (claimedTxn.onChainTxId && process.env.CONTRACT_ADDRESS && process.env.BACKEND_WALLET_PRIVATE_KEY) {
      try {
        let escrowResult = null;
        if (isOrgAdmin) {
          escrowResult = await releaseEscrowOnChain(claimedTxn.onChainTxId, { mode: "payer" });
        } else if (isSupplier && payeeSig) {
          escrowResult = await releaseEscrowOnChain(claimedTxn.onChainTxId, {
            mode: "payee_signature",
            payeeSig,
          });
        }
        if (escrowResult && !escrowResult.skipped && escrowResult.blockchainTxHash) {
          blockchainTxHash = escrowResult.blockchainTxHash;
        }
      } catch (chainErr) {
        // C-04: Do NOT silently mark payee_signature release as succeeded if cryptographic signature failed on-chain
        if (isSupplier && payeeSig) {
          await Transaction.updateOne(
            { _id: claimedTxn._id },
            { $set: { [approvalField]: false } }
          ).catch(() => {});
          return res.status(400).json({
            error: "On-chain escrow payee signature verification failed. Please sign with the designated payee wallet.",
          });
        }
        console.error("Blockchain escrow release warning:", chainErr.message);
      }
    }

    // Atomically finalize escrow status so parallel payer+payee approvals release exactly once
    // and never regress escrowStatus from "released" back to "locked".
    let finalTxn = await Transaction.findOneAndUpdate(
      {
        _id: claimedTxn._id,
        payerApproved: true,
        payeeApproved: true,
        escrowStatus: { $ne: "released" },
      },
      {
        $set: {
          escrowStatus: "released",
          executed: true,
          ...(blockchainTxHash ? { blockchainTxHash } : {}),
        },
      },
      { new: true }
    );
    const justReleased = Boolean(finalTxn);

    if (!finalTxn) {
      finalTxn = await Transaction.findOneAndUpdate(
        {
          _id: claimedTxn._id,
          escrowStatus: { $ne: "released" },
        },
        {
          $set: {
            escrowStatus: "locked",
            ...(blockchainTxHash ? { blockchainTxHash } : {}),
          },
        },
        { new: true }
      );
      if (!finalTxn) {
        // Concurrent counterparty call already transitioned escrowStatus to "released"
        finalTxn = (await Transaction.findById(claimedTxn._id)) || claimedTxn;
      }
    }

    // Audit log
    await AuditLog.create({
      organization: finalTxn.organization,
      actor: req.user._id,
      actorWallet: req.user.walletAddress,
      action: justReleased
        ? "transaction.escrow_released"
        : isOrgAdmin
        ? "transaction.escrow_payer_approved"
        : "transaction.escrow_payee_approved",
      targetType: "Transaction",
      targetId: finalTxn._id,
      details: {
        payerApproved: finalTxn.payerApproved,
        payeeApproved: finalTxn.payeeApproved,
        escrowStatus: finalTxn.escrowStatus,
        actorRole: isOrgAdmin ? "payer_admin" : "payee_supplier",
      },
      blockchainTxHash: blockchainTxHash || finalTxn.blockchainTxHash,
      onChainTxId: finalTxn.onChainTxId,
    });

    const io = req.app.get("io");
    if (io) {
      io.to(`org:${finalTxn.organization}`).emit("transaction_updated", { orgId: finalTxn.organization });
    }

    res.json({
      success: true,
      message: finalTxn.escrowStatus === "released" ? "Escrow funds successfully released to supplier" : "Approval recorded. Awaiting final counterparty approval.",
      transaction: finalTxn
    });
  } catch (err) {
    console.error("Release escrow error:", err);
    res.status(500).json({ error: process.env.NODE_ENV === 'production' ? 'Internal Server Error' : (err.message || "Failed to process escrow release") });
  }
});

/// PATCH /api/transactions/:id/receipt — Attach a receipt to an existing transaction
router.patch("/:id/receipt", authenticate, async (req, res) => {
  try {
    const { documentUrl, documentHash } = req.body;
    if (!documentUrl || typeof documentUrl !== "string") return res.status(400).json({ error: "documentUrl is required" });

    // H-11: Apply strict shared scheme validation (rejects javascript:, SVG data URIs, etc.)
    if (!isSafeDocumentUrl(documentUrl)) {
      return res.status(400).json({
        error: "documentUrl must use https://, /uploads/, or a safe raster image data URL.",
      });
    }

    const txn = await Transaction.findById(req.params.id);
    if (!txn) return res.status(404).json({ error: "Transaction not found" });

    // Require active org membership; allow original requester (while still a member) or admins (Level <= 2)
    const roleLevel = req.user.getRoleInOrg(txn.organization.toString());
    if (!req.user.isSuperAdmin && roleLevel === null) {
      return res.status(403).json({ error: "Access denied. You are not a member of this organization." });
    }
    if (
      !req.user.isSuperAdmin &&
      txn.submittedBy.toString() !== req.user._id.toString() &&
      roleLevel > 2
    ) {
      return res.status(403).json({ error: "Unauthorized to attach receipt" });
    }

    txn.documentUrl = documentUrl;
    if (documentHash) txn.documentHash = documentHash;
    
    await txn.save();

    await AuditLog.create({
      organization: txn.organization,
      actor: req.user._id,
      actorWallet: req.user.walletAddress,
      action: "transaction.receipt_attached",
      targetType: "Transaction",
      targetId: txn._id,
      details: { documentUrl, documentHash }
    });

    const txnObj = typeof txn.toObject === "function" ? txn.toObject() : { ...txn };
    if ((!txnObj.amountWei || String(txnObj.amountWei).trim() === "") && Number.isSafeInteger(txnObj.amount) && txnObj.amount > 0) {
      txnObj.amountWei = computeAmountWei(txnObj.amount);
    }

    res.json(txnObj);
  } catch (err) {
    res.status(500).json({ error: process.env.NODE_ENV === 'production' ? 'Internal Server Error' : err.message });
  }
});

/// POST /api/transactions/:id/retry-sync — Manually retry blockchain recording
router.post("/:id/retry-sync", authenticate, async (req, res) => {
  try {
    const txn = await Transaction.findById(req.params.id);
    if (!txn) return res.status(404).json({ error: "Transaction not found" });

    const orgId = txn.organization.toString();
    const roleLevel = req.user.getRoleInOrg(orgId);
    if (!req.user.isSuperAdmin && (roleLevel === null || roleLevel > 2)) {
      return res.status(403).json({ error: "Access denied. You are not an admin of this organization." });
    }

    if (txn.isRecordedOnChain && txn.blockchainTxHash) {
      return res.status(400).json({ error: "Transaction is already recorded on chain" });
    }

    // H-17: Reconcile any previously broadcast pending hash before re-broadcasting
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
        txn.syncFailedPermanently = false;
        await txn.save();
        return res.json({
          success: true,
          reconciled: true,
          transaction: txn,
          blockchain: {
            onChainTxId: check.onChainTxId,
            blockchainTxHash: check.blockchainTxHash,
            dataHash: txn.dataHash,
          },
        });
      }
      if (check.state === "pending") {
        return res.status(202).json({
          success: false,
          pending: true,
          blockchainPendingTxHash: txn.blockchainPendingTxHash,
          message: "Transaction broadcast is still pending on-chain confirmation.",
        });
      }
      txn.blockchainPendingTxHash = undefined;
      txn.isBlockchainPending = false;
      await txn.save();
    }

    // M-15: Require a valid non-zero linked wallet on the requester
    const requester = await User.findById(txn.submittedBy);
    if (!requester || !isValidNonZeroAddress(requester.walletAddress)) {
      return res.status(400).json({
        error: "Transaction submitter must have a valid linked wallet address before syncing on-chain.",
      });
    }
    const toAddress = normalizeChecksumAddress(requester.walletAddress, "requesterWallet");

    // M-14: Require integer amount before encoding uint256
    let integerAmount;
    try {
      integerAmount = parsePositiveIntegerAmount(txn.amount, "amount");
    } catch (amtErr) {
      return res.status(400).json({ error: amtErr.message });
    }

    const payload = buildTransactionPayload(txn, toAddress);

    const blockchainResult = await recordTransactionOnChain(
      payload,
      integerAmount,
      toAddress,
      txn.isHighValue,
      txn.isEscrow === true,
      {
        onBroadcast: async ({ txHash, dataHash }) => {
          txn.dataHash = dataHash;
          txn.blockchainPendingTxHash = txHash;
          txn.isBlockchainPending = true;
          txn.lastSyncAttemptAt = new Date();
          await txn.save();
        },
      }
    );

    if (blockchainResult && !blockchainResult.skipped) {
      txn.onChainTxId = blockchainResult.onChainTxId;
      txn.blockchainTxHash = blockchainResult.blockchainTxHash;
      txn.dataHash = blockchainResult.dataHash;
      txn.isRecordedOnChain = true;
      txn.isBlockchainPending = false;
      txn.blockchainPendingTxHash = undefined;
      txn.syncLastError = undefined;
      txn.syncFailedPermanently = false;
      await txn.save();

      await AuditLog.create({
        organization: orgId,
        actor: req.user._id,
        actorWallet: req.user.walletAddress,
        action: "transaction.sync_retry",
        targetType: "Transaction",
        targetId: txn._id,
        details: { amount: txn.amount, type: txn.type },
        blockchainTxHash: blockchainResult.blockchainTxHash,
        onChainTxId: blockchainResult.onChainTxId,
      });

      return res.json({ success: true, transaction: txn, blockchain: blockchainResult });
    } else {
      return res.status(500).json({ error: "Blockchain sync failed. Is the RPC node running?" });
    }
  } catch (err) {
    console.error("Retry sync error:", err);
    res.status(500).json({ error: process.env.NODE_ENV === 'production' ? 'Internal Server Error' : err.message });
  }
});

/// GET /api/transactions/:id — Get single transaction
router.get("/:id", authenticate, async (req, res) => {
  try {
    const txn = await Transaction.findById(req.params.id)
      .populate("submittedBy", "walletAddress displayName")
      .populate("organization", "name type highValueThreshold requiredApprovals contractAddress");
    if (!txn) return res.status(404).json({ error: "Transaction not found" });

    // CRIT-2 FIX: Verify the requesting user is a member of this transaction's org.
    // Without this check, any authenticated user from any org could read any transaction by ID.
    const orgId = txn.organization?._id?.toString() || txn.organization?.toString();
    const roleLevel = req.user.getRoleInOrg(orgId);
    if (!req.user.isSuperAdmin && roleLevel === null) {
      return res.status(403).json({ error: "Access denied. You are not a member of this organization." });
    }

    // LOW-4 & LOW-7 FIX: Apply role-based visibility rules consistent with GET /api/transactions list
    if (!req.user.isSuperAdmin) {
      if (roleLevel === 4 && txn.status !== "approved") {
        return res.status(403).json({ error: "Access denied. Public viewers can only access approved transactions." });
      }
      if (roleLevel === 3) {
        const submitterId = txn.submittedBy?._id?.toString() || txn.submittedBy?.toString();
        const isOwnRequest = txn.status === "requested" && submitterId === req.user._id.toString();
        if (txn.status !== "approved" && !isOwnRequest) {
          return res.status(403).json({ error: "Access denied. You do not have permission to view this transaction." });
        }
      }
    }

    const txnObj = typeof txn.toObject === "function" ? txn.toObject() : { ...txn };
    if ((!txnObj.amountWei || String(txnObj.amountWei).trim() === "") && Number.isSafeInteger(txnObj.amount) && txnObj.amount > 0) {
      txnObj.amountWei = computeAmountWei(txnObj.amount);
    }

    res.json(txnObj);
  } catch (err) {
    res.status(500).json({ error: process.env.NODE_ENV === 'production' ? 'Internal Server Error' : err.message });
  }
});

// ── POST /api/transactions/sync-onchain ── Trigger on-chain reconciliation
router.post("/sync-onchain", authenticate, async (req, res) => {
  try {
    // B-13 FIX: Restrict sync trigger to SuperAdmin or Level <= 2 Finance/Executive officers
    const isAuthorized = req.user.isSuperAdmin || (req.user.memberships && req.user.memberships.some(m => m.isActive && m.roleLevel <= 2));
    if (!isAuthorized) {
      return res.status(403).json({ error: "Access denied. Requires Finance Officer (Level 2) or Executive (Level 1) permissions." });
    }

    const io = req.app.get("io");
    const { syncPendingTransactions } = require("../services/blockchainSyncWorker");
    const result = await syncPendingTransactions(io);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
