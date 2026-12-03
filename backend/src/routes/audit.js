const express = require("express");
const router = express.Router();
const AuditLog = require("../models/AuditLog");
const { authenticate, requireRole } = require("../middleware/auth");

const MAX_AUDIT_LIMIT = 100;

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/// GET /api/audit?orgId=xxx — Paginated audit trail with action & date filtering (Level 1 and 2)
router.get("/", authenticate, requireRole(2), async (req, res) => {
  try {
    const { orgId, page = 1, limit = 50, action, range } = req.query;
    if (!orgId) return res.status(400).json({ error: "orgId required" });

    // L-07 FIX: Cap limit at 100 and sanitize page number
    const safePage = Math.max(1, parseInt(page, 10) || 1);
    const safeLimit = Math.min(Math.max(1, parseInt(limit, 10) || 50), MAX_AUDIT_LIMIT);

    const query = { organization: orgId };

    if (action && action !== "all") {
      // L-07 FIX: Escape user-supplied regex metacharacters to prevent ReDoS / injection
      const escapedAction = escapeRegex(String(action).trim().slice(0, 100));
      if (escapedAction) {
        query.action = { $regex: escapedAction, $options: "i" };
      }
    }

    if (range && range !== "all") {
      const now = new Date();
      let since = new Date();
      if (range === "24h" || range === "today") since.setDate(now.getDate() - 1);
      else if (range === "7d") since.setDate(now.getDate() - 7);
      else if (range === "30d" || range === "1month") since.setDate(now.getDate() - 30);
      else if (range === "90d" || range === "3months") since.setDate(now.getDate() - 90);
      else if (range === "1year") since.setFullYear(now.getFullYear() - 1);
      query.createdAt = { $gte: since };
    }

    const logs = await AuditLog.find(query)
      .populate("actor", "walletAddress displayName")
      .sort({ createdAt: -1 })
      .skip((safePage - 1) * safeLimit)
      .limit(safeLimit);

    const total = await AuditLog.countDocuments(query);
    res.json({ logs, total, page: safePage, limit: safeLimit });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
