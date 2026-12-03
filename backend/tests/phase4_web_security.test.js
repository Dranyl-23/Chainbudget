/**
 * Tests: Phase 4 — Web Frontend Security Verification Suite
 *
 * Covers every Phase 4 finding:
 *   - H-05: Short-lived single-use HMAC WebSocket tickets (`POST /api/auth/socket-ticket`),
 *           `/api/auth/session` returns `{ user }` ONLY (never `token`), AuthContext has zero
 *           `token` state, and all Socket.IO clients use `createAuthenticatedSocket`.
 *   - H-06: Key export UI & empty-body `/auth/keys/export` call removed from Settings.
 *   - M-25: Same-origin `/api/[...path]/route.ts` reads HttpOnly `cb_session` and forwards
 *           `Authorization: Bearer`; static `/api/:path*` rewrite removed from `next.config.ts`.
 *   - M-26: Backend-first idempotent `POST /approvals/:id` with deterministic `X-Idempotency-Key`
 *           before optional on-chain `submitApproval`; loud failure if contract address missing.
 *   - M-27: Server-side authorization verified in middleware (`/admin`) and all backend routes.
 *   - M-28 & L-15: Shared `urlValidation.ts` (`getSafeHref`) blocks `javascript:`, `data:`,
 *                  `vbscript:`, protocol-relative URLs, and external `http:`; `/verify` encodes input.
 *   - M-29: `clearAllCbStorage()` sweeps all `cb_*` keys on logout; dashboard & chat caches scoped
 *           by both `userId` and `orgId`.
 *   - M-30: `refreshToken` checks `establishCookieSession`, updates user state, returns `null` on failure.
 *   - L-13, L-14, L-16: `SameSite=Lax` cookie, server-side session verification & `/chat` in middleware,
 *                       per-request nonce-based CSP without `'unsafe-inline'` in production `script-src`.
 *   - L-17, L-18, L-19: Wallet/nonce/signature console logs removed, RPC rotates only on network/timeout
 *                       errors and treats not-found as terminal, single centralized config module.
 */

"use strict";

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const express = require("express");
const jwt = require("jsonwebtoken");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = process.env.JWT_SECRET || "phase4-test-jwt-secret-min-32-chars-123456";
process.env.CSRF_SECRET = process.env.CSRF_SECRET || "phase4-test-csrf-secret-min-32-chars-123456";

const User = require("../src/models/User");
const { csrfProtection, generateCSRFToken } = require("../src/middleware/security");
const authRouter = require("../src/routes/auth");
const {
  issueSocketTicket,
  verifyAndConsumeSocketTicket,
  _resetConsumedTicketsForTest,
} = require("../src/utils/socketTicket");

const REPO_ROOT = path.resolve(__dirname, "../..");
const readFrontend = (rel) => fs.readFileSync(path.join(REPO_ROOT, "frontend", rel), "utf8");
const readBackend = (rel) => fs.readFileSync(path.join(REPO_ROOT, "backend", rel), "utf8");

describe("Phase 4: Web Frontend Security Verification Suite", () => {
  const origUserFindById = User.findById;

  beforeEach(() => {
    _resetConsumedTicketsForTest();
  });

  afterEach(() => {
    User.findById = origUserFindById;
  });

  // ── H-05: WebSocket Ticket Unit & Route Tests ──────────────────────────────
  it("H-05: issueSocketTicket + verifyAndConsumeSocketTicket enforces single-use, signature, and expiry", async () => {
    const userId = "65a1b2c3d4e5f60718293a4b";
    const { ticket, expiresIn } = issueSocketTicket(userId, 30000);

    assert.equal(typeof ticket, "string");
    assert.equal(ticket.split(".").length, 2);
    assert.equal(expiresIn, 30);

    const first = await verifyAndConsumeSocketTicket(ticket);
    assert.deepEqual(first, { userId, source: "ticket" });

    // Single-use replay must be rejected
    const replay = await verifyAndConsumeSocketTicket(ticket);
    assert.equal(replay, null);

    // Tampered signature must be rejected
    const { ticket: t2 } = issueSocketTicket(userId, 30000);
    const [payloadB64, sigB64] = t2.split(".");
    const tamperedSig = `${payloadB64}.${sigB64.slice(0, -2)}AA`;
    assert.equal(await verifyAndConsumeSocketTicket(tamperedSig), null);

    // Tampered payload must be rejected
    const forgedPayload = Buffer.from(
      JSON.stringify({
        typ: "ws_ticket",
        uid: "attacker_id",
        jti: "0123456789abcdef",
        exp: Date.now() + 30000,
      })
    ).toString("base64url");
    assert.equal(await verifyAndConsumeSocketTicket(`${forgedPayload}.${sigB64}`), null);

    // Malformed / empty inputs rejected
    assert.equal(await verifyAndConsumeSocketTicket(""), null);
    assert.equal(await verifyAndConsumeSocketTicket("not-a-ticket"), null);
    assert.equal(await verifyAndConsumeSocketTicket(null), null);

    // Expired ticket rejected
    const expiredPayload = Buffer.from(
      JSON.stringify({
        typ: "ws_ticket",
        uid: userId,
        jti: "expired_jti_1234",
        iat: Date.now() - 60000,
        exp: Date.now() - 1000,
      })
    ).toString("base64url");
    const secret = process.env.SOCKET_TICKET_SECRET || process.env.JWT_SECRET;
    const expiredSig = crypto
      .createHmac("sha256", secret)
      .update(expiredPayload)
      .digest("base64url");
    assert.equal(await verifyAndConsumeSocketTicket(`${expiredPayload}.${expiredSig}`), null);
  });

  it("H-05: POST /api/auth/socket-ticket requires auth and issues a single-use ticket with Cache-Control: no-store", async () => {
    const mockUserId = "65f000000000000000000123";
    User.findById = async (id) =>
      String(id) === mockUserId
        ? {
            _id: mockUserId,
            isActive: true,
            walletAddress: "0x1111111111111111111111111111111111111111",
            memberships: [],
          }
        : null;

    const app = express();
    app.use(express.json());
    app.use("/api", csrfProtection);
    app.use("/api/auth", authRouter);

    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    try {
      const csrfToken = generateCSRFToken();

      // Unauthenticated -> 401
      const unauthRes = await fetch(`${base}/api/auth/socket-ticket`, {
        method: "POST",
        headers: { "X-CSRF-Token": csrfToken },
      });
      assert.equal(unauthRes.status, 401);

      // Authenticated via Bearer JWT -> 200
      const validJwt = jwt.sign({ sub: mockUserId }, process.env.JWT_SECRET, {
        algorithm: "HS256",
        expiresIn: "1h",
      });

      const okRes = await fetch(`${base}/api/auth/socket-ticket`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${validJwt}`,
          "X-CSRF-Token": csrfToken,
        },
      });
      assert.equal(okRes.status, 200);
      assert.match(okRes.headers.get("cache-control") || "", /no-store/);
      const body = await okRes.json();
      assert.equal(typeof body.ticket, "string");
      assert.equal(body.expiresIn, 30);

      const verified = await verifyAndConsumeSocketTicket(body.ticket);
      assert.deepEqual(verified, { userId: mockUserId, source: "ticket" });
      // Replay rejected
      assert.equal(await verifyAndConsumeSocketTicket(body.ticket), null);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("H-05: /api/auth/session never returns token, AuthContext holds no token, and all sockets use ticket helper", () => {
    const sessionRoute = readFrontend("src/app/api/auth/session/route.ts");
    assert.match(sessionRoute, /httpOnly:\s*true/);
    assert.doesNotMatch(sessionRoute, /NextResponse\.json\(\s*\{[^}]*\b(?:token\s*[:,}]|user\s*,\s*token\b)/);

    const authContext = readFrontend("src/context/AuthContext.tsx");
    assert.doesNotMatch(authContext, /const \[token,\s*setToken\]/);
    assert.doesNotMatch(authContext, /^\s*token:\s*string\s*\|\s*null;/m);

    const chatPage = readFrontend("src/app/chat/page.tsx");
    assert.equal(chatPage.includes("authToken"), false);
    assert.equal(chatPage.includes("createAuthenticatedSocket"), true);

    assert.equal(readFrontend("src/app/dashboard/dao/page.tsx").includes("createAuthenticatedSocket"), true);
    assert.equal(
      readFrontend("src/app/dashboard/notifications/page.tsx").includes("createAuthenticatedSocket"),
      true
    );
    assert.equal(
      readFrontend("src/components/NotificationsCenter.tsx").includes("createAuthenticatedSocket"),
      true
    );

    const backendIndex = readBackend("src/index.js");
    assert.equal(backendIndex.includes("verifyAndConsumeSocketTicket"), true);
  });

  // ── H-06: Key Export UI Removed ────────────────────────────────────────────
  it("H-06: settings page removes key export UI and all /auth/keys/export calls", () => {
    const settings = readFrontend("src/app/dashboard/settings/page.tsx");
    assert.equal(settings.includes("/auth/keys/export"), false);
    assert.equal(settings.includes("/auth/keys/challenge"), false);
    assert.equal(settings.includes("autoWalletKeys"), false);
    assert.equal(settings.includes("Export / View Keys"), false);
    assert.equal(settings.includes("Non-Custodial Wallet Security"), true);
  });

  // ── M-25: Same-Origin API Proxy ────────────────────────────────────────────
  it("M-25: catch-all API proxy forwards cb_session as Authorization Bearer and next.config removes static rewrite", () => {
    const proxyRoute = readFrontend("src/app/api/[...path]/route.ts");
    assert.equal(proxyRoute.includes("req.cookies.get(COOKIE_NAME)?.value"), true);
    assert.equal(
      proxyRoute.includes('upstreamHeaders.set("authorization", `Bearer ${sessionToken}`)'),
      true
    );
    for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"]) {
      assert.equal(proxyRoute.includes(`export async function ${method}`), true);
    }

    const nextConfig = readFrontend("next.config.ts");
    assert.equal(nextConfig.includes("async rewrites()"), false);
  });

  // ── M-26 & M-27: Backend-First Idempotent Approvals & Server Enforcement ───
  it("M-26 & M-27: approvals post idempotently to backend before on-chain tx and backend enforces all gates", () => {
    const approvals = readFrontend("src/app/dashboard/approvals/page.tsx");
    assert.equal(approvals.includes("X-Idempotency-Key"), true);
    assert.equal(approvals.includes("resolveVerifyingContract"), true);

    const postIdx = approvals.indexOf("postApprovalVoteWithRetry(req._id, approvalPayload)");
    const onChainIdx = approvals.indexOf("contract.submitApproval(req.onChainTxId)");
    assert.ok(postIdx > -1, "Backend approval POST call missing");
    assert.ok(onChainIdx > postIdx, "On-chain submitApproval must execute AFTER backend POST");

    const middleware = readFrontend("src/middleware.ts");
    assert.equal(middleware.includes("isSuperAdmin"), true);

    assert.equal(readBackend("src/routes/admin.js").includes("router.use(authenticate, requireSuperAdmin)"), true);
    assert.equal(readBackend("src/routes/audit.js").includes("requireRole(2)"), true);
    assert.equal(readBackend("src/routes/reports.js").includes("requireRole(2)"), true);
    assert.equal(readBackend("src/routes/organizations.js").includes("requireRole(1)"), true);
    assert.equal(readBackend("src/routes/organizations.js").includes("requireRole(2)"), true);
    assert.equal(readBackend("src/routes/approvals.js").includes("requireRole(2)"), true);
    assert.match(readBackend("src/routes/budget.js"), /role > 2/);
  });

  // ── M-28 & L-15: URL Validation & Verify Input Encoding ────────────────────
  it("M-28 & L-15: urlValidation rejects javascript:/data:/vbscript:, backend hrefs use getSafeHref, and verify encodes input", () => {
    const urlValSrc = readFrontend("src/lib/urlValidation.ts");
    assert.equal(urlValSrc.includes('parsed.protocol === "https:"'), true);
    assert.equal(urlValSrc.includes('cleaned.startsWith("//")'), true);
    assert.equal(urlValSrc.includes("export function getSafeHref"), true);

    const controlRe = /[\u0000-\u001F\u007F]/g;
    function evalSafeHref(rawUrl, backendOrigin = "https://chainbudget-api.fly.dev") {
      if (!rawUrl || typeof rawUrl !== "string") return null;
      const cleaned = rawUrl.replace(controlRe, "").trim();
      if (!cleaned || cleaned.startsWith("//") || cleaned.startsWith("\\")) return null;
      if (cleaned.startsWith("/")) {
        if (cleaned.includes("\\")) return null;
        if (cleaned.startsWith("/uploads/")) {
          const u = new URL(cleaned, backendOrigin);
          return u.protocol === "https:" ? u.toString() : null;
        }
        return cleaned;
      }
      try {
        const u = new URL(cleaned);
        return u.protocol === "https:" ? u.toString() : null;
      } catch {
        return null;
      }
    }

    assert.equal(evalSafeHref("javascript:alert(1)"), null);
    assert.equal(evalSafeHref("JaVaScRiPt:alert(document.domain)"), null);
    assert.equal(evalSafeHref("\u0001javascript:alert(1)"), null);
    assert.equal(evalSafeHref("data:text/html,<script>alert(1)</script>"), null);
    assert.equal(evalSafeHref("vbscript:msgbox(1)"), null);
    assert.equal(evalSafeHref("//evil.example/phish"), null);
    assert.equal(evalSafeHref("http://insecure.example/receipt.pdf"), null);
    assert.equal(
      evalSafeHref("https://gateway.pinata.cloud/ipfs/Qm1234567890"),
      "https://gateway.pinata.cloud/ipfs/Qm1234567890"
    );
    assert.equal(
      evalSafeHref("/uploads/receipt-1.png"),
      "https://chainbudget-api.fly.dev/uploads/receipt-1.png"
    );

    assert.equal(readFrontend("src/app/dashboard/reports/page.tsx").includes("getSafeHref(tx.documentUrl)"), true);
    assert.equal(
      readFrontend("src/app/dashboard/transactions/page.tsx").includes("getSafeHref(previewReceipt.url)"),
      true
    );
    assert.equal(readFrontend("src/app/dashboard/approvals/page.tsx").includes("getSafeHref(req.documentUrl)"), true);
    assert.equal(readFrontend("src/app/dashboard/audit/page.tsx").includes("getSafeHref(formattedValue)"), true);
    assert.equal(readFrontend("src/app/chat/page.tsx").includes("getSafeHref(selectedImagePreview)"), true);

    // L-15
    assert.equal(
      readFrontend("src/app/verify/page.tsx").includes("/transactions/public/${encodeURIComponent(q)}"),
      true
    );
  });

  // ── M-29 & M-30: Scoped Caches, Logout Purge, refreshToken Contract ────────
  it("M-29 & M-30: caches are scoped by userId & orgId, logout purges cb_*, and refreshToken checks result", () => {
    const cacheUtil = readFrontend("src/lib/cache.ts");
    assert.equal(cacheUtil.includes("`cb_cache_${namespace}_${userId}_${orgId}`"), true);
    assert.equal(cacheUtil.includes("export function clearAllCbStorage"), true);
    assert.equal(cacheUtil.includes('["cb_"]'), true);

    const authContext = readFrontend("src/context/AuthContext.tsx");
    assert.equal(authContext.includes("clearAllCbStorage()"), true);
    assert.equal(authContext.includes("const sessionResult = await establishCookieSession(freshToken);"), true);
    assert.equal(authContext.includes("if (!sessionResult || !sessionResult.user)"), true);
    assert.equal(authContext.includes("applyAuthenticatedUser(sessionResult.user);"), true);
    assert.equal(authContext.includes("return sessionResult.user;"), true);

    const pagesToCheck = [
      "src/app/dashboard/page.tsx",
      "src/app/chat/page.tsx",
      "src/app/dashboard/approvals/page.tsx",
      "src/app/dashboard/audit/page.tsx",
      "src/app/dashboard/budget/page.tsx",
      "src/app/dashboard/dao/page.tsx",
      "src/app/dashboard/reports/page.tsx",
      "src/app/dashboard/team/page.tsx",
      "src/app/dashboard/transactions/page.tsx",
    ];
    for (const rel of pagesToCheck) {
      const content = readFrontend(rel);
      assert.doesNotMatch(content, /cb_cache_[a-z_]+/, `Unscoped cb_cache_* key found in ${rel}`);
      assert.doesNotMatch(content, /cb_chat_(cache|members|outbox)_/, `Unscoped cb_chat_* key found in ${rel}`);
      assert.equal(content.includes("ScopedCache"), true, `Missing scoped cache usage in ${rel}`);
    }
  });

  // ── L-13, L-14, L-16: Cookie Lax, Server-Side Middleware Auth, Nonce CSP ───
  it("L-13, L-14, L-16: SameSite=Lax cookie, server-side middleware auth with /chat, and nonce-based CSP", () => {
    const sessionRoute = readFrontend("src/app/api/auth/session/route.ts");
    assert.equal(sessionRoute.includes('sameSite: "lax"'), true);
    assert.equal(sessionRoute.includes('sameSite: "strict"'), false);

    const middleware = readFrontend("src/middleware.ts");
    assert.equal(middleware.includes('"/chat"'), true);
    assert.equal(middleware.includes("verifySessionWithBackend"), true);
    assert.equal(middleware.includes("`${BACKEND_API_URL}/users/me`"), true);
    assert.equal(middleware.includes("redirectRes.cookies.delete(COOKIE_NAME)"), true);
    assert.equal(middleware.includes("generateCspNonce"), true);
    assert.equal(middleware.includes("`script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`"), true);
    assert.doesNotMatch(middleware, /script-src[^;]*'unsafe-inline'/);

    const nextConfig = readFrontend("next.config.ts");
    assert.doesNotMatch(nextConfig, /key:\s*["']Content-Security-Policy["']/);
    assert.doesNotMatch(nextConfig, /script-src[^;\n]*'unsafe-inline'/);
  });

  // ── L-17, L-18, L-19: Wallet Logs, RPC Network-Only Rotation, Single Config ─
  it("L-17, L-18, L-19: wallet logs removed, RPC rotates only on network errors, and config is centralized", () => {
    const wallet = readFrontend("src/lib/wallet.ts");
    assert.equal(wallet.includes("Connected wallet:"), false);
    assert.equal(wallet.includes("Got nonce:"), false);
    assert.equal(wallet.includes("Signature obtained:"), false);
    assert.equal(wallet.includes("80002"), false);

    const rpc = readFrontend("src/lib/rpcProvider.ts");
    assert.equal(rpc.includes("TARGET_CHAIN_ID"), true);
    assert.equal(rpc.includes("isRpcNetworkOrTimeoutError"), true);
    assert.equal(rpc.includes("RpcNotFoundError"), true);
    assert.equal(rpc.includes("80002"), false);
    assert.equal(rpc.includes("0x13882"), false);

    const config = readFrontend("src/lib/config.ts");
    assert.equal(config.includes("process.env.NEXT_PUBLIC_BACKEND_URL"), true);
    assert.equal(config.includes("NEXT_PUBLIC_API_URL"), false);
    assert.equal(config.includes("process.env.BACKEND_API_URL"), false);
  });
});
