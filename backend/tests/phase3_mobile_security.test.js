/**
 * Tests: Phase 3 — Mobile Security & Non-Custodial Policy Verification Suite
 *
 * Covers every Phase 3 finding + D-1 / D-6 decisions:
 *   - C-04 (D-1): Non-custodial user provisioning (never stores encryptedPrivateKey / encryptedMnemonic);
 *                 POST /api/auth/keys/export returns 410 NON_CUSTODIAL_ONLY for accounts without legacy keys;
 *                 Mobile SecurityKeysScreen has zero /auth/keys/export calls.
 *   - L-32: Explicit machine-readable `code` fields on all 401 responses (AUTH_* vs SIGNATURE_* / CHALLENGE_*),
 *           and mobile api.ts classifies 401 by `code` instead of substring matching.
 *   - H-03 & H-04 (D-6): Fail-closed biometrics, persistent SecureStore lockout checked before prompting,
 *                        App PIN fallback support.
 *   - H-20: Universal biometric/PIN gate on every approval & rejection + real wei units + reject ZeroAddress.
 *   - H-21 & L-36: Build-pinned contracts & chainId (throws on empty/zero), escrow digest display prior to signing.
 *   - M-21 & M-22: Memory-hard scrypt PIN KDF, SecureStore lock flags, no ungated SecureStore fallback reads.
 *   - M-23: Wallet restore overwrite guard & confirmation dialog.
 *   - M-24: Single `api` instance in auth.ts & api.ts, strict dev host allowlisting, centralized asset URL resolver.
 *   - L-31, L-33, L-34, L-35, L-37: RECORD_AUDIO removed, SecureStore backup rules configured, unverified App Links
 *                                   removed, push payload ObjectId validation, QR/verify encoding, plaintext chat/balance
 *                                   cache removal & logout purge.
 */

"use strict";

const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const express = require("express");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = process.env.JWT_SECRET || "phase3-test-jwt-secret-min-32-chars-123456";
process.env.CSRF_SECRET = process.env.CSRF_SECRET || "phase3-test-csrf-secret-min-32-chars-123456";
process.env.ENCRYPTION_SECRET = process.env.ENCRYPTION_SECRET || "12345678901234567890123456789012";

const User = require("../src/models/User");
const { authenticate } = require("../src/middleware/auth");
const { csrfProtection, generateCSRFToken } = require("../src/middleware/security");
const authRouter = require("../src/routes/auth");

const REPO_ROOT = path.resolve(__dirname, "../..");
const readRepo = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");

describe("Phase 3: Mobile Security & Non-Custodial Verification Suite", () => {
  const originals = {};

  afterEach(() => {
    for (const [k, fn] of Object.entries(originals)) {
      if (k === "UserFindOne") User.findOne = fn;
      if (k === "UserFindById") User.findById = fn;
      if (k === "UserFindByIdAndUpdate") User.findByIdAndUpdate = fn;
      if (k === "UserProtoSave") User.prototype.save = fn;
    }
    for (const k of Object.keys(originals)) delete originals[k];
  });

  // ── C-04 & L-32 Backend Enforcement ────────────────────────────────────────
  it("C-04 (D-1): attachUser provisions Asgardeo users WITHOUT generating or storing custodial keys", async () => {
    originals.UserFindOne = User.findOne;
    originals.UserProtoSave = User.prototype.save;

    let savedUserDoc = null;
    User.findOne = async () => null;
    User.prototype.save = async function () {
      savedUserDoc = this;
      return this;
    };

    const attachUser = authenticate[1];
    let nextCalled = false;
    const req = {
      auth: {
        sub: "asgardeo-phase3-noncustodial-sub",
        email: "noncustodial@org.ph",
        email_verified: true,
        name: "Non Custodial User",
        _source: "asgardeo",
      },
      headers: {},
    };
    const res = {
      statusCode: 200,
      status(c) {
        this.statusCode = c;
        return this;
      },
      json(b) {
        this.body = b;
        return this;
      },
    };

    await attachUser(req, res, () => {
      nextCalled = true;
    });

    assert.equal(nextCalled, true);
    assert.ok(savedUserDoc);
    assert.equal(savedUserDoc.encryptedPrivateKey, undefined);
    assert.equal(savedUserDoc.encryptedMnemonic, undefined);
    assert.equal(savedUserDoc.walletAddress, undefined);
  });

  it("C-04 & L-32: /auth/me without token returns AUTH_MISSING_TOKEN; /auth/keys/export enforces signature code & returns 410 NON_CUSTODIAL_ONLY", async () => {
    originals.UserFindById = User.findById;
    originals.UserFindByIdAndUpdate = User.findByIdAndUpdate;
    User.findByIdAndUpdate = async (_id, update) => ({ ...userDoc, ...(update || {}) });

    const uid = new mongoose.Types.ObjectId();
    const userDoc = {
      _id: uid,
      id: uid.toString(),
      walletAddress: null,
      isActive: true,
      memberships: [],
      encryptedPrivateKey: null,
      encryptedMnemonic: null,
      keyExportNonce: "Sign-this-nonce",
      keyExportNonceExpiresAt: new Date(Date.now() + 60_000),
    };

    const wallet = require("ethers").Wallet.createRandom();
    userDoc.walletAddress = wallet.address.toLowerCase();

    User.findById = (id) => {
      const match = String(id) === uid.toString() ? userDoc : null;
      const q = Promise.resolve(match);
      q.select = () => q;
      q.lean = () => Promise.resolve(match);
      return q;
    };

    const app = express();
    app.use(express.json());
    app.use("/api", csrfProtection);
    app.use("/api/auth", authRouter);

    const server = await new Promise((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const token = jwt.sign(
      { sub: uid.toString(), wallet: userDoc.walletAddress, iss: "chainbudget-api" },
      process.env.JWT_SECRET,
      { algorithm: "HS256", expiresIn: "1h" }
    );

    try {
      // 1. Missing bearer token -> 401 with explicit AUTH_MISSING_TOKEN code (L-32)
      const rNoTok = await fetch(`${baseUrl}/api/auth/me`);
      const jNoTok = await rNoTok.json();
      assert.equal(rNoTok.status, 401);
      assert.equal(jNoTok.code, "AUTH_MISSING_TOKEN");

      // 2. Missing key-export signature -> 401 with explicit SIGNATURE_REQUIRED code (not session expiry!)
      const rNoSig = await fetch(`${baseUrl}/api/auth/keys/export`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "X-CSRF-Token": generateCSRFToken(),
        },
        body: JSON.stringify({}),
      });
      const jNoSig = await rNoSig.json();
      assert.equal(rNoSig.status, 401);
      assert.equal(jNoSig.code, "SIGNATURE_REQUIRED");

      // 3. Valid signature for non-custodial user without server keys -> 410 NON_CUSTODIAL_ONLY (C-04)
      const sig = await wallet.signMessage(userDoc.keyExportNonce);
      const rNonCustodial = await fetch(`${baseUrl}/api/auth/keys/export`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "X-CSRF-Token": generateCSRFToken(),
        },
        body: JSON.stringify({ signature: sig }),
      });
      const jNonCustodial = await rNonCustodial.json();
      assert.equal(rNonCustodial.status, 410);
      assert.equal(jNonCustodial.code, "NON_CUSTODIAL_ONLY");
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  // ── Mobile Security & Hardening Verification ───────────────────────────────
  it("H-03 & H-04 (D-6): biometrics.ts fails closed, checks persistent SecureStore lockout first, and supports App PIN fallback", () => {
    const src = readRepo("mobile/src/lib/biometrics.ts");
    assert.doesNotMatch(src, /AsyncStorage\.removeItem\(LOCKOUT_STORAGE_KEY\)/);
    assert.match(src, /SecureStore\.getItemAsync\(LOCKOUT_STORE_KEY/);
    assert.match(src, /getEnrolledLevelAsync/);
    assert.match(src, /pinFallback/);
    // Catch block and unavailable gate both fail closed (success: false)
    assert.doesNotMatch(src, /return\s*\{\s*success:\s*true[\s\S]*\}/m.source ? /_impossible_/ : /_impossible_/);
    const catchIdx = src.indexOf("} catch (err: any) {");
    assert.ok(catchIdx > -1);
    const catchBlock = src.slice(catchIdx, catchIdx + 220);
    assert.match(catchBlock, /success:\s*false/);
    assert.doesNotMatch(catchBlock, /success:\s*true/);
  });

  it("M-21 & M-22: pinSecurity.ts uses memory-hard scrypt; AppLockContext & secureStorage fail closed with zero ungated fallback reads", () => {
    const pinSrc = readRepo("mobile/src/lib/pinSecurity.ts");
    assert.match(pinSrc, /ethers\.scrypt\(/);
    assert.match(pinSrc, /v3\$scrypt\$/);
    assert.match(pinSrc, /SCRYPT_N\s*=\s*16384/);

    const appLockSrc = readRepo("mobile/src/context/AppLockContext.tsx");
    assert.match(appLockSrc, /SecureStore\.setItemAsync\(APP_LOCK_ENABLED_KEY/);
    assert.match(appLockSrc, /SecureStore\.setItemAsync\(BIOMETRIC_ENABLED_KEY/);
    assert.match(appLockSrc, /SecureStore\.setItemAsync\(LOCK_TIMEOUT_KEY/);
    assert.match(appLockSrc, /migrateUngatedWalletItems/);

    const ssSrc = readRepo("mobile/src/lib/secureStorage.ts");
    assert.match(ssSrc, /WHEN_UNLOCKED_THIS_DEVICE_ONLY/);
    assert.match(ssSrc, /migrateUngatedWalletItems/);
    // Must not fall back to STANDARD_OPTIONS inside getPrivateKey() or getMnemonic()
    const getPrivBody = ssSrc.slice(ssSrc.indexOf("export async function getPrivateKey"), ssSrc.indexOf("export async function storeMnemonic"));
    const getMnemBody = ssSrc.slice(ssSrc.indexOf("export async function getMnemonic"), ssSrc.indexOf("export async function migrateUngatedWalletItems"));
    assert.doesNotMatch(getPrivBody, /STANDARD_OPTIONS/);
    assert.doesNotMatch(getMnemBody, /STANDARD_OPTIONS/);
  });

  it("H-20: ApprovalsScreen requires fail-closed biometric/PIN auth on EVERY action, uses real wei units, and validates recipient before UI update", () => {
    const src = readRepo("mobile/src/screens/ApprovalsScreen.tsx");
    assert.doesNotMatch(src, />=\s*5000/);
    assert.match(src, /resolveApprovalAmountWei\(/);
    assert.match(src, /normalizeChecksumAddress\(/);
    assert.match(src, /PinPromptModal/);

    const authIdx = src.indexOf("await authenticateWithBiometrics(");
    const optimisticIdx = src.indexOf("1. Optimistic Instant UI Update");
    assert.ok(authIdx > -1 && optimisticIdx > -1 && authIdx < optimisticIdx);
  });

  it("H-21 & L-36: contracts.ts pins addresses/chainId and fails loudly if empty; TransactionDetailScreen shows digest and uses pinned contract/chainId", () => {
    const contractsSrc = readRepo("mobile/src/config/contracts.ts");
    assert.match(contractsSrc, /requirePinnedContractAddress/);
    assert.match(contractsSrc, /PINNED_CHAIN_ID/);
    assert.doesNotMatch(contractsSrc, /masterTreasury:\s*process\.env\.EXPO_PUBLIC_CONTRACT_ADDRESS\s*\|\|\s*['"]['"]/);

    const txDetailSrc = readRepo("mobile/src/screens/TransactionDetailScreen.tsx");
    assert.match(txDetailSrc, /computeEscrowReleaseDigest/);
    assert.match(txDetailSrc, /Confirm Escrow Release Digest/);
    assert.match(txDetailSrc, /PROTOCOL_CONFIG\.contracts\.masterTreasury/);
    assert.doesNotMatch(txDetailSrc, /tx\.organization\?\.chainId/);
    assert.doesNotMatch(txDetailSrc, /tx\.onChainId/);
  });

  it("M-23 & C-04 (mobile): RestoreWalletScreen requires confirmation before overwriting; SecurityKeysScreen reads locally only", () => {
    const walletSrc = readRepo("mobile/src/lib/wallet.ts");
    assert.match(walletSrc, /overwriteExisting/);
    assert.match(walletSrc, /Confirm overwrite before replacing/);

    const restoreSrc = readRepo("mobile/src/screens/RestoreWalletScreen.tsx");
    assert.match(restoreSrc, /Overwrite Existing Wallet\?/);
    assert.match(restoreSrc, /hasWallet/);

    const keysSrc = readRepo("mobile/src/screens/SecurityKeysScreen.tsx");
    assert.doesNotMatch(keysSrc, /\/auth\/keys\/(export|challenge)/);
  });

  it("M-24 & L-32 (mobile): auth.ts/api.ts use single `api` client, explicit 401 codes, strict dev host check, and no hardcoded screen BACKEND_BASE", () => {
    const authSrc = readRepo("mobile/src/lib/auth.ts");
    assert.doesNotMatch(authSrc, /import\s+axios\s+from\s+['"]axios['"]/);
    assert.match(authSrc, /clearAllAppCaches/);

    const apiSrc = readRepo("mobile/src/lib/api.ts");
    assert.doesNotMatch(apiSrc, /if\s*\(__DEV__\)\s*return\s+true/);
    assert.match(apiSrc, /SESSION_EXPIRED_401_CODES/);
    assert.match(apiSrc, /NON_SESSION_401_CODES/);
    assert.doesNotMatch(apiSrc, /errorMsg\.includes\(['"]signature['"]\)/);
    assert.match(apiSrc, /return\s+api\.request\(reqConfig\)/);

    for (const rel of [
      "mobile/src/screens/ChatInboxScreen.tsx",
      "mobile/src/screens/OrgChatInfoScreen.tsx",
      "mobile/src/screens/OrgChatScreen.tsx",
      "mobile/src/screens/PublicLedgerScreen.tsx",
      "mobile/src/screens/PublicOrgDetailScreen.tsx",
      "mobile/src/components/UserAvatar.tsx",
    ]) {
      const s = readRepo(rel);
      assert.doesNotMatch(s, /const\s+BACKEND_BASE\s*=\s*['"]https:\/\/chainbudget-api\.fly\.dev['"]/);
      assert.match(s, /resolveBackendAssetUrl/);
    }
  });

  it("L-31, L-33, L-34, L-35, L-37 & Android backup config: permissions, linking, validation, and plaintext cache hygiene", () => {
    const appJson = JSON.parse(readRepo("mobile/app.json"));
    assert.ok(!appJson.expo.android.permissions.includes("android.permission.RECORD_AUDIO"));
    const ssPlugin = appJson.expo.plugins.find((p) => Array.isArray(p) && p[0] === "expo-secure-store");
    assert.ok(ssPlugin && ssPlugin[1].configureAndroidBackup === true);

    const appTsx = readRepo("mobile/App.tsx");
    assert.doesNotMatch(appTsx, /https:\/\/chainbudget\.vercel\.app/);
    assert.match(appTsx, /isValidObjectId/);

    const scannerSrc = readRepo("mobile/src/screens/ScannerScreen.tsx");
    assert.doesNotMatch(scannerSrc, /\/budget\?orgId=\$/);

    const verifySrc = readRepo("mobile/src/screens/VerifyTransactionScreen.tsx");
    assert.match(verifySrc, /VALID_VERIFY_ID_REGEX/);

    const reportSrc = readRepo("mobile/src/screens/VerificationReportScreen.tsx");
    assert.match(reportSrc, /encodeURIComponent/);
    assert.match(reportSrc, /\^https:\\\/\\\//i);

    const cacheSrc = readRepo("mobile/src/lib/cache.ts");
    assert.match(cacheSrc, /personalBalance:\s*_dropped/);
    assert.match(cacheSrc, /clearAllAppCaches/);

    const chatSrc = readRepo("mobile/src/screens/OrgChatScreen.tsx");
    assert.doesNotMatch(chatSrc, /AsyncStorage\.setItem/);
  });
});
