const express = require("express");
const router = express.Router();
const crypto = require("crypto");
const { ethers } = require("ethers");
const User = require("../models/User");
const AuditLog = require("../models/AuditLog");
const { encrypt, decrypt } = require("../utils/crypto");
const { issueSocketTicket } = require("../utils/socketTicket");
const { authenticate, optionalAuthenticate } = require("../middleware/auth");
const {
  nonceRateLimiter,
  verifyRateLimiter,
  keyExportRateLimiter,
  keyChallengeRateLimiter,
  mintSbtRateLimiter,
  generateCSRFToken,
} = require("../middleware/security");


// Helper to validate Ethereum address format
function isValidEthereumAddress(address) {
  return ethers.isAddress(address);
}

/// GET /api/auth/csrf-token
router.get("/csrf-token", (req, res) => {
  const token = generateCSRFToken();
  res.json({ csrfToken: token });
});

// ═══════════════════════════════════════════════════════════════════════════════
// MOBILE & WEB WEB3 AUTH ENDPOINTS
// ═══════════════════════════════════════════════════════════════════════════════

const REGISTER_SIG_MAX_SKEW_MS = 5 * 60 * 1000; // 5-minute window

/// POST /api/auth/register
/// Registers a new user via embedded wallet (mobile). No Asgardeo required.
/// Requires a fresh EIP-191 signature over:
///   `ChainBudget Register: ${walletAddress.toLowerCase()}:${registrationTimestamp}`
/// proving possession of the registering wallet (C-01).
/// Body: { walletAddress, publicKey, displayName, email, registrationTimestamp, signature, inviteToken? }
router.post("/register", verifyRateLimiter, async (req, res) => {
  try {
    const {
      walletAddress,
      publicKey,
      displayName,
      email,
      inviteToken,
      registrationTimestamp,
      signature,
    } = req.body;

    if (!walletAddress || !displayName) {
      return res.status(400).json({ error: "walletAddress and displayName are required" });
    }
    if (!email || typeof email !== "string" || !email.includes("@")) {
      return res.status(400).json({ error: "A valid email address is required" });
    }
    if (!isValidEthereumAddress(walletAddress)) {
      return res.status(400).json({ error: "Invalid Ethereum address format" });
    }

    const addr = walletAddress.toLowerCase();

    // C-01: Require cryptographic proof of wallet ownership before touching any account
    const tsNum = Number(registrationTimestamp);
    if (!signature || typeof signature !== "string" || !Number.isFinite(tsNum)) {
      return res.status(401).json({
        code: "SIGNATURE_REQUIRED",
        error: "Wallet signature and registrationTimestamp are required to register.",
      });
    }
    if (Math.abs(Date.now() - tsNum) > REGISTER_SIG_MAX_SKEW_MS) {
      return res.status(401).json({
        code: "CHALLENGE_EXPIRED",
        error: "Registration signature has expired. Please try again.",
      });
    }

    const expectedMessage = `ChainBudget Register: ${addr}:${tsNum}`;
    let recoveredAddress;
    try {
      recoveredAddress = ethers.verifyMessage(expectedMessage, signature);
    } catch {
      return res.status(401).json({
        code: "SIGNATURE_INVALID",
        error: "Invalid registration signature format.",
      });
    }
    if (recoveredAddress.toLowerCase() !== addr) {
      return res.status(401).json({
        code: "SIGNATURE_MISMATCH",
        error: "Registration signature does not match walletAddress.",
      });
    }

    // Check if this exact wallet address is already registered (primary or linked)
    let user = await User.findOne({
      $or: [{ walletAddress: addr }, { linkedWallets: addr }],
    });
    if (user) {
      const isSecondaryLinkedWallet =
        !user.walletAddress || user.walletAddress.toLowerCase() !== addr;
      if (user.asgardeoId || isSecondaryLinkedWallet) {
        return res.status(409).json({
          error: "This wallet is already linked to an existing account.",
        });
      }
      // Only allow completing a pre-created wallet invite stub that has no publicKey yet
      if (user.publicKey) {
        return res.status(409).json({
          error: "This wallet address is already registered.",
        });
      }
      user.displayName = displayName;
      if (publicKey) user.publicKey = publicKey;
      user.walletType = "embedded_bip44";
      await user.save();
      return res.status(201).json({ message: "Registration successful", userId: user._id });
    }

    // Check for an existing account by email (covers Level 1/2 browser users and invite stubs)
    if (email) {
      const emailUser = await User.findOne({ email: email.toLowerCase().trim() })
        .select("+inviteTokenHash +inviteTokenExpiresAt");
      if (emailUser) {
        // ── Case A: Browser account. Never rebind from an unauthenticated request (C-01, H-13).
        // The owner must sign in on the web and link the wallet via POST /link-wallet.
        if (emailUser.asgardeoId) {
          return res.status(409).json({
            error: "This email is linked to an existing account. Sign in on the web to link a wallet.",
          });
        }

        // ── Case B: Invite stub (no asgardeoId, no wallet yet) ───────────────
        if (!emailUser.walletAddress) {
          const tokenHash = inviteToken ? crypto.createHash("sha256").update(String(inviteToken)).digest("hex") : null;
          const storedHash = typeof emailUser.inviteTokenHash === "string" ? emailUser.inviteTokenHash : null;
          const tokenHashBuf = tokenHash ? Buffer.from(tokenHash, "utf8") : null;
          const storedHashBuf = storedHash ? Buffer.from(storedHash, "utf8") : null;
          const tokenValid = Boolean(
            tokenHashBuf &&
            storedHashBuf &&
            tokenHashBuf.length === storedHashBuf.length &&
            emailUser.inviteTokenExpiresAt &&
            new Date() < emailUser.inviteTokenExpiresAt &&
            crypto.timingSafeEqual(tokenHashBuf, storedHashBuf)
          );
          if (!tokenValid) {
            return res.status(403).json({
              error: "This invitation link is invalid or has expired. Ask your administrator to send a new invite.",
            });
          }
          emailUser.walletAddress = addr;
          emailUser.displayName = displayName;
          if (publicKey) emailUser.publicKey = publicKey;
          emailUser.walletType = "embedded_bip44";
          emailUser.inviteTokenHash = undefined;
          emailUser.inviteTokenExpiresAt = undefined;
          await emailUser.save();
          return res.json({ message: "Wallet linked to existing account", userId: emailUser._id });
        }

        // ── Case C: Email taken by a fully registered mobile user ────────────
        return res.status(409).json({
          error: "An account with this email already exists with a different wallet.",
        });
      }
    }

    // Brand new user (Level 3/4 — mobile only)
    user = new User({
      walletAddress: addr,
      publicKey: publicKey || undefined,
      displayName,
      email: email ? email.toLowerCase().trim() : undefined,
      walletType: "embedded_bip44",
      walletVersion: 1,
    });

    await user.save();
    res.status(201).json({ message: "Registration successful", userId: user._id });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ error: "Wallet address or email already registered" });
    }
    console.error("[auth/register]", err.message);
    res.status(500).json({ error: process.env.NODE_ENV === "production" ? "Internal Server Error" : err.message });
  }
});

/// GET /api/auth/nonce/:walletAddress
/// Public / optionally authenticated endpoint.
/// If user is logged in (has valid token in Authorization header) -> issues a Link Wallet nonce for req.user.
/// If unauthenticated -> looks up User by walletAddress to issue a Login challenge nonce.
router.get("/nonce/:walletAddress", optionalAuthenticate, nonceRateLimiter, async (req, res) => {
  try {
    const wallet = req.params.walletAddress.toLowerCase();
    if (!isValidEthereumAddress(wallet)) {
      return res.status(400).json({ error: "Invalid Ethereum address format" });
    }

    const randomHex = require("crypto").randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes TTL

    // ── Case A: Authenticated User Linking a Wallet ─────────────────────────
    if (req.user) {
      const nonce = `ChainBudget Link Wallet: ${Date.now()}-${randomHex}`;
      req.user.nonce = nonce;
      req.user.nonceExpiresAt = expiresAt;
      await req.user.save();
      return res.json({ nonce, expiresAt });
    }

    // ── Case B: Unauthenticated Mobile / Web Login (primary OR linked secondary wallet) ──
    const user = await User.findOne({
      $or: [{ walletAddress: wallet }, { linkedWallets: wallet }],
    });
    if (!user) {
      return res.status(404).json({ error: "Wallet not registered. Please register first." });
    }

    const nonce = `ChainBudget Auth [${Date.now()}]: ${randomHex}`;
    user.nonce = nonce;
    user.nonceExpiresAt = expiresAt;
    await user.save();

    res.json({ nonce, expiresAt });
  } catch (err) {
    res.status(500).json({ error: process.env.NODE_ENV === "production" ? "Internal Server Error" : err.message });
  }
});

/// POST /api/auth/verify-signature
/// Verifies an ECDSA signature over the nonce and issues a ChainBudget JWT.
/// Body: { walletAddress, signature }
router.post("/verify-signature", verifyRateLimiter, async (req, res) => {
  try {
    const { walletAddress, signature } = req.body;

    if (!walletAddress || !signature) {
      return res.status(400).json({ error: "walletAddress and signature are required" });
    }
    if (!isValidEthereumAddress(walletAddress)) {
      return res.status(400).json({ error: "Invalid Ethereum address format" });
    }

    const addr = walletAddress.toLowerCase();
    // L-27: Explicitly select nonce & nonceExpiresAt since they are select: false on User
    // Allow login with either the primary walletAddress or any verified secondary linkedWallet
    const user = await User.findOne({
      $or: [{ walletAddress: addr }, { linkedWallets: addr }],
    }).select("+nonce +nonceExpiresAt");

    if (!user) {
      return res.status(404).json({ error: "Wallet not registered" });
    }
    if (!user.nonce) {
      return res.status(400).json({ error: "No challenge found. Request a nonce first." });
    }

    // Check nonce has not expired
    if (user.nonceExpiresAt && new Date() > user.nonceExpiresAt) {
      user.nonce = null;
      user.nonceExpiresAt = null;
      await user.save();
      return res.status(401).json({
        code: "CHALLENGE_EXPIRED",
        error: "Challenge expired. Request a new nonce.",
      });
    }

    // Verify ECDSA signature — recover signer address from nonce + signature
    let recoveredAddress;
    try {
      recoveredAddress = ethers.verifyMessage(user.nonce, signature);
    } catch (verifyErr) {
      return res.status(401).json({
        code: "SIGNATURE_INVALID",
        error: "Signature verification failed",
      });
    }

    if (recoveredAddress.toLowerCase() !== addr) {
      return res.status(401).json({
        code: "SIGNATURE_MISMATCH",
        error: "Signature does not match wallet address",
      });
    }

    if (!user.isActive) {
      return res.status(401).json({
        code: "AUTH_USER_INACTIVE",
        error: "Account is inactive",
      });
    }

    // Consume the nonce immediately to prevent replay attacks
    user.nonce = null;
    user.nonceExpiresAt = null;
    user.lastLogin = new Date();
    user.lastAuthenticatedAt = new Date();
    await user.save();

    // Issue a short-lived ChainBudget application JWT
    const jwtSecret = process.env.JWT_SECRET;
    if (!jwtSecret) {
      return res.status(500).json({ error: "Server configuration error" });
    }

    const token = require("jsonwebtoken").sign(
      {
        sub: user._id.toString(),
        wallet: addr,
        iss: "chainbudget-api",
      },
      jwtSecret,
      { algorithm: "HS256", expiresIn: "24h" }
    );

    await user.populate("memberships.organization", "name type logoUrl");

    res.json({
      token,
      user: {
        id: user._id,
        walletAddress: user.walletAddress,
        displayName: user.displayName,
        email: user.email,
        avatarUrl: user.avatarUrl,
        memberships: user.memberships,
        isSuperAdmin: user.isSuperAdmin,
        hasBackedUpPhrase: user.hasBackedUpPhrase,
      },
    });
  } catch (err) {
    console.error("[auth/verify-signature]", err.message);
    res.status(500).json({ error: process.env.NODE_ENV === "production" ? "Internal Server Error" : err.message });
  }
});

// ═══════════════════════════════════════════════════════════════════════════════
// EXISTING ASGARDEO-BASED ENDPOINTS (browser — unchanged)
// ═══════════════════════════════════════════════════════════════════════════════

/// GET /api/auth/validate — Validate if stored token is still valid
router.get("/validate", authenticate, (req, res) => {
  res.json({ valid: true, userId: req.user._id });
});

/// GET /api/auth/me — Get authenticated user details
router.get("/me", authenticate, async (req, res) => {
  try {
    // HIGH-3 FIX: The previous implementation decoded the X-ID-Token header
    // using plain base64 without any cryptographic signature verification.
    // Any authenticated user could forge this header to set an arbitrary
    // avatarUrl (stored SSRF vector). The block is removed entirely.
    //
    // avatarUrl is already synced safely during the attachUser middleware:
    // it reads the verified Asgardeo JWT payload (RS256, JWKS-verified) and
    // updates avatarUrl only when the source is trusted. No additional sync
    // needed here.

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
      hasBackedUpPhrase: req.user.hasBackedUpPhrase,
    };
    res.json({ user: formatted, ...formatted });
  } catch (err) {
    res.status(500).json({ error: process.env.NODE_ENV === "production" ? "Internal Server Error" : err.message });
  }
});


/// POST /api/auth/keys/challenge
/// CRIT-3 FIX: Issues a one-time, time-limited nonce that the client must sign with their
/// wallet private key. The signed nonce is then presented to POST /keys/export.
/// This two-step flow ensures that anyone who obtains a stolen JWT alone cannot export keys —
/// they would also need the user's private key to produce a valid signature.
///
/// Rate limit: Protected by authenticate middleware + keyChallengeRateLimiter (L-04).
router.post("/keys/challenge", authenticate, keyChallengeRateLimiter, async (req, res) => {
  try {
    const user = await User.findById(req.user._id);
    if (!user) return res.status(404).json({ error: "User not found" });
    if (!user.isActive) return res.status(401).json({ error: "Account is inactive" });
    if (!user.walletAddress) {
      return res.status(400).json({
        error: "No wallet linked to this account. Complete wallet setup before exporting keys.",
      });
    }

    // Generate a 32-byte cryptographically random nonce prefixed with context
    const rawNonce = crypto.randomBytes(32).toString("hex");
    const challengeNonce = `ChainBudget Key Export Challenge: ${rawNonce}`;
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes

    // Persist the nonce (select:false fields require explicit findById + save)
    await User.findByIdAndUpdate(req.user._id, {
      keyExportNonce: challengeNonce,
      keyExportNonceExpiresAt: expiresAt,
    });

    console.log(`[auth/keys/challenge] Issued export challenge for user ${user._id} (${user.walletAddress})`);

    res.json({
      challenge: challengeNonce,
      walletAddress: user.walletAddress,
      expiresAt: expiresAt.toISOString(),
      message: "Sign this challenge string with your wallet private key (personal_sign / EIP-191), then call POST /api/auth/keys/export.",
    });
  } catch (err) {
    console.error("[auth/keys/challenge] Error:", err.message);
    res.status(500).json({ error: "Failed to issue challenge. Please try again." });
  }
});

/// POST /api/auth/keys/export
/// CRIT-3 FIX: Verifies the ECDSA signature from the client over the previously-issued
/// one-time challenge nonce. Only after cryptographic proof of key ownership does the
/// backend decrypt and return the wallet keys.
///
/// Body: { signature: string }  — EIP-191 personal_sign of the challenge nonce
/// Rate limit: 3 requests per 15 minutes.
router.post("/keys/export", authenticate, keyExportRateLimiter, async (req, res) => {
  if (process.env.DISABLE_KEY_EXPORT === "true") {
    return res.status(503).json({ error: "Wallet key export is temporarily disabled." });
  }
  try {
    const { signature } = req.body || {};

    // Load user including the hidden challenge fields
    const user = await User.findById(req.user._id)
      .select("+encryptedPrivateKey +encryptedMnemonic +keyExportNonce +keyExportNonceExpiresAt");
    if (!user) return res.status(404).json({ error: "User not found" });
    if (!user.isActive) return res.status(401).json({ code: "AUTH_USER_INACTIVE", error: "Account is inactive" });

    let recoveredAddress = null;

    // Always require a signed challenge. A JWT alone must never unlock the wallet keys (C-02).
    {
      if (!signature) {
        return res.status(401).json({
          code: "SIGNATURE_REQUIRED",
          error: "Digital signature required to export keys. Please sign the challenge from POST /api/auth/keys/challenge.",
        });
      }
      if (!user.keyExportNonce || !user.keyExportNonceExpiresAt) {
        return res.status(401).json({
          code: "CHALLENGE_MISSING",
          error: "No active export challenge found. Please call POST /api/auth/keys/challenge first.",
        });
      }
      if (new Date() > user.keyExportNonceExpiresAt) {
        await User.findByIdAndUpdate(user._id, {
          keyExportNonce: null,
          keyExportNonceExpiresAt: null,
        });
        return res.status(401).json({
          code: "CHALLENGE_EXPIRED",
          error: "Export challenge has expired (5-minute window). Please request a new challenge.",
        });
      }

      try {
        recoveredAddress = ethers.verifyMessage(user.keyExportNonce, signature);
      } catch (sigErr) {
        await logFailedExportAttempt(user, req, "Invalid signature format");
        return res.status(401).json({
          code: "SIGNATURE_INVALID",
          error: "Invalid digital signature format.",
        });
      }

      const recoveredLower = recoveredAddress.toLowerCase();
      const primaryMatch = user.walletAddress && recoveredLower === user.walletAddress.toLowerCase();
      const linkedMatch = Array.isArray(user.linkedWallets) && user.linkedWallets.some((w) => w.toLowerCase() === recoveredLower);

      if (!primaryMatch && !linkedMatch) {
        await logFailedExportAttempt(user, req, `Wallet mismatch: recovered=${recoveredAddress}`);
        return res.status(401).json({
          code: "SIGNATURE_MISMATCH",
          error: "Signature verification failed. The signature does not match your registered wallet address.",
        });
      }
    }

    // Consume the nonce if present
    if (user.keyExportNonce) {
      await User.findByIdAndUpdate(user._id, {
        keyExportNonce: null,
        keyExportNonceExpiresAt: null,
        $inc: { keyExportCount: 1 },
      });
    }

    // ── 4. Decrypt and return keys ────────────────────────────────────────────
    let privateKey = null;
    let mnemonic = "";

    if (user.encryptedPrivateKey) {
      try {
        const decryptedPriv = decrypt(user.encryptedPrivateKey);
        const decryptedMnem = user.encryptedMnemonic ? decrypt(user.encryptedMnemonic) : "";

        if (decryptedPriv && (decryptedPriv.startsWith("0x") || decryptedPriv.length === 64)) {
          privateKey = decryptedPriv.startsWith("0x") ? decryptedPriv : `0x${decryptedPriv}`;
          mnemonic = decryptedMnem;
        }
      } catch (decryptErr) {
        console.error("[auth/keys/export] Decryption failed for user", user._id, ":", decryptErr.message);
        return res.status(503).json({
          error: "Unable to decrypt your wallet keys. This may be caused by a server configuration change.",
          hint: "Please restore your wallet using your 12-word recovery phrase. If you never saved it, contact your administrator.",
        });
      }
    }

    // ── 5. Non-custodial enforcement (C-04 / D-1) ─────────────────────────────
    // Never generate or store custodial private keys or mnemonics on the server.
    if (!privateKey || !mnemonic || mnemonic.trim().split(/\s+/).length !== 12) {
      return res.status(410).json({
        code: "NON_CUSTODIAL_ONLY",
        error: "ChainBudget is non-custodial. Wallet private keys and recovery phrases are stored exclusively on your device and are not held by the server.",
        hint: "View your recovery phrase directly in the mobile app's Security Keys screen, or restore from your saved 12-word phrase.",
      });
    }

    // Auto-migrate legacy encrypted keys to modern v2 only if already present from legacy accounts
    if (user.encryptedPrivateKey && !user.encryptedPrivateKey.startsWith("v2:")) {
      try {
        user.encryptedPrivateKey = encrypt(privateKey);
        if (mnemonic) user.encryptedMnemonic = encrypt(mnemonic);
        await user.save();
      } catch (migrationErr) {
        console.warn("[auth/keys/export] Non-blocking format migration warning:", migrationErr.message);
      }
    }

    // ── 6. Audit log the successful export ────────────────────────────────────
    try {
      await AuditLog.create({
        organization: user.memberships?.[0]?.organization || null,
        actor: user._id,
        actorWallet: user.walletAddress,
        action: "RECOVERY_KEYS_EXPORTED",
        targetType: "User",
        targetId: user._id,
        details: {
          walletAddress: user.walletAddress || "unknown",
          method: "wallet_signature_challenge",
          recoveredAddress,
          totalExportCount: (user.keyExportCount || 0) + 1,
        },
        ipAddress: req.ip || req.connection?.remoteAddress,
      });
    } catch (auditErr) {
      console.warn("[auth/keys/export] Failed to log key export audit event:", auditErr.message);
    }

    console.log(`[auth/keys/export] Keys exported for user ${user._id} (${user.walletAddress})`);
    res.json({
      privateKey,
      mnemonic,
      walletAddress: user.walletAddress,
    });
  } catch (err) {
    console.error("[auth/keys/export] Unexpected error for user:", req.user?._id, err.message);
    res.status(500).json({ error: "Failed to retrieve wallet keys. Please try again." });
  }
});

/// Helper: Log a failed key export attempt for audit / anomaly detection
async function logFailedExportAttempt(user, req, reason) {
  try {
    await AuditLog.create({
      organization: user.memberships?.[0]?.organization || null,
      actor: user._id,
      actorWallet: user.walletAddress,
      action: "RECOVERY_KEYS_EXPORT_FAILED",
      targetType: "User",
      targetId: user._id,
      details: { reason, walletAddress: user.walletAddress },
      ipAddress: req.ip || req.connection?.remoteAddress,
    });
  } catch (e) {
    console.warn("[auth/keys/export] Failed to log audit event:", e.message);
  }
}




/// POST /api/auth/confirm-backup
/// Called from mobile after the user confirms they saved their recovery phrase.
/// Sets hasBackedUpPhrase = true so the reminder banner is dismissed permanently.
router.post("/confirm-backup", authenticate, async (req, res) => {
  try {
    await req.user.updateOne({ hasBackedUpPhrase: true });
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: process.env.NODE_ENV === "production" ? "Internal Server Error" : err.message });
  }
});




/// POST /api/auth/link-wallet
/// Verifies the signed nonce and links the wallet to the Asgardeo user
router.post("/link-wallet", authenticate, verifyRateLimiter, async (req, res) => {
  try {
    const { walletAddress, signature } = req.body;
    
    if (!walletAddress || !signature) {
      return res.status(400).json({ error: "walletAddress and signature required" });
    }

    const wallet = walletAddress.toLowerCase();

    // L-27: Explicitly load select:false nonce fields for wallet linking
    const authUser = await User.findById(req.user._id).select("+nonce +nonceExpiresAt");
    if (!authUser || !authUser.nonce) {
      return res.status(400).json({ error: "No nonce found. Request a nonce first." });
    }

    if (authUser.nonceExpiresAt && new Date() > new Date(authUser.nonceExpiresAt)) {
      authUser.nonce = null;
      authUser.nonceExpiresAt = null;
      await authUser.save();
      return res.status(401).json({ error: "Challenge expired. Please request a new nonce." });
    }

    let recoveredAddress;
    try {
      recoveredAddress = ethers.verifyMessage(authUser.nonce, signature);
    } catch (verifyError) {
      return res.status(401).json({ error: "Signature verification failed" });
    }

    if (recoveredAddress.toLowerCase() !== wallet) {
      return res.status(401).json({ error: "Signature does not match wallet address" });
    }

    // Validate linked-wallet cap BEFORE merging or modifying any other account (P1-3)
    const maxLinked = User.MAX_LINKED_WALLETS || 10;
    const currentLinked = Array.isArray(authUser.linkedWallets) ? authUser.linkedWallets : [];
    if (authUser.walletAddress && authUser.walletAddress.toLowerCase() !== wallet) {
      if (req.body.replacePrimary === true) {
        const previousPrimary = authUser.walletAddress.toLowerCase();
        if (!currentLinked.includes(previousPrimary) && currentLinked.length >= maxLinked) {
          return res.status(400).json({ error: `Cannot link more than ${maxLinked} secondary wallets.` });
        }
      } else if (!currentLinked.includes(wallet) && currentLinked.length >= maxLinked) {
        return res.status(400).json({ error: `Cannot link more than ${maxLinked} secondary wallets.` });
      }
    }

    // Check if wallet is already linked to another user
    const existing = await User.findOne({
      $or: [{ walletAddress: wallet }, { linkedWallets: wallet }],
    });
    if (existing && existing._id.toString() !== authUser._id.toString()) {
      // P1-3: Never resurrect suspended/inactive mobile accounts via wallet merge
      if (existing.isActive === false) {
        return res.status(403).json({ error: "This wallet belongs to a suspended account and cannot be merged." });
      }
      // If it's an invited/mobile user without Asgardeo ID, merge active memberships & soft-deactivate
      // (releasing unique walletAddress without deleting the User record and orphaning audit/vote FKs)
      if (!existing.asgardeoId) {
        existing.memberships.forEach((newMem) => {
          if (newMem.isActive === false) return;
          const alreadyHas = authUser.memberships.find(
            (m) => m.organization.toString() === newMem.organization.toString()
          );
          if (!alreadyHas) {
            authUser.memberships.push(newMem);
          }
        });
        existing.walletAddress = undefined;
        existing.linkedWallets = (existing.linkedWallets || []).filter((w) => w !== wallet);
        existing.isActive = false;
        await existing.save();
      } else {
        return res.status(400).json({ error: "Wallet already linked to another registered account" });
      }
    }

    // Link wallet: preserve existing primary walletAddress unless none is set or replacePrimary is requested
    if (!authUser.walletAddress) {
      authUser.walletAddress = wallet;
    } else if (authUser.walletAddress.toLowerCase() !== wallet) {
      if (!Array.isArray(authUser.linkedWallets)) {
        authUser.linkedWallets = [];
      }
      if (req.body.replacePrimary === true) {
        const previousPrimary = authUser.walletAddress.toLowerCase();
        if (!authUser.linkedWallets.includes(previousPrimary)) {
          authUser.linkedWallets.push(previousPrimary);
        }
        authUser.walletAddress = wallet;
        authUser.linkedWallets = authUser.linkedWallets.filter((w) => w !== wallet);
      } else if (!authUser.linkedWallets.includes(wallet)) {
        authUser.linkedWallets.push(wallet);
      }
    }
    authUser.nonce = null; // consume nonce
    authUser.nonceExpiresAt = null;
    authUser.lastLogin = new Date();
    await authUser.save();

    // Auto-mint SBT for any active memberships (L-23: persist failure state for retry)
    if (authUser.memberships && authUser.memberships.length > 0) {
      const { mintSBTWithPersistence } = require("../utils/sbtMinter");
      for (const membership of authUser.memberships) {
        if (membership.isActive && !membership.hasSBT) {
          const result = await mintSBTWithPersistence({
            userId: authUser._id,
            walletAddress: wallet,
            orgId: membership.organization,
          });
          if (result.ok) {
            membership.hasSBT = true;
            membership.sbtTokenId = result.tokenId;
            membership.sbtStatus = "minted";
          } else {
            membership.sbtStatus = "failed";
            membership.sbtLastError = result.error;
          }
        }
      }
    }

    res.json({
      user: {
        id: authUser._id,
        walletAddress: authUser.walletAddress,
        displayName: authUser.displayName,
        avatarUrl: authUser.avatarUrl,
        linkedWallets: authUser.linkedWallets,
        isSuperAdmin: authUser.isSuperAdmin,
        memberships: authUser.memberships,
      }
    });
  } catch (err) {
    res.status(500).json({ error: process.env.NODE_ENV === "production" ? "Internal Server Error" : err.message });
  }
});

/// POST /api/auth/socket-ticket
/// H-05 FIX: Issues a short-lived (30s), single-use HMAC-signed WebSocket authentication ticket
/// so browser clients never need access to the long-lived session JWT in JavaScript.
router.post("/socket-ticket", authenticate, async (req, res) => {
  try {
    const { ticket, expiresIn } = issueSocketTicket(req.user._id.toString());
    res.set("Cache-Control", "no-store");
    return res.json({ ticket, expiresIn });
  } catch (err) {
    console.error("[auth/socket-ticket] Error:", err.message);
    return res.status(500).json({ error: "Failed to issue socket ticket" });
  }
});

/// POST /api/auth/mint-sbt
/// Allows an existing user with a wallet to mint/retry their SBT if they haven't already.
/// L-04: Protected by mintSbtRateLimiter. L-23: Persists failed attempts for retry.
router.post("/mint-sbt", authenticate, mintSbtRateLimiter, async (req, res) => {
  try {
    if (!req.user.walletAddress) {
      return res.status(400).json({ error: "No primary wallet linked." });
    }

    let updated = false;
    const failures = [];
    if (req.user.memberships && req.user.memberships.length > 0) {
      const { mintSBTWithPersistence } = require("../utils/sbtMinter");
      for (const membership of req.user.memberships) {
        if (membership.isActive && !membership.hasSBT) {
          const result = await mintSBTWithPersistence({
            userId: req.user._id,
            walletAddress: req.user.walletAddress,
            orgId: membership.organization,
          });
          if (result.ok) {
            membership.hasSBT = true;
            membership.sbtTokenId = result.tokenId;
            membership.sbtStatus = "minted";
            membership.sbtLastError = "";
            updated = true;
          } else {
            membership.sbtStatus = "failed";
            membership.sbtLastError = result.error;
            failures.push({
              organization: membership.organization.toString(),
              error: result.error,
            });
          }
        }
      }
    }

    res.json({
      success: updated,
      memberships: req.user.memberships,
      ...(failures.length > 0 ? { failures } : {}),
    });
  } catch (err) {
    res.status(500).json({ error: process.env.NODE_ENV === "production" ? "Internal Server Error" : err.message });
  }
});

module.exports = router;
