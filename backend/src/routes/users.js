const express = require("express");
const mongoose = require("mongoose");
const router = express.Router();
const User = require("../models/User");
const Organization = require("../models/Organization");
const Notification = require("../models/Notification");
const OrgInvitation = require("../models/OrgInvitation");
const { authenticate, requireRole, requireSuperAdmin } = require("../middleware/auth");
const { inviteLookupRateLimiter } = require("../middleware/security");
const { ethers } = require("ethers");
const crypto = require("crypto");
const { sendEmail, escapeHtml } = require("../services/email");
const { getProvider } = require("../services/signer");

const INVITE_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const INVITE_BASE_URL = (process.env.WEB_APP_URL || process.env.FRONTEND_URL || "https://www.chainbudget.cc").replace(/\/+$/, "");

// L-09: Strict avatar URL allow-list; explicitly rejects SVG data URIs, http://, and arbitrary external hosts
const DEFAULT_ALLOWED_AVATAR_HOSTS = [
  "gateway.pinata.cloud",
  "ipfs.io",
  "lh3.googleusercontent.com",
  "avatars.githubusercontent.com",
  "res.cloudinary.com",
];
const SAFE_RASTER_DATA_URI_RE =
  /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const MAX_AVATAR_DATA_URI_LENGTH = 2_200_000;

function getAllowedAvatarHosts() {
  const extra = (process.env.ALLOWED_AVATAR_HOSTS || "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  return new Set([...DEFAULT_ALLOWED_AVATAR_HOSTS, ...extra]);
}

function isAllowedAvatarUrl(avatarUrl) {
  if (typeof avatarUrl !== "string") return false;
  const trimmed = avatarUrl.trim();
  if (trimmed === "") return true;
  if (trimmed.length > MAX_AVATAR_DATA_URI_LENGTH) return false;

  // Reject any SVG data URI or non-raster data URI
  if (trimmed.toLowerCase().startsWith("data:")) {
    return SAFE_RASTER_DATA_URI_RE.test(trimmed);
  }

  // Allow relative same-origin signed /uploads/... paths without traversal
  if (trimmed.startsWith("/uploads/")) {
    if (trimmed.includes("..") || trimmed.includes("\\") || /\s/.test(trimmed)) return false;
    return true;
  }

  // Only allow HTTPS on explicitly allow-listed image hosts (no http://, javascript:, or arbitrary hosts)
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    return getAllowedAvatarHosts().has(host);
  } catch {
    return false;
  }
}

/// GET /api/users/invitations — List pending officer consent invitations for current user (L-28)
router.get("/invitations", authenticate, async (req, res) => {
  try {
    if (!req.user.email) {
      return res.json({ invitations: [] });
    }
    const now = new Date();
    const invitations = await OrgInvitation.find({
      email: req.user.email.toLowerCase(),
      status: "pending",
      expiresAt: { $gt: now },
    })
      .populate("organization", "name type logoUrl")
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();
    res.json({ invitations });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/// POST /api/users/invitations/accept-token — Accept an officer invitation by one-time token (L-28)
router.post("/invitations/accept-token", authenticate, async (req, res) => {
  try {
    const rawToken = typeof req.body?.token === "string" ? req.body.token.trim() : "";
    if (!rawToken || !/^[a-f0-9]{64}$/i.test(rawToken)) {
      return res.status(400).json({ error: "Valid 64-character invitation token is required." });
    }
    if (!req.user.email) {
      return res.status(400).json({ error: "Account email is required to accept an officer invitation." });
    }

    const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
    const now = new Date();
    const invitation = await OrgInvitation.findOneAndUpdate(
      {
        tokenHash,
        email: req.user.email.toLowerCase(),
        status: "pending",
        expiresAt: { $gt: now },
      },
      {
        $set: {
          status: "accepted",
          respondedAt: now,
          acceptedBy: req.user._id,
        },
      },
      { new: true }
    );

    if (!invitation) {
      return res.status(404).json({ error: "Invitation not found, already used, expired, or does not match your email." });
    }

    const user = await User.findById(req.user._id);
    if (!user) return res.status(404).json({ error: "User not found" });

    const alreadyMember = (user.memberships || []).some(
      (m) => String(m.organization) === String(invitation.organization)
    );
    if (!alreadyMember) {
      user.memberships.push({
        organization: invitation.organization,
        roleLevel: invitation.roleLevel || 2,
        roleLabel: invitation.roleLabel || "Officer",
        isActive: true,
      });
      await user.save();
    }

    res.json({
      success: true,
      invitationId: invitation._id,
      organization: invitation.organization,
      roleLevel: invitation.roleLevel,
      roleLabel: invitation.roleLabel,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/// POST /api/users/invitations/:invitationId/accept — Explicitly accept an officer invitation (L-28)
router.post("/invitations/:invitationId/accept", authenticate, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.invitationId)) {
      return res.status(404).json({ error: "Invitation not found" });
    }
    if (!req.user.email) {
      return res.status(400).json({ error: "Account email is required to accept invitations." });
    }

    const now = new Date();
    const invitation = await OrgInvitation.findOneAndUpdate(
      {
        _id: req.params.invitationId,
        email: req.user.email.toLowerCase(),
        status: "pending",
        expiresAt: { $gt: now },
      },
      {
        $set: {
          status: "accepted",
          respondedAt: now,
          acceptedBy: req.user._id,
        },
      },
      { new: true }
    );

    if (!invitation) {
      return res.status(409).json({ error: "Invitation is no longer pending, has expired, or belongs to another account." });
    }

    const user = await User.findById(req.user._id);
    if (!user) return res.status(404).json({ error: "User not found" });

    const alreadyMember = (user.memberships || []).some(
      (m) => String(m.organization) === String(invitation.organization)
    );
    if (!alreadyMember) {
      user.memberships.push({
        organization: invitation.organization,
        roleLevel: invitation.roleLevel || 2,
        roleLabel: invitation.roleLabel || "Officer",
        isActive: true,
      });
      await user.save();
    }

    res.json({
      success: true,
      invitation,
      memberships: user.memberships,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/// POST /api/users/invitations/:invitationId/decline — Explicitly decline an officer invitation (L-28)
router.post("/invitations/:invitationId/decline", authenticate, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.invitationId)) {
      return res.status(404).json({ error: "Invitation not found" });
    }
    if (!req.user.email) {
      return res.status(400).json({ error: "Account email is required to decline invitations." });
    }

    const invitation = await OrgInvitation.findOneAndUpdate(
      {
        _id: req.params.invitationId,
        email: req.user.email.toLowerCase(),
        status: "pending",
      },
      {
        $set: {
          status: "declined",
          respondedAt: new Date(),
        },
      },
      { new: true }
    );

    if (!invitation) {
      return res.status(409).json({ error: "Invitation is no longer pending or belongs to another account." });
    }

    res.json({ success: true, invitation });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/// GET /api/users/me — Current user profile
router.get("/me", authenticate, async (req, res) => {
  try {
    await req.user.populate("memberships.organization", "name type logoUrl");
    const formatted = {
      id: req.user._id,
      _id: req.user._id,
      walletAddress: req.user.walletAddress,
      displayName: req.user.displayName,
      email: req.user.email,
      avatarUrl: req.user.avatarUrl,
      linkedWallets: req.user.linkedWallets,
      isSuperAdmin: req.user.isSuperAdmin,
      memberships: req.user.memberships,
    };
    res.json({ user: formatted, ...formatted });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/// GET /api/users/me/balance — Fetch user's MATIC balance from blockchain
router.get("/me/balance", authenticate, async (req, res) => {
  try {
    if (!req.user.walletAddress) {
      return res.json({ balance: "0.0" });
    }
    const provider = getProvider();
    const balanceWei = await provider.getBalance(req.user.walletAddress);
    const balanceMatic = ethers.formatEther(balanceWei);
    res.json({ balance: balanceMatic });
  } catch (err) {
    console.error("Failed to fetch balance:", err);
    res.status(500).json({ error: "Failed to fetch on-chain balance" });
  }
});

function sharesActiveOrg(caller, target) {
  if (!caller || !target) return false;
  if (caller.isSuperAdmin) return true;
  if (caller._id && target._id && caller._id.toString() === target._id.toString()) return true;
  const callerOrgs = new Set(
    (caller.memberships || [])
      .filter((m) => m.isActive !== false && m.organization)
      .map((m) => (m.organization._id || m.organization).toString())
  );
  if (callerOrgs.size === 0) return false;
  return (target.memberships || []).some(
    (m) =>
      m.isActive !== false &&
      m.organization &&
      callerOrgs.has((m.organization._id || m.organization).toString())
  );
}

/// GET /api/users/by-wallet/:walletAddress — Look up shared-org member profile by wallet address
// M-01: Restricted to shared-org members (or SuperAdmin / self); never returns email.
router.get("/by-wallet/:walletAddress", authenticate, async (req, res) => {
  try {
    const addr = req.params.walletAddress.toLowerCase().trim();
    const user = await User.findOne({
      $or: [{ walletAddress: addr }, { linkedWallets: addr }],
    })
      .select("displayName walletAddress memberships")
      .lean();
    if (!user || !sharesActiveOrg(req.user, user)) {
      return res.status(404).json({ error: "User not found" });
    }
    res.json({
      _id: user._id,
      displayName: user.displayName,
      walletAddress: user.walletAddress,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/// GET /api/users/by-email/:email — Look up shared-org member profile by email
// M-01: Restricted to shared-org members (or SuperAdmin / self); never echoes email back.
router.get("/by-email/:email", authenticate, async (req, res) => {
  try {
    const user = await User.findOne({ email: req.params.email.toLowerCase().trim() })
      .select("displayName walletAddress memberships")
      .lean();
    if (!user || !sharesActiveOrg(req.user, user)) {
      return res.status(404).json({ error: "User not found" });
    }
    res.json({
      _id: user._id,
      displayName: user.displayName,
      walletAddress: user.walletAddress,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/// PUT /api/users/me — Update current user profile
router.put("/me", authenticate, async (req, res) => {
  try {
    const { displayName, avatarUrl, linkedWallets } = req.body;
    const user = await User.findById(req.user._id);
    if (!user) return res.status(404).json({ error: "User not found" });

    if (displayName !== undefined) user.displayName = displayName;
    if (avatarUrl !== undefined) {
      if (!isAllowedAvatarUrl(avatarUrl)) {
        return res.status(400).json({
          error:
            "Invalid avatar URL. Must be empty, a signed /uploads/ path, a PNG/JPEG/WebP/GIF data URI, or an HTTPS URL on an allowed image host.",
        });
      }
      user.avatarUrl = avatarUrl;
    }
    
    // Security: Do not allow adding unverified wallet addresses via PUT /me.
    // New secondary wallets must be cryptographically verified via POST /api/auth/link-wallet.
    // Only allow filtering/removing already-verified wallets from linkedWallets.
    if (linkedWallets && Array.isArray(linkedWallets)) {
      const existingSet = new Set((user.linkedWallets || []).map((w) => w.toLowerCase()));
      user.linkedWallets = linkedWallets
        .map((w) => (typeof w === "string" ? w.toLowerCase() : ""))
        .filter((w) => w && existingSet.has(w));
    }

    await user.save();
    await user.populate("memberships.organization", "name type logoUrl");
    const formatted = {
      id: user._id,
      _id: user._id,
      walletAddress: user.walletAddress,
      displayName: user.displayName,
      email: user.email,
      avatarUrl: user.avatarUrl,
      linkedWallets: user.linkedWallets,
      isSuperAdmin: user.isSuperAdmin,
      memberships: user.memberships,
    };
    res.json({ user: formatted, ...formatted });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/// GET /api/users/:orgId/members — List members of an org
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

    // Scope memberships to the requested organization to prevent cross-org membership enumeration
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

/// GET /api/users/:orgId/invite-lookup?identifier=<email_or_wallet>
/// Org-admin (Level 1 / SuperAdmin) rate-limited lookup for auto-populating Name when inviting.
/// Preserves M-01: requires Level 1 authority for :orgId, rate-limited, and never exposes email or external orgs.
router.get(
  "/:orgId/invite-lookup",
  authenticate,
  requireRole(1),
  inviteLookupRateLimiter,
  async (req, res) => {
    try {
      const raw = typeof req.query.identifier === "string" ? req.query.identifier.trim() : "";
      if (!raw) {
        return res.status(400).json({ found: false, error: "identifier query parameter is required" });
      }

      const idLower = raw.toLowerCase();
      const isWallet = ethers.isAddress(idLower);
      const isEmail = !isWallet && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(idLower);
      if (!isWallet && !isEmail) {
        return res.status(400).json({
          found: false,
          error: "identifier must be a valid email address or 0x wallet address",
        });
      }

      const user = await User.findOne(
        isWallet
          ? { $or: [{ walletAddress: idLower }, { linkedWallets: idLower }] }
          : { email: idLower }
      )
        .select("displayName walletAddress memberships")
        .lean();

      if (!user) {
        return res.json({
          found: false,
          displayName: "",
          hasWallet: false,
          alreadyMember: false,
        });
      }

      const rawName = typeof user.displayName === "string" ? user.displayName.trim() : "";
      const displayName = rawName === "New User" || rawName === "New Member" ? "" : rawName;
      const alreadyMember = Boolean(
        Array.isArray(user.memberships) &&
          user.memberships.some(
            (m) =>
              m &&
              m.organization &&
              m.organization.toString() === String(req.params.orgId) &&
              m.isActive !== false
          )
      );

      return res.json({
        found: true,
        displayName,
        hasWallet: Boolean(user.walletAddress),
        alreadyMember,
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

/// POST /api/users/:orgId/invite — Invite/add a member (Level 1 only)
router.post("/:orgId/invite", authenticate, requireRole(1), async (req, res) => {
  try {
    const { identifier, displayName, roleLevel, roleLabel } = req.body;
    if (!identifier || !roleLevel) {
      return res.status(400).json({ error: "identifier and roleLevel required" });
    }
    const parsedRoleLevel = Number(roleLevel);
    if (!Number.isInteger(parsedRoleLevel) || parsedRoleLevel < 1 || parsedRoleLevel > 4) {
      return res.status(400).json({ error: "roleLevel must be an integer between 1 and 4" });
    }

    const idLower = String(identifier).toLowerCase().trim();
    const isWallet = ethers.isAddress(idLower);
    if (!isWallet && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(idLower)) {
      return res.status(400).json({ error: "identifier must be a valid email address or 0x wallet address" });
    }

    let user = await User.findOne(
      isWallet
        ? { $or: [{ walletAddress: idLower }, { linkedWallets: idLower }] }
        : { email: idLower }
    );
    
    if (!user) {
      // Pre-create the user. The wallet will be auto-generated upon first login via Asgardeo if they registered with email.
      const newUserObj = { displayName: displayName || "New Member" };
      if (isWallet) newUserObj.walletAddress = idLower;
      else newUserObj.email = idLower;
      
      user = new User(newUserObj);
    } else {
      if (
        displayName &&
        (!user.displayName || user.displayName === "New User" || user.displayName === "New Member")
      ) {
        user.displayName = String(displayName).trim();
      }
    }

    // Check for existing membership
    const existing = user.memberships.find(
      (m) => m.organization.toString() === req.params.orgId
    );

    if (existing) {
      existing.roleLevel = roleLevel;
      existing.roleLabel = roleLabel;
      existing.isActive = true;
    } else {
      user.memberships.push({
        organization: req.params.orgId,
        roleLevel,
        roleLabel,
      });
    }

    let inviteToken = null;
    if (!isWallet && !user.walletAddress && !user.asgardeoId) {
      inviteToken = crypto.randomBytes(32).toString("hex");
      user.inviteTokenHash = crypto.createHash("sha256").update(inviteToken).digest("hex");
      user.inviteTokenExpiresAt = new Date(Date.now() + INVITE_TTL_MS);
    }

    await user.save();

    // Create in-app Notification and emit real-time WebSocket events
    try {
      const org = await Organization.findById(req.params.orgId).select("name").lean();
      const orgName = org ? org.name : "Organization";
      const roleName = roleLabel || `Level ${roleLevel} Member`;
      const inviterName = req.user.displayName || "An administrator";

      const notif = new Notification({
        organization: req.params.orgId,
        recipientUser: user._id,
        title: `Welcome to ${orgName}! 🎉`,
        message: `${inviterName} has added you to ${orgName} as ${roleName}. You can now view and participate in this organization.`,
        type: "system",
        readBy: [],
      });
      await notif.save();

      const io = req.app.get("io");
      if (io) {
        // Emit notification ONLY to the invited user's personal channel
        if (user._id) {
          io.to(`user:${user._id.toString()}`).emit("new_notification", notif);
          io.to(`user:${user._id.toString()}`).emit("notification", notif);
          io.to(`user:${user._id.toString()}`).emit("user_updated", { userId: user._id.toString(), orgId: req.params.orgId });
        }
        // Emit org membership directory update to the org room (without the personal welcome notification)
        io.to(`org:${req.params.orgId}`).emit("org_membership_updated", { orgId: req.params.orgId });
      }

      // Dispatch Mobile Push Notification to the invited user's status bar
      try {
        const NotificationService = require("../services/notificationService");
        NotificationService.sendPush([user._id.toString()], {
          title: `Welcome to ${orgName}! 🎉`,
          body: `${inviterName} added you to ${orgName} as ${roleName}.`,
          channelId: "chainbudget-default",
          data: {
            orgId: req.params.orgId,
            screen: "Dashboard",
          },
        });
      } catch (pushErr) {
        console.warn("[invite] Push notification dispatch warning:", pushErr.message);
      }
    } catch (notifErr) {
      console.warn("[invite] In-app notification creation failed (non-fatal):", notifErr.message);
    }

    // Send invite email notification (non-fatal — invite succeeds even if email fails)
    const recipientEmail = isWallet ? null : idLower;
    if (recipientEmail) {
      try {
        const org = await Organization.findById(req.params.orgId).select("name").lean();
        const orgName = org ? org.name : "your organization";
        const roleName = roleLabel || `Level ${roleLevel} Member`;
        const inviterName = req.user.displayName || "An administrator";

        await sendEmail(
          recipientEmail,
          `You've been added to ${orgName} on ChainBudget`,
          `
<!DOCTYPE html>
<html>
<body style="margin:0;padding:0;background:#09090b;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#09090b;padding:40px 0;">
    <tr><td align="center">
      <table width="520" cellpadding="0" cellspacing="0" style="background:#111113;border-radius:16px;border:1px solid rgba(255,255,255,0.08);overflow:hidden;">
        <!-- Header -->
        <tr><td style="background:linear-gradient(135deg,#1a0a2e,#16082a);padding:32px;text-align:center;">
          <div style="font-size:28px;font-weight:800;color:#e879f9;letter-spacing:-0.5px;">ChainBudget</div>
          <div style="font-size:13px;color:rgba(255,255,255,0.4);margin-top:4px;">Transparent On-Chain Budgets</div>
        </td></tr>
        <!-- Body -->
        <tr><td style="padding:32px;">
          <p style="margin:0 0 8px;font-size:22px;font-weight:700;color:#ffffff;">You've been invited! 🎉</p>
          <p style="margin:0 0 24px;font-size:14px;color:rgba(255,255,255,0.5);line-height:1.6;">
            <strong style="color:rgba(255,255,255,0.8);">${escapeHtml(inviterName)}</strong> has added you to
            <strong style="color:#e879f9;">${escapeHtml(orgName)}</strong> as a
            <strong style="color:rgba(255,255,255,0.8);">${escapeHtml(roleName)}</strong>.
          </p>
          <!-- Divider -->
          <div style="border-top:1px solid rgba(255,255,255,0.08);margin:24px 0;"></div>
          <!-- Steps -->
          <p style="margin:0 0 16px;font-size:13px;font-weight:700;color:rgba(255,255,255,0.4);text-transform:uppercase;letter-spacing:1px;">Getting started</p>
          ${[
            ['1', 'Download the ChainBudget mobile app on your phone'],
            ['2', 'Tap <strong style="color:#e879f9;">Create Account</strong>'],
            ['3', `Enter your email: <strong style="color:#e879f9;">${escapeHtml(recipientEmail)}</strong>`],
            ['4', 'Your secure wallet will be created automatically'],
          ].map(([n, text]) => `
          <table cellpadding="0" cellspacing="0" style="margin-bottom:12px;width:100%;">
            <tr>
              <td style="width:32px;height:32px;background:rgba(168,85,247,0.15);border-radius:50%;text-align:center;vertical-align:middle;">
                <span style="color:#a855f7;font-weight:700;font-size:13px;">${n}</span>
              </td>
              <td style="padding-left:12px;font-size:14px;color:rgba(255,255,255,0.7);line-height:1.5;">${text}</td>
            </tr>
          </table>`).join('')}
          ${inviteToken ? `
          <div style="margin-top:24px;text-align:center;">
            <a href="${INVITE_BASE_URL}/invite#token=${encodeURIComponent(inviteToken)}" style="display:inline-block;background:#a855f7;color:#ffffff;font-weight:700;font-size:14px;text-decoration:none;border-radius:12px;padding:14px 28px;">Accept invitation</a>
            <p style="margin:12px 0 0;font-size:12px;color:rgba(255,255,255,0.35);">This link expires in 14 days and works once.</p>
          </div>` : ""}
          <!-- Important note -->
          <div style="margin-top:24px;background:rgba(251,191,36,0.07);border:1px solid rgba(251,191,36,0.2);border-radius:12px;padding:14px;">
            <p style="margin:0;font-size:13px;color:rgba(251,191,36,0.9);line-height:1.6;">
              ⚠️ <strong>Use this exact email address when registering:</strong><br/>
              <span style="font-family:monospace;font-size:14px;color:#fbbf24;">${escapeHtml(recipientEmail)}</span><br/>
              This links your wallet to your membership in ${escapeHtml(orgName)}.
            </p>
          </div>
        </td></tr>
        <!-- Footer -->
        <tr><td style="padding:20px 32px;border-top:1px solid rgba(255,255,255,0.06);text-align:center;">
          <p style="margin:0;font-size:12px;color:rgba(255,255,255,0.25);">Your private key is generated on your device and never shared with anyone.</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`
        );
      } catch (emailErr) {
        console.warn("[invite] Email notification failed (non-fatal):", emailErr.message);
      }
    }

    const scopedMember = {
      _id: user._id,
      displayName: user.displayName,
      email: user.email,
      walletAddress: user.walletAddress,
      avatarUrl: user.avatarUrl,
      memberships: (user.memberships || []).filter(
        (m) => (m.organization?._id || m.organization)?.toString() === req.params.orgId.toString()
      ),
    };
    res.status(201).json({ message: "Member added/updated", user: scopedMember });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/// PUT /api/users/:orgId/members/:userId/role — Update member role (Level 1 only)
router.put(
  "/:orgId/members/:userId/role",
  authenticate,
  requireRole(1),
  async (req, res) => {
    try {
      const { roleLevel, roleLabel } = req.body;
      const parsedRoleLevel = Number(roleLevel);
      if (!Number.isInteger(parsedRoleLevel) || parsedRoleLevel < 1 || parsedRoleLevel > 4) {
        return res.status(400).json({ error: "roleLevel must be an integer between 1 and 4" });
      }

      const user = await User.findById(req.params.userId);
      if (!user) return res.status(404).json({ error: "User not found" });

      const membership = user.memberships.find(
        (m) => m.organization.toString() === req.params.orgId
      );
      if (!membership) return res.status(404).json({ error: "Membership not found" });

      membership.roleLevel = parsedRoleLevel;
      if (roleLabel) membership.roleLabel = roleLabel;
      membership.isActive = true;
      await user.save();

      const scopedMember = {
        _id: user._id,
        displayName: user.displayName,
        email: user.email,
        walletAddress: user.walletAddress,
        avatarUrl: user.avatarUrl,
        memberships: (user.memberships || []).filter(
          (m) => (m.organization?._id || m.organization)?.toString() === req.params.orgId.toString()
        ),
      };
      res.json({ message: "Member role updated", user: scopedMember });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

/// DELETE /api/users/:orgId/members/:userId — Remove member (Level 1 only)
router.delete(
  "/:orgId/members/:userId",
  authenticate,
  requireRole(1),
  async (req, res) => {
    try {
      const user = await User.findById(req.params.userId);
      if (!user) return res.status(404).json({ error: "User not found" });

      const membership = user.memberships.find(
        (m) => m.organization.toString() === req.params.orgId
      );
      if (membership) membership.isActive = false;
      await user.save();

      res.json({ message: "Member removed" });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

/// POST /api/users/push-token — Register or refresh an Expo push token for a device
/// Called by mobile app after login; safe to call on every login (deduplicates).
router.post("/push-token", authenticate, async (req, res) => {
  try {
    const { token, platform } = req.body;
    if (!token || !platform) {
      return res.status(400).json({ error: "token and platform are required" });
    }
    if (!["ios", "android"].includes(platform)) {
      return res.status(400).json({ error: "platform must be 'ios' or 'android'" });
    }
    const isExpoToken = typeof token === "string" && (
      token.startsWith("ExponentPushToken[") ||
      token.startsWith("ExpoPushToken[")
    );
    if (!isExpoToken) {
      return res.status(400).json({ error: "Invalid Expo push token format" });
    }

    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ error: "User not found" });

    // Transfer device token cleanly when switching accounts on the same physical phone
    await User.updateMany(
      { _id: { $ne: user._id }, "pushTokens.token": token },
      { $pull: { pushTokens: { token } } }
    );

    // Deduplicate & bound array (L-26): update existing token or push new, evicting oldest beyond cap
    const maxTokens = User.MAX_PUSH_TOKENS || 20;
    const existingIdx = user.pushTokens?.findIndex((t) => t.token === token);
    if (existingIdx !== undefined && existingIdx >= 0) {
      user.pushTokens[existingIdx].updatedAt = new Date();
      user.pushTokens[existingIdx].platform = platform;
    } else {
      user.pushTokens = user.pushTokens || [];
      user.pushTokens.push({ token, platform, updatedAt: new Date() });
      if (user.pushTokens.length > maxTokens) {
        user.pushTokens.sort((a, b) => new Date(a.updatedAt || 0) - new Date(b.updatedAt || 0));
        user.pushTokens = user.pushTokens.slice(-maxTokens);
      }
    }

    await user.save();
    console.log(`[push-token] Registered push token for user ${user._id} (${user.displayName || user.email})`);
    res.json({ success: true });
  } catch (err) {
    console.error("[push-token]", err);
    res.status(500).json({ error: err.message });
  }
});

// ── DELETE /api/users/push-token — Detach device token on mobile logout ──────
router.delete("/push-token", authenticate, async (req, res) => {
  try {
    const token = typeof req.body?.token === "string" ? req.body.token.trim() : "";
    if (!token) {
      return res.status(400).json({ error: "token is required" });
    }
    await User.updateOne(
      { _id: req.user.id },
      { $pull: { pushTokens: { token } } }
    );
    res.json({ success: true });
  } catch (err) {
    console.error("[push-token:delete]", err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/users/preferences ───────────────────────────────────────────────
router.get("/preferences", authenticate, async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select("notificationPreferences");
    if (!user) return res.status(404).json({ error: "User not found" });

    res.json({
      preferences: user.notificationPreferences || {
        email: true,
        push: true,
        daoProposals: true,
        approvals: true,
        transactions: true,
        chatMentions: true,
        securityAlerts: true,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── PUT /api/users/preferences ───────────────────────────────────────────────
router.put("/preferences", authenticate, async (req, res) => {
  try {
    const allowedKeys = [
      "email",
      "push",
      "daoProposals",
      "approvals",
      "transactions",
      "chatMentions",
      "securityAlerts",
    ];

    const updates = {};
    for (const key of allowedKeys) {
      if (typeof req.body[key] === "boolean") {
        updates[`notificationPreferences.${key}`] = req.body[key];
      }
    }

    const updatedUser = await User.findByIdAndUpdate(
      req.user.id,
      { $set: updates },
      { new: true, runValidators: true }
    ).select("notificationPreferences");

    if (!updatedUser) return res.status(404).json({ error: "User not found" });

    res.json({
      success: true,
      preferences: updatedUser.notificationPreferences,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * sendPushNotifications (Backward Compatibility Wrapper)
 * Delegates to centralized NotificationService.
 */
async function sendPushNotifications(userIds, title, body, data = {}) {
  const NotificationService = require("../services/notificationService");
  return NotificationService.sendPush(userIds, {
    title,
    body,
    category: data.category,
    channelId: data.channelId || "chainbudget-default",
    data,
  });
}

module.exports = router;
module.exports.sendPushNotifications = sendPushNotifications;
module.exports.isAllowedAvatarUrl = isAllowedAvatarUrl;

