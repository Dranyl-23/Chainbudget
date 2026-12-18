const express = require("express");
const router = express.Router();
const Proposal = require("../models/Proposal");
const Organization = require("../models/Organization");
const DaoVote = require("../models/DaoVote");
const User = require("../models/User");
const Notification = require("../models/Notification");
const { authenticate } = require("../middleware/auth");
const { requireVerifiedOrg } = require("../middleware/orgVerification");
const { sendEmail, escapeHtml } = require("../services/email");
const { ethers } = require("ethers");
const crypto = require("crypto");

const DEFAULT_DAO_EXECUTION_DELAY_SECONDS = 86400; // D-3: 24h post-vote Safe veto window
const MIN_DAO_VOTING_DURATION_SECONDS = 3600; // 1 hour minimum matching ChainBudgetDAO.sol

/**
 * @route   GET /api/dao/proposals
 * @desc    Get all active/past proposals for an organization
 * @access  Private (must be a member of the org)
 */
router.get("/proposals", authenticate, async (req, res) => {
  try {
    const { orgId } = req.query;
    if (!orgId) return res.status(400).json({ error: "Missing orgId" });

    // Validate active membership
    if (!req.user.isSuperAdmin && !req.user.memberships.some(m => m.isActive !== false && m.organization.toString() === orgId)) {
      return res.status(403).json({ error: "Not a member of this organization" });
    }

    // M-09: Never populate memberships on creator/voter (prevents cross-org membership leak)
    const proposals = await Proposal.find({ organization: orgId })
      .populate("creator", "displayName walletAddress")
      .sort({ createdAt: -1 })
      .lean();

    const proposalIds = proposals.map(p => p._id);
    const votes = await DaoVote.find({ proposal: { $in: proposalIds } })
      .populate("voter", "displayName walletAddress")
      .lean();

    const proposalsWithVotes = proposals.map(p => {
      const pVotes = votes.filter(v => v.proposal.toString() === p._id.toString());
      const hasVoted = pVotes.some(
        v => v.voter && v.voter._id && v.voter._id.toString() === req.user._id.toString()
      );
      
      let yesVotes = 0;
      let noVotes = 0;
      pVotes.forEach(v => {
        if (v.support) yesVotes++;
        else noVotes++;
      });
      
      // Check if voting period has concluded (enforce quorumSnapshot)
      let effectiveStatus = p.status;
      const isExpired = p.endTime && new Date() > new Date(p.endTime);
      const quorum = typeof p.quorumSnapshot === "number" && p.quorumSnapshot > 0 ? p.quorumSnapshot : 1;
      if (effectiveStatus === "active" && isExpired) {
        effectiveStatus = yesVotes > noVotes && (yesVotes + noVotes) >= quorum ? "passed" : "rejected";
      }

      return {
        ...p,
        status: effectiveStatus,
        isExpired: Boolean(isExpired),
        votesList: pVotes.map(v => ({ support: v.support, voter: v.voter })),
        yesVotes,
        noVotes,
        hasVoted
      };
    });

    res.json({ proposals: proposalsWithVotes });
  } catch (err) {
    console.error("Fetch proposals error:", err);
    res.status(500).json({ error: "Server error" });
  }
});

/**
 * @route   POST /api/dao/proposals
 * @desc    Create a new DAO proposal
 * @access  Private (Level 1 or 2 can create, or anyone based on org settings)
 */
router.post("/proposals", authenticate, requireVerifiedOrg, async (req, res) => {
  try {
    const {
      orgId,
      organizationId,
      title,
      description,
      amount,
      durationSeconds,
      executionTarget,
      executionValueWei,
      executionCallData,
    } = req.body;
    const targetOrgId = orgId || organizationId;
    
    if (!targetOrgId || !title || !description || !amount) {
      return res.status(400).json({ error: "Missing required fields" });
    }

    // Must be active member
    const membership = req.user.memberships.find(
      (m) => m.isActive !== false && m.organization.toString() === targetOrgId.toString()
    );
    if (!membership && !req.user.isSuperAdmin) {
      return res.status(403).json({ error: "Not a member" });
    }

    // Optional: Only President (Level 1) or Treasurer (Level 2) can create proposals
    if (!req.user.isSuperAdmin && membership.roleLevel > 2) {
      return res.status(403).json({ error: "Only admins can create proposals" });
    }

    // D-3: Validate optional constrained on-chain execution target/value/calldata
    let normalizedTarget = null;
    let normalizedValueWei = "0";
    let normalizedCallData = "0x";
    if (executionTarget && String(executionTarget).trim()) {
      const rawTarget = String(executionTarget).trim();
      if (!ethers.isAddress(rawTarget) || rawTarget === ethers.ZeroAddress) {
        return res.status(400).json({ error: "executionTarget must be a valid non-zero EVM address" });
      }
      normalizedTarget = ethers.getAddress(rawTarget);
      if (executionValueWei !== undefined && executionValueWei !== null && executionValueWei !== "") {
        const valStr = String(executionValueWei).trim();
        if (!/^\d+$/.test(valStr)) {
          return res.status(400).json({ error: "executionValueWei must be a non-negative integer wei string" });
        }
        normalizedValueWei = valStr;
      }
      if (executionCallData !== undefined && executionCallData !== null && executionCallData !== "") {
        const cd = String(executionCallData).trim();
        if (!/^0x[0-9a-fA-F]*$/.test(cd) || cd.length % 2 !== 0) {
          return res.status(400).json({ error: "executionCallData must be valid 0x-prefixed hex bytes" });
        }
        normalizedCallData = cd;
      }
    }

    const org = await Organization.findById(targetOrgId).select("requiredApprovals").lean();
    const quorumSnapshot = Math.max(1, Number(org?.requiredApprovals || 2));

    const duration = Math.max(
      MIN_DAO_VOTING_DURATION_SECONDS,
      Number(durationSeconds) || 604800 // default 7 days
    );
    const endTime = new Date(Date.now() + duration * 1000);
    const executableAfter = new Date(
      endTime.getTime() + DEFAULT_DAO_EXECUTION_DELAY_SECONDS * 1000
    );

    const dataString = JSON.stringify({
      title,
      description,
      amount,
      orgId: targetOrgId,
      executionTarget: normalizedTarget,
      executionValueWei: normalizedValueWei,
      executionCallData: normalizedCallData,
    });
    const dataHash = "0x" + crypto.createHash("sha256").update(dataString).digest("hex");

    const newProposal = new Proposal({
      title,
      description,
      amount,
      organization: targetOrgId,
      creator: req.user._id,
      dataHash,
      durationSeconds: duration,
      endTime,
      quorumSnapshot,
      executionDelaySeconds: DEFAULT_DAO_EXECUTION_DELAY_SECONDS,
      executableAfter,
      executionTarget: normalizedTarget,
      executionValueWei: normalizedValueWei,
      executionCallData: normalizedCallData,
    });

    await newProposal.save();
    await newProposal.populate("creator", "displayName walletAddress");
    
    // Emit real-time socket event and create notification (non-fatal)
    let newNotif = null;
    try {
      const notifTitle = "New DAO Proposal";
      const notifMessage = `${req.user.displayName || 'A member'} proposed to allocate ₱${amount.toLocaleString()} for ${title}`;
      newNotif = await Notification.create({
        organization: targetOrgId,
        title: notifTitle,
        message: notifMessage,
        type: "info",
        readBy: []
      });

      const io = req.app.get("io");
      if (io) {
        // Scope DAO events to the org room — only members of this org should receive them
        io.to(`org:${targetOrgId}`).emit("dao_vote_updated", { orgId: targetOrgId });
        io.to(`org:${targetOrgId}`).emit("new_notification", {
          orgId: targetOrgId,
          id: newNotif._id,
          title: notifTitle,
          message: notifMessage,
          type: "info",
          timestamp: newNotif.createdAt
        });
      }
    } catch (notifErr) {
      console.error("[dao] Notification creation warning:", notifErr.message);
    }
    
    // Send Push & Email to all members of the organization (non-fatal)
    try {
      const orgUsers = await User.find({
        "memberships": {
          $elemMatch: { organization: targetOrgId, isActive: true }
        },
      }).select("_id email").lean();

      // 1. Push notifications to all members except creator
      const memberIds = orgUsers
        .map(u => u._id.toString())
        .filter(id => id !== req.user._id.toString());

      if (memberIds.length > 0) {
        const { sendPushNotifications } = require("./users");
        sendPushNotifications(
          memberIds,
          "New DAO Proposal for Voting",
          `${req.user.displayName || 'A member'} proposed ₱${amount.toLocaleString()} for "${title.slice(0, 40)}"`,
          { proposalId: newProposal._id.toString(), screen: "DAO", channelId: "chainbudget-dao" }
        );
      }

      // 2. Email notifications
      const emails = orgUsers.map(u => u.email).filter(Boolean);
      if (emails.length > 0) {
        sendEmail(
          emails.join(","),
          "New DAO Proposal for Voting",
          `
          <div style="font-family: sans-serif; padding: 20px;">
            <h2 style="color: #4F46E5;">New DAO Proposal Created</h2>
            <p>A new proposal is open for voting in your organization.</p>
            <table style="width: 100%; max-width: 400px; border-collapse: collapse; margin-bottom: 20px;">
              <tr><td style="padding: 8px; border-bottom: 1px solid #eee;"><strong>Title:</strong></td><td style="padding: 8px; border-bottom: 1px solid #eee;">${escapeHtml(title)}</td></tr>
              <tr><td style="padding: 8px; border-bottom: 1px solid #eee;"><strong>Amount:</strong></td><td style="padding: 8px; border-bottom: 1px solid #eee;">₱${amount.toLocaleString()}</td></tr>
              <tr><td style="padding: 8px; border-bottom: 1px solid #eee;"><strong>Proposed By:</strong></td><td style="padding: 8px; border-bottom: 1px solid #eee;">${escapeHtml(req.user.displayName)}</td></tr>
            </table>
            <p>Please log in to the DAO Governance board to cast your vote.</p>
            <a href="${(process.env.WEB_APP_URL || process.env.FRONTEND_URL || 'https://www.chainbudget.cc').replace(/\/+$/, '')}/dashboard/dao" style="display: inline-block; padding: 12px 24px; background-color: #4F46E5; color: white; text-decoration: none; border-radius: 8px; font-weight: bold;">Vote Now</a>
          </div>
          `
        ).catch(console.error);
      }
    } catch (notifyErr) {
      console.error("[dao] Push/Email notification warning:", notifyErr.message);
    }
    
    res.status(201).json({ proposal: newProposal });
  } catch (err) {
    console.error("Create proposal error:", err);
    res.status(500).json({ error: "Server error" });
  }
});

/**
 * @route   PUT /api/dao/proposals/:id/sync
 * @desc    Sync the blockchain proposal ID after contract execution
 * @access  Private
 */
router.put("/proposals/:id/sync", authenticate, async (req, res) => {
  try {
    const { blockchainProposalId } = req.body;
    const proposal = await Proposal.findById(req.params.id);
    if (!proposal) return res.status(404).json({ error: "Not found" });

    // Authorization check: User must be an active member (Level <= 2, or active creator) or SuperAdmin
    const roleLevel = req.user.getRoleInOrg(proposal.organization);
    const isCreator = proposal.creator && proposal.creator.toString() === req.user._id.toString();
    if (!req.user.isSuperAdmin && (roleLevel === null || (roleLevel > 2 && !isCreator))) {
      return res.status(403).json({ error: "Access denied. Insufficient permissions to sync proposal." });
    }

    proposal.blockchainProposalId = blockchainProposalId;
    await proposal.save();

    res.json({ proposal });
  } catch (err) {
    res.status(500).json({ error: "Server error" });
  }
});

/**
 * @route   POST /api/dao/proposals/:id/vote
 * @desc    Cast a vote on a proposal
 * @access  Private
 */
router.post("/proposals/:id/vote", authenticate, async (req, res) => {
  try {
    const { support } = req.body;
    if (typeof support !== 'boolean') return res.status(400).json({ error: "support must be boolean" });

    const proposal = await Proposal.findById(req.params.id);
    if (!proposal) return res.status(404).json({ error: "Proposal not found" });

    if (proposal.status !== "active") {
      return res.status(400).json({ error: "Voting is closed for this proposal" });
    }

    if (proposal.endTime && new Date() > new Date(proposal.endTime)) {
      return res.status(400).json({ error: "Voting period has expired for this proposal" });
    }

    // B-8 & P1-6 FIX: Only active Level 1-3 org members (or SuperAdmin) may cast DAO votes; Level 4 viewers are read-only
    const roleLevel = req.user.getRoleInOrg(proposal.organization);
    if (!req.user.isSuperAdmin && (roleLevel === null || roleLevel > 3)) {
      return res.status(403).json({ error: "Only active organization members (Level 1-3) may vote on DAO proposals" });
    }

    const newVote = new DaoVote({
      proposal: proposal._id,
      voter: req.user._id,
      support
    });

    await newVote.save();
    
    // Emit real-time socket event — scoped to the org so only members receive it
    const io = req.app.get("io");
    if (io) {
      io.to(`org:${proposal.organization}`).emit("dao_vote_updated", { proposalId: proposal._id });
    }
    
    // Check if we should auto-pass it based on some threshold
    // TBD in future iterations
    
    res.json({ message: "Vote cast successfully", vote: newVote });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(400).json({ error: "You have already voted" });
    }
    console.error("Vote error:", err);
    res.status(500).json({ error: "Server error" });
  }
});

/**
 * @route   POST /api/dao/proposals/:id/execute
 * @desc    Finalize / execute a proposal after voting ends, quorum is met, and 24h veto delay elapses (M-10, M-11, D-3)
 * @access  Private (Level 1 or 2)
 */
router.post("/proposals/:id/execute", authenticate, async (req, res) => {
  try {
    const proposal = await Proposal.findById(req.params.id);
    if (!proposal) return res.status(404).json({ error: "Proposal not found" });

    const roleLevel = req.user.getRoleInOrg(proposal.organization);
    if (!req.user.isSuperAdmin && (roleLevel === null || roleLevel > 2)) {
      return res.status(403).json({ error: "Only admins can execute proposals" });
    }

    if (proposal.status === "executed") {
      return res.status(400).json({ error: "Proposal has already been executed" });
    }

    if (proposal.status === "cancelled" || proposal.status === "rejected") {
      return res.status(400).json({ error: `Cannot execute a ${proposal.status} proposal` });
    }

    // M-10: Enforce voting period expiry before finalizing/executing
    const now = new Date();
    if (proposal.endTime && now < new Date(proposal.endTime)) {
      return res.status(400).json({
        code: "DAO_VOTING_ACTIVE",
        error: "Voting period has not ended yet. Proposals cannot be finalized before endTime.",
        endTime: proposal.endTime,
      });
    }

    // Tally votes & enforce locked per-proposal quorum snapshot (M-19)
    const votes = await DaoVote.find({ proposal: proposal._id });
    let yesVotes = 0;
    let noVotes = 0;
    votes.forEach(v => {
      if (v.support) yesVotes++;
      else noVotes++;
    });

    const totalVotes = yesVotes + noVotes;
    const minQuorum = Math.max(1, Number(proposal.quorumSnapshot || 2));
    if (totalVotes < minQuorum) {
      return res.status(400).json({
        code: "DAO_QUORUM_NOT_MET",
        error: `Minimum quorum (${minQuorum} vote(s)) not reached (received ${totalVotes}).`,
      });
    }

    const didPass = yesVotes > noVotes;

    // D-3 / M-11: If passed but still within the 24h post-vote veto delay, persist "passed" and block early execution
    if (didPass && proposal.executableAfter && now < new Date(proposal.executableAfter)) {
      const passedProposal = await Proposal.findOneAndUpdate(
        { _id: proposal._id, status: { $in: ["active", "passed"] } },
        { $set: { status: "passed" } },
        { new: true }
      );
      return res.status(409).json({
        code: "DAO_EXECUTION_DELAY_ACTIVE",
        error: "Proposal passed voting and is in the 24-hour post-vote execution delay window.",
        executableAfter: proposal.executableAfter,
        proposal: passedProposal || proposal,
      });
    }

    const nextStatus = didPass ? "executed" : "rejected";
    const executionTxHash =
      didPass &&
      typeof req.body?.executionTxHash === "string" &&
      /^0x[0-9a-fA-F]{64}$/.test(req.body.executionTxHash.trim())
        ? req.body.executionTxHash.trim()
        : undefined;

    // Atomic CAS: ensure concurrent execute calls only transition once
    const updatedProposal = await Proposal.findOneAndUpdate(
      { _id: proposal._id, status: { $in: ["active", "passed"] } },
      {
        $set: {
          status: nextStatus,
          ...(executionTxHash ? { executionTxHash } : {}),
        },
      },
      { new: true }
    );

    if (!updatedProposal) {
      return res.status(409).json({ error: "Proposal has already been processed by a concurrent request" });
    }

    if (nextStatus === "rejected") {
      return res.status(400).json({ error: "Proposal did not pass (insufficient votes)", proposal: updatedProposal });
    }

    const io = req.app.get("io");
    if (io) {
      io.to(`org:${updatedProposal.organization}`).emit("dao_vote_updated", {
        proposalId: updatedProposal._id,
        status: "executed",
        orgId: updatedProposal.organization
      });
    }

    // Notify organization members that the DAO proposal was executed
    try {
      const orgUsers = await User.find({
        memberships: {
          $elemMatch: { organization: updatedProposal.organization, isActive: true },
        },
      }).select("_id").lean();
      const actorId = (req.user._id || req.user.id).toString();
      const memberIds = orgUsers
        .map((u) => u._id.toString())
        .filter((id) => id !== actorId);

      if (memberIds.length > 0) {
        const { sendPushNotifications } = require("./users");
        sendPushNotifications(
          memberIds,
          "DAO Proposal Executed",
          `"${(updatedProposal.title || "Proposal").slice(0, 45)}" passed and was executed by ${req.user.displayName || "an officer"}.`,
          {
            proposalId: updatedProposal._id.toString(),
            orgId: updatedProposal.organization.toString(),
            screen: "DAO",
            channelId: "chainbudget-dao",
            category: "daoProposals",
          }
        );
      }
    } catch (pushErr) {
      console.warn("[dao:execute] Push notification warning:", pushErr.message);
    }

    res.json({ message: "Proposal executed successfully", proposal: updatedProposal });
  } catch (err) {
    console.error("Execute proposal error:", err);
    res.status(500).json({ error: "Server error" });
  }
});

/**
 * @route   POST /api/dao/proposals/:id/cancel
 * @desc    Cancel a proposal before execution (creator before votes, or admin/SuperAdmin including during 24h delay) (M-11 / D-3)
 * @access  Private
 */
router.post("/proposals/:id/cancel", authenticate, async (req, res) => {
  try {
    const proposal = await Proposal.findById(req.params.id);
    if (!proposal) return res.status(404).json({ error: "Proposal not found" });

    const roleLevel = req.user.getRoleInOrg(proposal.organization);
    const isAdmin = req.user.isSuperAdmin || (roleLevel !== null && roleLevel <= 2);
    const isCreator =
      roleLevel !== null &&
      proposal.creator &&
      proposal.creator.toString() === req.user._id.toString();

    if (!isAdmin && !isCreator) {
      return res.status(403).json({ error: "Not authorized to cancel this proposal" });
    }

    if (!isAdmin) {
      const existingVotes = await DaoVote.find({ proposal: proposal._id });
      if (existingVotes.length > 0) {
        return res.status(400).json({ error: "Creator cannot cancel a proposal after voting has started" });
      }
      if (proposal.endTime && new Date() >= new Date(proposal.endTime)) {
        return res.status(400).json({ error: "Creator cannot cancel after voting has ended" });
      }
    }

    const cancelledProposal = await Proposal.findOneAndUpdate(
      { _id: proposal._id, status: { $in: ["active", "passed"] } },
      { $set: { status: "cancelled", cancelledAt: new Date() } },
      { new: true }
    );
    if (!cancelledProposal) {
      return res.status(409).json({ error: "Proposal cannot be cancelled in its current state" });
    }

    const io = req.app.get("io");
    if (io) {
      io.to(`org:${cancelledProposal.organization}`).emit("dao_vote_updated", {
        proposalId: cancelledProposal._id,
        status: "cancelled",
        orgId: cancelledProposal.organization,
      });
    }

    res.json({ message: "Proposal cancelled successfully", proposal: cancelledProposal });
  } catch (err) {
    console.error("Cancel proposal error:", err);
    res.status(500).json({ error: "Server error" });
  }
});

module.exports = router;
