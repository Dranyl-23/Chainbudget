const express = require("express");
const router = express.Router();
const Organization = require("../models/Organization");
const Transaction = require("../models/Transaction");
const Budget = require("../models/Budget");
const { sanitizePublicDocumentUrl } = require("../utils/urlValidation");

// ── GET /api/public/organizations ── List all active public organizations
router.get("/organizations", async (req, res) => {
  try {
    const orgs = await Organization.find({
      isActive: { $ne: false },
      isPrivate: { $ne: true },
    })
      .sort({ createdAt: -1 })
      .lean();
    if (!orgs.length) return res.json([]);

    const orgIds = orgs.map((o) => o._id);

    // Single aggregation to compute total approved and on-chain verified transactions per org
    const statsAgg = await Transaction.aggregate([
      {
        $match: {
          organization: { $in: orgIds },
          status: "approved",
        },
      },
      {
        $group: {
          _id: "$organization",
          totalApproved: { $sum: 1 },
          totalVerified: {
            $sum: { $cond: [{ $eq: ["$isRecordedOnChain", true] }, 1, 0] },
          },
        },
      },
    ]);

    const statsMap = new Map(statsAgg.map((s) => [s._id.toString(), s]));

    const results = orgs.map((org) => {
      const stats = statsMap.get(org._id.toString()) || { totalApproved: 0, totalVerified: 0 };
      let transparencyScore = 100;
      if (stats.totalApproved > 0) {
        transparencyScore = Math.round((stats.totalVerified / stats.totalApproved) * 100);
      } else if (!org.contractAddress) {
        transparencyScore = 50; // Penalty for no smart contract linked yet
      }

      return {
        _id: org._id,
        name: org.name,
        legalName: org.legalName || org.name,
        registrationNumber: org.registrationNumber || null,
        yearEstablished: org.yearEstablished || null,
        type: org.type,
        description: org.description,
        logoUrl: org.logoUrl,
        contractAddress: org.contractAddress,
        transparencyScore,
        isPrivate: org.isPrivate || false,
        verification: org.verification ? {
          status: org.verification.status || "legacy_unverified",
          tier: org.verification.tier || null,
          verifiedAt: org.verification.verifiedAt || null,
          dossierHash: org.verification.dossierHash || null,
          attestationTxHash: org.verification.attestationTxHash || null,
        } : { status: "legacy_unverified" },
      };
    });

    res.json(results);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/public/organizations/:orgId ── Fetch specific org details
router.get("/organizations/:orgId", async (req, res) => {
  try {
    const org = await Organization.findOne({
      _id: req.params.orgId,
      isActive: { $ne: false },
    }).lean();
    if (!org) return res.status(404).json({ error: "Organization not found or inactive" });
    if (org.isPrivate) {
      return res.status(403).json({ error: "This organization is private." });
    }

    const totalApproved = await Transaction.countDocuments({ organization: org._id, status: "approved" });
    const totalVerified = await Transaction.countDocuments({ organization: org._id, status: "approved", isRecordedOnChain: true });
    
    let transparencyScore = 100;
    if (totalApproved > 0) {
      transparencyScore = Math.round((totalVerified / totalApproved) * 100);
    } else if (!org.contractAddress) {
      transparencyScore = 50;
    }

    res.json({
      _id: org._id,
      name: org.name,
      legalName: org.legalName || org.name,
      registrationNumber: org.registrationNumber || null,
      yearEstablished: org.yearEstablished || null,
      type: org.type,
      description: org.description,
      logoUrl: org.logoUrl,
      contractAddress: org.contractAddress,
      transparencyScore,
      isPrivate: org.isPrivate || false,
      verification: org.verification ? {
        status: org.verification.status || "legacy_unverified",
        tier: org.verification.tier || null,
        verifiedAt: org.verification.verifiedAt || null,
        dossierHash: org.verification.dossierHash || null,
        attestationTxHash: org.verification.attestationTxHash || null,
      } : { status: "legacy_unverified" },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/public/organizations/:orgId/transactions ── Fetch public on-chain transactions only
router.get("/organizations/:orgId/transactions", async (req, res) => {
  try {
    const org = await Organization.findById(req.params.orgId).lean();
    if (!org || org.isActive === false) {
      return res.status(404).json({ error: "Organization not found or inactive" });
    }
    if (org.isPrivate) {
      return res.status(403).json({ error: "This organization is private. Transactions are restricted." });
    }

    // Only fetch APPROVED and ON-CHAIN transactions. Reject pending requests.
    const transactions = await Transaction.find({ 
      organization: req.params.orgId,
      status: "approved",
      isRecordedOnChain: true
    })
    .select("amount type description category budgetCategory createdAt blockchainTxHash onChainTxId")
    .sort({ createdAt: -1 })
    .limit(50);

    res.json(transactions);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/public/organizations/:orgId/budget ── Fetch public budget categories with real spent aggregation
router.get("/organizations/:orgId/budget", async (req, res) => {
  try {
    const org = await Organization.findById(req.params.orgId).lean();
    if (!org || org.isActive === false) {
      return res.status(404).json({ error: "Organization not found or inactive" });
    }
    if (org.isPrivate) {
      return res.status(403).json({ error: "This organization is private. Budget is restricted." });
    }

    const [budgets, txns] = await Promise.all([
      Budget.find({ organization: req.params.orgId })
        .select("name allocated color")
        .sort({ allocated: -1 })
        .lean(),
      Transaction.find({
        organization: req.params.orgId,
        type: "expense",
        status: "approved",
      })
        .select("amount category budgetCategory")
        .lean(),
    ]);

    const enrichedBudgets = budgets.map((b) => {
      const nameLower = (b.name || "").toLowerCase();
      const spent = txns
        .filter((t) => {
          const cat = (t.budgetCategory || t.category || "").toLowerCase();
          return cat === nameLower;
        })
        .reduce((sum, t) => sum + (t.amount || 0), 0);
      return {
        ...b,
        spent,
      };
    });

    res.json(enrichedBudgets);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/public/feed ── Fetch global latest verified transactions for the ticker
router.get("/feed", async (req, res) => {
  try {
    const transactions = await Transaction.find({ 
      status: "approved",
      isRecordedOnChain: true
    })
    .populate("organization", "name type isPrivate isActive")
    .select("amount type description createdAt blockchainTxHash organization")
    .sort({ createdAt: -1 })
    .limit(20);

    const publicTransactions = transactions
      .filter(t => t.organization && t.organization.isActive !== false && !t.organization.isPrivate)
      .slice(0, 10);

    res.json(publicTransactions);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
// ── GET /api/public/verify/:hash ── Verify a specific transaction by blockchain hash
router.get("/verify/:hash", async (req, res) => {
  try {
    const mongoose = require("mongoose");
    const { hash } = req.params;

    // Support querying by either blockchainTxHash or valid MongoDB ObjectId
    let query;
    if (hash.startsWith("0x")) {
      query = { blockchainTxHash: hash };
    } else if (mongoose.Types.ObjectId.isValid(hash)) {
      query = { _id: hash };
    } else {
      return res.status(400).json({ error: "Invalid transaction hash or ID format." });
    }

    const transaction = await Transaction.findOne(query)
      .populate("organization", "name isPrivate isActive contractAddress")
      .populate("submittedBy", "displayName walletAddress")
      .lean();

    if (!transaction || transaction.status !== "approved") {
      return res.status(404).json({ error: "Verified transaction not found on this system." });
    }

    if (transaction.organization && (transaction.organization.isPrivate || transaction.organization.isActive === false)) {
      return res.status(403).json({ error: "This transaction belongs to a private or inactive organization and cannot be publicly audited." });
    }

    // Fetch approval signatures from the separate Approval collection
    const Approval = require("../models/Approval");
    const approvals = await Approval.find({ transaction: transaction._id })
      .populate("approver", "displayName walletAddress")
      .lean();

    // Format a clean verification report
    const report = {
      isVerified: transaction.isRecordedOnChain && !!transaction.blockchainTxHash,
      transactionHash: transaction.blockchainTxHash,
      onChainTxId: transaction.onChainTxId,
      status: transaction.status,
      timestamp: transaction.createdAt,
      organizationName: transaction.organization?.name,
      contractAddress: transaction.organization?.contractAddress,
      amount: transaction.amount,
      type: transaction.type,
      category: transaction.category,
      budgetCategory: transaction.budgetCategory,
      description: transaction.description,
      receiptIpfsHash: transaction.documentHash || transaction.receiptIpfsHash || null, // Provide the raw receipt for auditing
      receiptUrl: sanitizePublicDocumentUrl(transaction.documentUrl || transaction.receiptUrl || null),
      documentHash: transaction.documentHash || transaction.receiptIpfsHash || null,
      documentUrl: sanitizePublicDocumentUrl(transaction.documentUrl || transaction.receiptUrl || null),
      submittedBy: transaction.submittedBy?.displayName || transaction.submittedBy?.walletAddress,
      signatures: approvals
        .filter((a) => a.action === "approved")
        .map((a) => ({
          name: a.approver?.displayName,
          wallet: a.approver?.walletAddress || a.walletAddress,
          // C-01: Never expose raw replayable EIP-712 signatures on unauthenticated endpoints
          signatureVerified: Boolean(a.digitalSignature),
          signatureFingerprint: a.digitalSignature
            ? `${a.digitalSignature.slice(0, 12)}...${a.digitalSignature.slice(-6)}`
            : null,
          action: a.action,
          date: a.createdAt,
        })),
    };

    res.json(report);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/public/protocol ── Dynamic live protocol & smart contract discovery endpoint
router.get("/protocol", async (req, res) => {
  try {
    // P1-7: Never expose private/keyed AMOY_RPC_URL on unauthenticated public endpoint
    const amoyRpc = process.env.PUBLIC_AMOY_RPC_URL || "https://rpc-amoy.polygon.technology";
    const masterContract = process.env.CONTRACT_ADDRESS || "";
    const daoContract = process.env.DAO_CONTRACT_ADDRESS || "";
    const sbtContract = process.env.SBT_CONTRACT_ADDRESS || "";

    res.json({
      success: true,
      network: {
        name: "Polygon Amoy (POS Testnet)",
        chainId: 80002,
        hexChainId: "0x13882",
        currency: "POL (Polygon Ecosystem Token)",
        rpcUrl: amoyRpc,
        explorerUrl: "https://amoy.polygonscan.com",
        consensus: "Bor + Heimdall (Proof-of-Stake)",
      },
      contracts: {
        masterTreasury: masterContract,
        daoGovernance: daoContract,
        sbtMembership: sbtContract,
      },
      relayer: {
        status: "active",
        type: "Sponsored Gasless Meta-Tx",
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
