const express = require("express");
const router = express.Router();
const Transaction = require("../models/Transaction");
const { authenticate, requireRole } = require("../middleware/auth");

/// GET /api/reports/summary?orgId=xxx&range=6months — Financial summary for dashboard & reports
router.get("/summary", authenticate, requireRole(4), async (req, res) => {
  try {
    const { orgId, range } = req.query;
    if (!orgId) return res.status(400).json({ error: "orgId required" });

    const mongoose = require("mongoose");
    if (!mongoose.Types.ObjectId.isValid(orgId)) {
      return res.status(400).json({ error: "Invalid orgId" });
    }
    const orgObjectId = mongoose.Types.ObjectId.createFromHexString(orgId);

    // ── Date range handling (supports 1month/1m, 3months/3m, 6months/6m, 1year/1y, all) ──
    const now = new Date();
    const RANGE_MONTHS = {
      "1m": 1,
      "1month": 1,
      "3m": 3,
      "3months": 3,
      "6m": 6,
      "6months": 6,
      "1y": 12,
      "1year": 12,
    };
    const normalizedRange = typeof range === "string" ? range.trim().toLowerCase() : "";
    const monthCount = RANGE_MONTHS[normalizedRange] || 6;
    const rangeStart = new Date(now.getFullYear(), now.getMonth() - (monthCount - 1), 1);
    const applyDateFilter = Boolean(RANGE_MONTHS[normalizedRange]);
    const dateFilter = applyDateFilter ? { createdAt: { $gte: rangeStart } } : {};

    // Single round-trip: one $facet aggregation replaces six separate MongoDB queries
    // (income, expenses, pending count, approved count, on-chain count, monthly cash flow).
    const [facets] = await Transaction.aggregate([
      {
        $match: {
          organization: orgObjectId,
          status: { $in: ["approved", "pending_approval"] },
        },
      },
      {
        $facet: {
          approvedByType: [
            { $match: { status: "approved", ...dateFilter } },
            {
              $group: {
                _id: "$type",
                total: { $sum: "$amount" },
                count: { $sum: 1 },
                onChain: { $sum: { $cond: [{ $eq: ["$isRecordedOnChain", true] }, 1, 0] } },
              },
            },
          ],
          pending: [{ $match: { status: "pending_approval" } }, { $count: "n" }],
          // Monthly grouped cash flow for the selected period (defaults to last 6 calendar months)
          monthly: [
            { $match: { status: "approved", createdAt: { $gte: rangeStart } } },
            {
              $group: {
                _id: {
                  year: { $year: "$createdAt" },
                  month: { $month: "$createdAt" },
                  type: "$type",
                },
                total: { $sum: "$amount" },
              },
            },
            { $sort: { "_id.year": 1, "_id.month": 1 } },
          ],
        },
      },
    ]);

    const approvedByType = facets?.approvedByType || [];
    const monthlyRaw = facets?.monthly || [];
    const pendingCount = facets?.pending?.[0]?.n || 0;
    const incomeRow = approvedByType.find((r) => r._id === "income");
    const expenseRow = approvedByType.find((r) => r._id === "expense");
    const txCount = approvedByType.reduce((sum, r) => sum + (r.count || 0), 0);
    const onChainCount = approvedByType.reduce((sum, r) => sum + (r.onChain || 0), 0);

    const totalIncome = incomeRow?.total || 0;
    const totalExpenses = expenseRow?.total || 0;
    const balance = totalIncome - totalExpenses;

    // ── Build cashFlow array ─────────────────────────────────────────────────
    const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
                         "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

    // Initialise month slots for the requested range
    const cashFlowMap = {};
    for (let i = monthCount - 1; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${d.getMonth() + 1}`;
      cashFlowMap[key] = { month: MONTH_NAMES[d.getMonth()], income: 0, expense: 0 };
    }

    // Populate from aggregation results
    for (const row of monthlyRaw) {
      const key = `${row._id.year}-${row._id.month}`;
      if (cashFlowMap[key]) {
        cashFlowMap[key][row._id.type] += row.total;
      }
    }

    const cashFlow = Object.values(cashFlowMap);

    res.json({
      totalIncome,
      totalExpenses,
      balance,
      pendingApprovals: pendingCount,
      approvedTransactions: txCount,
      onChainTransactions: onChainCount,
      cashFlow,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/// GET /api/reports/by-category?orgId=xxx — Spending by category
router.get("/by-category", authenticate, requireRole(4), async (req, res) => {
  try {
    const { orgId } = req.query;
    if (!orgId) return res.status(400).json({ error: "orgId required" });

    const mongoose = require("mongoose");
    if (!mongoose.Types.ObjectId.isValid(orgId)) {
      return res.status(400).json({ error: "Invalid orgId" });
    }

    const breakdown = await Transaction.aggregate([
      {
        $match: {
          organization: mongoose.Types.ObjectId.createFromHexString(orgId),
          type: "expense",
          status: "approved",
        },
      },
      { $group: { _id: "$category", total: { $sum: "$amount" }, count: { $sum: 1 } } },
      { $sort: { total: -1 } },
    ]);

    res.json(breakdown);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/// GET /api/reports/export?orgId=xxx — Export transactions as JSON (can be converted to CSV on frontend)
router.get("/export", authenticate, requireRole(2), async (req, res) => {
  try {
    const { orgId, startDate, endDate } = req.query;
    if (!orgId) return res.status(400).json({ error: "orgId required" });

    const filter = { organization: orgId, status: "approved" };
    if (startDate || endDate) {
      filter.createdAt = {};
      if (startDate) filter.createdAt.$gte = new Date(startDate);
      if (endDate) filter.createdAt.$lte = new Date(endDate);
    }

    const transactions = await Transaction.find(filter)
      .populate("submittedBy", "walletAddress displayName")
      .sort({ createdAt: -1 });

    res.json(transactions);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
