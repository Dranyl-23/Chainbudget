const express = require("express");
const router = express.Router();
const mongoose = require("mongoose");
const Notification = require("../models/Notification");
const User = require("../models/User");
const { authenticate } = require("../middleware/auth");

// Get all notifications for an org or across all user's orgs (limit to latest 50)
router.get("/", authenticate, async (req, res) => {
  try {
    const { orgId } = req.query;
    const currentUserId = (req.user._id || req.user.id).toString();
    let orgFilter;
    if (orgId && orgId !== "all") {
      if (!mongoose.Types.ObjectId.isValid(orgId)) {
        return res.status(400).json({ error: "Invalid orgId" });
      }
      // H-08: Verify active membership or SuperAdmin before reading org notifications
      const roleLevel = typeof req.user.getRoleInOrg === "function" ? req.user.getRoleInOrg(orgId) : null;
      if (!req.user.isSuperAdmin && roleLevel === null) {
        return res.status(403).json({ error: "Access denied. You are not a member of this organization." });
      }
      orgFilter = { organization: orgId };
    }

    let filter;
    if (orgId) {
      filter = {
        ...orgFilter,
        $or: [
          { recipientUser: null },
          { recipientUser: { $exists: false } },
          { recipientUser: currentUserId },
        ],
      };
    } else {
      const user = await User.findById(currentUserId).select("memberships").lean();
      const activeOrgIds = (user?.memberships || [])
        .filter((m) => m.isActive !== false)
        .map((m) => m.organization);

      // P1-10: Always include notifications addressed directly to recipientUser (e.g. pending org invitations)
      filter = {
        $or: [
          { organization: { $in: activeOrgIds }, recipientUser: null },
          { organization: { $in: activeOrgIds }, recipientUser: { $exists: false } },
          { recipientUser: currentUserId },
        ],
      };
    }

    const notifications = await Notification.find(filter)
      .populate("organization", "name logo")
      .sort({ createdAt: -1 })
      .limit(50);

    // Format for frontend (checking if the calling user has read it)
    const formatted = notifications.map((n) => ({
      id: n._id.toString(),
      title: n.title,
      message: n.message,
      type: n.type,
      timestamp: n.createdAt,
      isRead: n.readBy && n.readBy.some((uid) => uid.toString() === currentUserId),
      orgId: n.organization?._id?.toString() || (n.organization ? n.organization.toString() : null),
      orgName: n.organization?.name || "Organization",
    }));

    res.json({ notifications: formatted });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch notifications" });
  }
});

// Mark single notification as read
router.post("/:id/read", authenticate, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ error: "Invalid notification ID" });
    }
    const notif = await Notification.findById(req.params.id);
    if (!notif) return res.status(404).json({ error: "Not found" });

    const currentUserId = (req.user._id || req.user.id).toString();
    const isDirectRecipient = Boolean(
      notif.recipientUser && notif.recipientUser.toString() === currentUserId
    );
    // H-08 & P1-10: Verify membership in the notification's org OR direct recipient ownership
    const roleLevel =
      notif.organization && typeof req.user.getRoleInOrg === "function"
        ? req.user.getRoleInOrg(notif.organization)
        : null;
    if (!req.user.isSuperAdmin && !isDirectRecipient && roleLevel === null) {
      return res.status(403).json({ error: "Access denied. You are not a member of this organization." });
    }
    if (notif.recipientUser && !isDirectRecipient && !req.user.isSuperAdmin) {
      return res.status(403).json({ error: "Access denied." });
    }

    const maxReadBy = Notification.MAX_READ_BY || 500;
    const alreadyRead = notif.readBy.some((uid) => uid.toString() === currentUserId);
    if (!alreadyRead && notif.readBy.length < maxReadBy) {
      await Notification.updateOne(
        {
          _id: notif._id,
          readBy: { $ne: currentUserId },
          $expr: { $lt: [{ $size: { $ifNull: ["$readBy", []] } }, maxReadBy] },
        },
        { $addToSet: { readBy: currentUserId } }
      );
    }
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to mark as read" });
  }
});

// Mark all as read for an org or across user's orgs
router.post("/read-all", authenticate, async (req, res) => {
  try {
    const { orgId } = req.body || {};
    const currentUserId = (req.user._id || req.user.id).toString();
    let orgFilter;

    if (orgId && orgId !== "all") {
      if (!mongoose.Types.ObjectId.isValid(orgId)) {
        return res.status(400).json({ error: "Invalid orgId" });
      }
      // H-08: Verify active membership or SuperAdmin before marking org notifications read
      const roleLevel = typeof req.user.getRoleInOrg === "function" ? req.user.getRoleInOrg(orgId) : null;
      if (!req.user.isSuperAdmin && roleLevel === null) {
        return res.status(403).json({ error: "Access denied. You are not a member of this organization." });
      }
      orgFilter = { organization: orgId };
    }

    let filter;
    if (orgId) {
      filter = {
        ...orgFilter,
        $or: [
          { recipientUser: null },
          { recipientUser: { $exists: false } },
          { recipientUser: currentUserId },
        ],
      };
    } else {
      const user = await User.findById(currentUserId).select("memberships").lean();
      const activeOrgIds = (user?.memberships || [])
        .filter((m) => m.isActive !== false)
        .map((m) => m.organization);

      // P1-10: Always include notifications addressed directly to recipientUser (e.g. pending org invitations)
      filter = {
        $or: [
          { organization: { $in: activeOrgIds }, recipientUser: null },
          { organization: { $in: activeOrgIds }, recipientUser: { $exists: false } },
          { recipientUser: currentUserId },
        ],
      };
    }

    // Update all notifications where readBy doesn't include the user (L-26: bounded cap)
    const maxReadBy = Notification.MAX_READ_BY || 500;
    await Notification.updateMany(
      {
        ...filter,
        readBy: { $ne: currentUserId },
        $expr: { $lt: [{ $size: { $ifNull: ["$readBy", []] } }, maxReadBy] },
      },
      { $addToSet: { readBy: currentUserId } }
    );
    
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to mark all as read" });
  }
});

module.exports = router;
