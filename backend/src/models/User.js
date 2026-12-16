const mongoose = require("mongoose");

// L-26: Bounded array limits to prevent unbounded document growth
const MAX_LINKED_WALLETS = 10;
const MAX_PUSH_TOKENS = 20;

// Role levels per the capstone design doc
// 0 = Platform Super Admin
// 1 = Executive Approver (Level 1)
// 2 = Finance / Transaction Officer (Level 2)
// 3 = Member / Contributor (Level 3)
// 4 = Public Viewer (Level 4)

const UserSchema = new mongoose.Schema(
  {
    // ── Wallet Identity ───────────────────────────────────────────────────────
    walletAddress: {
      type: String,
      unique: true,
      sparse: true,
      lowercase: true,
      trim: true,
    },
    // secp256k1 uncompressed public key — used for signature verification.
    // The private key is NEVER stored here in plaintext.
    publicKey: { type: String, sparse: true, trim: true },
    encryptedPrivateKey: { type: String, select: false },
    encryptedMnemonic: { type: String, select: false },
    // How the wallet was created
    walletType: {
      type: String,
      enum: ["embedded_bip44", "external_metamask", "external_walletconnect", "asgardeo_generated"],
      default: "asgardeo_generated",
    },
    walletVersion: { type: Number, default: 1 },

    // ── Asgardeo (browser-only) ───────────────────────────────────────────────
    asgardeoId: { type: String, unique: true, sparse: true },

    // ── Profile ───────────────────────────────────────────────────────────────
    displayName: { type: String, trim: true },
    avatarUrl: { type: String },
    email: { type: String, trim: true, lowercase: true, sparse: true, unique: true },
    linkedWallets: {
      type: [{ type: String, lowercase: true, trim: true }],
      default: [],
      validate: {
        validator: (arr) => !Array.isArray(arr) || arr.length <= MAX_LINKED_WALLETS,
        message: `linkedWallets cannot exceed ${MAX_LINKED_WALLETS} entries`,
      },
    },

    // ── Platform role ─────────────────────────────────────────────────────────
    isSuperAdmin: { type: Boolean, default: false },

    // ── Organization memberships ──────────────────────────────────────────────
    memberships: [
      {
        organization: { type: mongoose.Schema.Types.ObjectId, ref: "Organization" },
        roleLevel: { type: Number, required: true, min: 1, max: 4, default: 3 },
        roleLabel: { type: String, trim: true }, // e.g. "Treasurer", "President"
        isActive: { type: Boolean, default: true },
        joinedAt: { type: Date, default: Date.now },
        hasSBT: { type: Boolean, default: false },
        sbtTokenId: { type: String },
        // L-23: Persisted SBT mint status and retry metadata
        sbtStatus: {
          type: String,
          enum: ["none", "pending", "minted", "failed"],
          default: "none",
        },
        sbtAttempts: { type: Number, default: 0 },
        sbtLastError: { type: String, maxlength: 500 },
        sbtLastAttemptAt: { type: Date },
      },
    ],

    // ── Session ───────────────────────────────────────────────────────────────
    isActive: { type: Boolean, default: true },
    lastLogin: { type: Date },

    // ── Web3 Auth challenge-response (L-27: excluded from default projections) ─
    // One-time nonce issued by GET /api/auth/nonce/:wallet
    nonce: { type: String, select: false },
    // 5-minute TTL — expired nonces are rejected
    nonceExpiresAt: { type: Date, select: false },
    // Timestamp of last successful wallet signature authentication
    lastAuthenticatedAt: { type: Date },

    // ── Mobile security ───────────────────────────────────────────────────────
    // Whether the user has viewed and acknowledged their recovery phrase.
    // Used to show the backup reminder banner on mobile until confirmed.
    hasBackedUpPhrase: { type: Boolean, default: false },

    // ── Key Export Re-authentication (CRIT-3) ─────────────────────────────────
    // One-time challenge nonce issued by POST /api/auth/keys/challenge.
    // The user must sign this nonce with their wallet private key and present
    // the signature to POST /api/auth/keys/export within the TTL window.
    // The nonce is single-use: it is cleared immediately after a successful export.
    keyExportNonce: { type: String, select: false },
    keyExportNonceExpiresAt: { type: Date, select: false },
    // Cumulative count of successful key exports — used for audit and anomaly detection.
    keyExportCount: { type: Number, default: 0 },
    // ── Invite Token (H-13) ───────────────────────────────────────────────────
    // SHA-256 of the one-time token sent in the invite email. Only the hash is stored.
    // Required to claim an invite stub at POST /api/auth/register.
    inviteTokenHash: { type: String, select: false },
    inviteTokenExpiresAt: { type: Date, select: false },
    // ── Push Notifications (L-26: bounded device list) ────────────────────────
    // Stores Expo push tokens per device. Each entry represents one physical
    // device. Tokens are deduplicated on write (POST /api/users/push-token).
    pushTokens: {
      type: [
        {
          token: { type: String, required: true },
          platform: { type: String, enum: ['ios', 'android'], required: true },
          updatedAt: { type: Date, default: Date.now },
        },
      ],
      default: [],
      validate: {
        validator: (arr) => !Array.isArray(arr) || arr.length <= MAX_PUSH_TOKENS,
        message: `pushTokens cannot exceed ${MAX_PUSH_TOKENS} devices`,
      },
    },
    // ── Notification Preferences ──────────────────────────────────────────────
    notificationPreferences: {
      email: { type: Boolean, default: true },
      push: { type: Boolean, default: true },
      daoProposals: { type: Boolean, default: true },
      approvals: { type: Boolean, default: true },
      transactions: { type: Boolean, default: true },
      chatMentions: { type: Boolean, default: true },
      securityAlerts: { type: Boolean, default: true },
    },
  },
  { timestamps: true }
);

// High-performance compound indexes for membership lookups, secondary wallet auth, and push notifications
UserSchema.index({ "memberships.organization": 1, "memberships.isActive": 1 });
UserSchema.index({ linkedWallets: 1 });
UserSchema.index({ "pushTokens.token": 1 });

// Helper: get role level for a specific organization
UserSchema.methods.getRoleInOrg = function (orgId) {
  const membership = this.memberships.find(
    (m) => m.organization.toString() === orgId.toString() && m.isActive
  );
  return membership ? membership.roleLevel : null;
};

UserSchema.statics.MAX_LINKED_WALLETS = MAX_LINKED_WALLETS;
UserSchema.statics.MAX_PUSH_TOKENS = MAX_PUSH_TOKENS;

module.exports = mongoose.model("User", UserSchema);
