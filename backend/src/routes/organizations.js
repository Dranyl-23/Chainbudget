const express = require("express");
const router = express.Router();
const Organization = require("../models/Organization");
const User = require("../models/User");
const Budget = require("../models/Budget");
const { authenticate, requireRole } = require("../middleware/auth");
const multer = require("multer");
const { uploadToPinata } = require("../utils/pinata");
const { sniffMime } = require("../utils/documentVault");

const ALLOWED_LOGO_MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);
const storage = multer.memoryStorage();

// M-06: Enforce MIME filter on organization logo uploads (reject SVG, HTML, executables)
const logoFileFilter = (req, file, cb) => {
  const allowed = ["image/jpeg", "image/jpg", "image/png", "image/webp"];
  if (allowed.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error("Only JPEG, PNG, and WebP images are allowed for organization logos"), false);
  }
};

const upload = multer({
  storage,
  fileFilter: logoFileFilter,
  limits: { fileSize: 2 * 1024 * 1024 }, // 2 MB limit for logos
});

/// POST /api/organizations — Create organization (legacy path, disabled by default per L-10)
router.post("/", authenticate, upload.single("logo"), async (req, res) => {
  try {
    // L-10: Disabled by default; only permitted when ALLOW_LEGACY_ORG_CREATE === "true"
    // and DISABLE_LEGACY_ORG_CREATE !== "true".
    if (
      process.env.ALLOW_LEGACY_ORG_CREATE !== "true" ||
      process.env.DISABLE_LEGACY_ORG_CREATE === "true"
    ) {
      return res.status(410).json({
        error: "LEGACY_ORG_CREATE_DISABLED",
        message: "Direct organization creation is disabled. Please use the multi-step verification flow.",
        redirect: "/organizations/new",
      });
    }

    // BUG-8 FIX: Whitelist fields instead of spreading raw req.body
    const { name, type, description, highValueThreshold, requiredApprovals, isPrivate, logoUrl: directLogoUrl } = req.body;
    if (!name || !type) {
      return res.status(400).json({ error: "name and type are required" });
    }

    if (!req.user.walletAddress) {
      return res.status(400).json({ error: "You must link a wallet before creating an organization." });
    }

    let logoUrl = directLogoUrl || "";
    if (req.file) {
      // M-06: Magic-byte sniffing prevents spoofed MIME uploads from being pinned publicly
      const detectedMime = sniffMime(req.file.buffer);
      if (!detectedMime || !ALLOWED_LOGO_MIMES.has(detectedMime)) {
        return res.status(400).json({
          error: "Invalid logo file contents. Only JPEG, PNG, and WebP raster images are allowed.",
        });
      }
      try {
        const { url } = await uploadToPinata(req.file.buffer, req.file.originalname);
        logoUrl = url;
      } catch (uploadErr) {
        console.error("Error uploading logo to IPFS:", uploadErr);
        // Fallback or just ignore logo if IPFS fails
        logoUrl = directLogoUrl || "";
      }
    }

    const org = new Organization({
      name,
      type,
      description: description || "",
      logoUrl: logoUrl,
      highValueThreshold: highValueThreshold || 10000,
      requiredApprovals: requiredApprovals || 2,
      isPrivate: isPrivate === true || isPrivate === "true",
      createdBy: req.user._id,
      verification: {
        status: "legacy_unverified",
      },
    });
    await org.save();

    // Add creator to organization as Level 1
    req.user.memberships.push({
      organization: org._id,
      roleLevel: 1,
      roleLabel: "Founder",
    });
    await req.user.save();

    // Create default Template Budget Categories
    const templateBudgets = [
      { name: "Events & Activities", allocated: 0, color: "#6B55D9" },
      { name: "Operations & Supplies", allocated: 0, color: "#10B981" },
      { name: "Marketing", allocated: 0, color: "#F59E0B" },
      { name: "Emergency Fund", allocated: 0, color: "#E05C5C" }
    ];

    for (const b of templateBudgets) {
      const budget = new Budget({
        organization: org._id,
        name: b.name,
        allocated: b.allocated,
        color: b.color
      });
      await budget.save();
    }

    res.status(201).json(org);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/// GET /api/organizations — List organizations the user belongs to
router.get("/", authenticate, async (req, res) => {
  try {
    let orgs;
    if (req.user.isSuperAdmin) {
      orgs = await Organization.find().sort({ createdAt: -1 });
    } else {
      const orgIds = (req.user.memberships || [])
        .filter((m) => m.isActive)
        .map((m) => m.organization?._id || m.organization);

      orgs = await Organization.find({ _id: { $in: orgIds }, isActive: { $ne: false } });
    }
    res.json(orgs);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/// GET /api/organizations/:orgId — Get single organization details
router.get("/:orgId", authenticate, requireRole(4), async (req, res) => {
  try {
    const org = await Organization.findById(req.params.orgId);
    if (!org) return res.status(404).json({ error: "Organization not found" });
    res.json(org);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/// GET /api/organizations/:orgId/members — List members of an org
// M-02: Never expose asgardeoId; strip email/PII for Level 4 public viewers.
router.get("/:orgId/members", authenticate, requireRole(4), async (req, res) => {
  try {
    const targetOrgId = req.params.orgId.toString();
    const users = await User.find({
      isActive: { $ne: false },
      memberships: {
        $elemMatch: {
          organization: req.params.orgId,
          isActive: true,
        },
      },
    })
      .select("-asgardeoId -nonce -nonceExpiresAt -pushTokens -notificationPreferences -encryptedPrivateKey -encryptedMnemonic -keyExportNonce -keyExportNonceExpiresAt")
      .lean();

    const isViewer = !req.user.isSuperAdmin && (req.roleLevel === undefined || req.roleLevel >= 4);

    const scopedUsers = req.user.isSuperAdmin
      ? users
      : users.map((u) => {
          const scopedMemberships = (u.memberships || []).filter(
            (m) => m.isActive !== false && (m.organization?._id || m.organization)?.toString() === targetOrgId
          );
          if (isViewer) {
            return {
              _id: u._id,
              displayName: u.displayName,
              walletAddress: u.walletAddress,
              avatarUrl: u.avatarUrl,
              memberships: scopedMemberships,
            };
          }
          return {
            ...u,
            memberships: scopedMemberships,
          };
        });

    res.json(scopedUsers);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/// PATCH /api/organizations/:orgId — Update (Level 1 only)
router.patch("/:orgId", authenticate, requireRole(1), async (req, res) => {
  try {
    // Whitelist & validate allowed fields to prevent mass assignment or governance tampering
    const { isSafeDocumentUrl } = require("../utils/urlValidation");
    const { name, description, highValueThreshold, requiredApprovals, isPrivate, logoUrl, contractAddress } = req.body;
    const allowedUpdates = {};
    if (name !== undefined) {
      if (typeof name !== "string" || !name.trim() || name.trim().length > 140) {
        return res.status(400).json({ error: "Organization name must be 1-140 characters" });
      }
      allowedUpdates.name = name.trim();
    }
    if (description !== undefined) {
      if (typeof description !== "string" || description.length > 2000) {
        return res.status(400).json({ error: "Description must be under 2000 characters" });
      }
      allowedUpdates.description = description;
    }
    if (highValueThreshold !== undefined) {
      const parsedThreshold = Number(highValueThreshold);
      if (!Number.isFinite(parsedThreshold) || parsedThreshold < 0) {
        return res.status(400).json({ error: "highValueThreshold must be a finite non-negative number" });
      }
      allowedUpdates.highValueThreshold = parsedThreshold;
    }
    if (requiredApprovals !== undefined) {
      const parsedReq = Number(requiredApprovals);
      if (!Number.isInteger(parsedReq) || parsedReq < 1 || parsedReq > 10) {
        return res.status(400).json({ error: "requiredApprovals must be an integer between 1 and 10" });
      }
      allowedUpdates.requiredApprovals = parsedReq;
    }
    if (isPrivate !== undefined) {
      if (typeof isPrivate !== "boolean") {
        return res.status(400).json({ error: "isPrivate must be a boolean" });
      }
      allowedUpdates.isPrivate = isPrivate;
    }
    if (logoUrl !== undefined) {
      if (logoUrl === "" || logoUrl === null) {
        allowedUpdates.logoUrl = "";
      } else if (typeof logoUrl === "string" && isSafeDocumentUrl(logoUrl)) {
        allowedUpdates.logoUrl = logoUrl.trim();
      } else {
        return res.status(400).json({ error: "logoUrl must be a safe HTTPS, /uploads, or raster data image URL" });
      }
    }
    if (contractAddress !== undefined) {
      const { ethers } = require("ethers");
      if (contractAddress === "" || contractAddress === null) {
        allowedUpdates.contractAddress = "";
      } else if (typeof contractAddress === "string" && ethers.isAddress(contractAddress)) {
        allowedUpdates.contractAddress = ethers.getAddress(contractAddress);
      } else {
        return res.status(400).json({ error: "contractAddress must be a valid Ethereum address" });
      }
    }

    const org = await Organization.findByIdAndUpdate(
      req.params.orgId,
      allowedUpdates,
      { new: true, runValidators: true }
    );
    if (!org) return res.status(404).json({ error: "Organization not found" });

    const io = req.app.get("io");
    if (io) {
      io.to(`org:${org._id}`).emit("org_updated", {
        orgId: org._id,
        name: org.name,
        logoUrl: org.logoUrl,
      });
    }

    res.json(org);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/// POST /api/organizations/:orgId/submit-liquidation — Org Admin submits liquidation
router.post("/:orgId/submit-liquidation", authenticate, requireRole(2), async (req, res) => {
  try {
    const org = await Organization.findById(req.params.orgId);
    if (!org) return res.status(404).json({ error: "Organization not found" });
    if (org.liquidationStatus === "pending") return res.status(400).json({ error: "Liquidation already pending" });
    
    org.liquidationStatus = "pending";
    await org.save();
    
    res.json({ success: true, organization: org });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/// POST /api/organizations/:orgId/approve-liquidation (and /:orgId/liquidate/approve) — SuperAdmin approves & replenishes
router.post(["/:orgId/approve-liquidation", "/:orgId/liquidate/approve"], authenticate, async (req, res) => {
  try {
    // Only SuperAdmin can approve
    if (!req.user.isSuperAdmin) {
      return res.status(403).json({ error: "Only SuperAdmin can approve liquidations" });
    }

    // L-06 FIX: Atomic status transition with precondition (`liquidationStatus: "pending" -> "none"`)
    // prevents concurrent double-approval and double budget replenishment.
    const org = await Organization.findOneAndUpdate(
      { _id: req.params.orgId, liquidationStatus: "pending" },
      { $set: { liquidationStatus: "none" } },
      { new: true }
    );
    if (!org) {
      const existing = await Organization.findById(req.params.orgId).select("_id liquidationStatus").lean();
      if (!existing) return res.status(404).json({ error: "Organization not found" });
      return res.status(409).json({
        error: "No pending liquidation to approve (or liquidation was already approved).",
      });
    }

    // 2. Automated Budget Replenishment (Record Income Off-Chain)
    const Transaction = require("../models/Transaction");
    const txn = new Transaction({
      organization: org._id,
      submittedBy: req.user._id, // SuperAdmin triggered
      type: "income",
      amount: org.subsidyAmount || 50000,
      description: org.type === "student_org" ? "Automated Semester Subsidy Replenishment" : "Automated Budget Replenishment & Audit Clearance",
      category: org.type === "student_org" ? "University Subsidy" : "Budget Replenishment",
      isHighValue: false,
      status: "approved",
      executed: true
    });
    await txn.save();

    // 3. Automated On-Chain Transfer (Symbolic Gas Subsidy) via centralized nonce-queued signer (M-13)
    if (org.contractAddress && require("ethers").ethers.isAddress(org.contractAddress)) {
      try {
        const { ethers } = require("ethers");
        const { getRelayerWallet, sendManagedTransaction } = require("../services/signer");
        if (getRelayerWallet()) {
          const { txResponse } = await sendManagedTransaction(
            async ({ wallet, nonce }) =>
              wallet.sendTransaction({
                to: ethers.getAddress(org.contractAddress),
                value: ethers.parseEther("0.01"),
                nonce,
              }),
            { waitForReceipt: false }
          );

          // Don't wait for wait() to prevent blocking
          txn.blockchainTxHash = txResponse.hash;
          await txn.save();
        }
      } catch (chainErr) {
        console.error("Failed to send on-chain subsidy:", chainErr.message);
      }
    }

    res.json({ success: true, organization: org, transaction: txn });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
