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
const crypto = require("crypto");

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
      const hasVoted = pVotes.some(v => v.voter._id.toString() === req.user._id.toString());
      
      let yesVotes = 0;
      let noVotes = 0;
      pVotes.forEach(v => {
        if (v.support) yesVotes++;
        else noVotes++;
      });
      
      // Check if voting period has concluded
      let effectiveStatus = p.status;
      const isExpired = p.endTime && new Date() > new Date(p.endTime);
      if (effectiveStatus === "active" && isExpired) {
        effectiveStatus = yesVotes > noVotes ? "passed" : "rejected";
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
    const { orgId, organizationId, title, description, amount, durationSeconds } = req.body;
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

    const dataString = JSON.stringify({ title, description, amount, orgId: targetOrgId });
    const dataHash = "0x" + crypto.createHash("sha256").update(dataString).digest("hex");

    const duration = durationSeconds || 604800; // default 7 days
    const endTime = new Date(Date.now() + duration * 1000);

    const newProposal = new Proposal({
      title,
      description,
      amount,
      organization: targetOrgId,
      creator: req.user._id,
      dataHash,
      durationSeconds: duration,
      endTime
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
            <a href="${process.env.FRONTEND_URL || 'http://localhost:3000'}/dashboard/dao" style="display: inline-block; padding: 12px 24px; background-color: #4F46E5; color: white; text-decoration: none; border-radius: 8px; font-weight: bold;">Vote Now</a>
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

    // B-8 FIX: Check if user is an active member of the organization (or super admin)
    const roleLevel = req.user.getRoleInOrg(proposal.organization);
    if (!req.user.isSuperAdmin && roleLevel === null) {
      return res.status(403).json({ error: "Not an active member of this organization" });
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
 * @desc    Execute a passed proposal (Level 1 or 2)
 * @access  Private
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

    // Tally votes
    const votes = await DaoVote.find({ proposal: proposal._id });
    let yesVotes = 0;
    let noVotes = 0;
    votes.forEach(v => {
      if (v.support) yesVotes++;
      else noVotes++;
    });

    const nextStatus = yesVotes <= noVotes ? "rejected" : "executed";

    // Atomic CAS: ensure concurrent execute calls only transition once
    const updatedProposal = await Proposal.findOneAndUpdate(
      { _id: proposal._id, status: { $in: ["active", "passed"] } },
      { $set: { status: nextStatus } },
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

    res.json({ message: "Proposal executed successfully", proposal: updatedProposal });
  } catch (err) {
    console.error("Execute proposal error:", err);
    res.status(500).json({ error: "Server error" });
  }
});

module.exports = router;
