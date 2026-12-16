/**
 * Tests: Phase 1 — Authentication & Authorization Integration Suite
 *
 * Mounts the real Express routers behind real HS256 JWT authentication and real
 * stateless CSRF middleware, verifying every Phase 1 exit criterion and finding:
 *   - C-01: Register signature proof + no rebind of Asgardeo accounts (401/409) + invite token (403)
 *   - C-02: Key export requires signed challenge (401)
 *   - C-03 & L-51: Non-member rejected on GET /transactions & GET /transactions/pending-count (403)
 *   - H-07: Cross-org GET /ai/forecast rejected (403)
 *   - H-08: Cross-org GET /notifications, POST /notifications/read-all, POST /notifications/:id/read rejected (403)
 *   - H-09: POST /dao/proposals with revoked org via req.body.orgId rejected (403)
 *   - H-10: PATCH /transactions/:id/execute rejects pending or already-executed (409) & blocks escrow regression
 *   - H-11: documentUrl rejects javascript: and SVG data URIs on create/receipt (400) & sanitizes public output
 *   - H-12: OrgDocument upload does not pin plaintext KYC documents to public IPFS
 *   - H-13: OIDC attachUser rejects email-based linking when email_verified is false/missing (403)
 *   - H-14: Escrow self-release by submitter-admin blocked (403 on payer role; cannot set payerApproved)
 *   - H-15: PATCH /approvals/:txId/hash rejects unexecuted (409), overwrite (409), and unverified hash (400)
 *   - M-01 & M-02: Cross-org /users/by-email & /by-wallet return 404 + strip email; Level 4 members strip PII
 *   - M-03: Cross-org chat replyTo rejected (400)
 *   - M-07: Authenticated /api/auth/* routes require CSRF (403)
 *   - M-08: CORS dot-boundary rejects lookalike domains
 *   - M-09: DAO GET /proposals strips memberships from creator/voter
 */

"use strict";

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const crypto = require("node:crypto");
const express = require("express");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const { ethers } = require("ethers");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = process.env.JWT_SECRET || "phase1-test-jwt-secret-min-32-chars-123456";
process.env.CSRF_SECRET = process.env.CSRF_SECRET || "phase1-test-csrf-secret-min-32-chars-123456";
process.env.ENCRYPTION_SECRET = process.env.ENCRYPTION_SECRET || "12345678901234567890123456789012";

const User = require("../src/models/User");
const Organization = require("../src/models/Organization");
const Transaction = require("../src/models/Transaction");
const Notification = require("../src/models/Notification");
const Approval = require("../src/models/Approval");
const AuditLog = require("../src/models/AuditLog");
const ChatMessage = require("../src/models/ChatMessage");
const Proposal = require("../src/models/Proposal");

const { authenticate } = require("../src/middleware/auth");
const { csrfProtection, generateCSRFToken } = require("../src/middleware/security");
const { isAllowedCorsOrigin } = require("../src/utils/corsOrigins");
const { isSafeDocumentUrl, sanitizePublicDocumentUrl } = require("../src/utils/urlValidation");

const authRouter = require("../src/routes/auth");
const transactionsRouter = require("../src/routes/transactions");
const aiRouter = require("../src/routes/ai");
const notificationsRouter = require("../src/routes/notifications");
const daoRouter = require("../src/routes/dao");
const approvalsRouter = require("../src/routes/approvals");
const usersRouter = require("../src/routes/users");
const orgsRouter = require("../src/routes/organizations");
const chatRouter = require("../src/routes/chat");

describe("Phase 1: Auth & Authorization Integration Suite", () => {
  let server;
  let baseUrl;
  const originals = {};

  const orgA = new mongoose.Types.ObjectId();
  const orgB = new mongoose.Types.ObjectId();
  const revokedOrgId = new mongoose.Types.ObjectId();

  const execAId = new mongoose.Types.ObjectId();
  const viewerAId = new mongoose.Types.ObjectId();
  const execBId = new mongoose.Types.ObjectId();
  const inviteStubId = new mongoose.Types.ObjectId();

  const pendingTxId = new mongoose.Types.ObjectId();
  const approvedExecutedTxId = new mongoose.Types.ObjectId();
  const releasedEscrowTxId = new mongoose.Types.ObjectId();
  const lockedEscrowTxId = new mongoose.Types.ObjectId();
  const notifBId = new mongoose.Types.ObjectId();
  const msgOrgBId = new mongoose.Types.ObjectId();
  const validInviteToken = crypto.randomBytes(32).toString("hex");

  function attachRoleHelper(u) {
    return {
      ...u,
      id: u._id.toString(),
      getRoleInOrg(oid) {
        const m = (this.memberships || []).find(
          (x) => (x.organization._id || x.organization).toString() === oid.toString() && x.isActive !== false
        );
        return m ? m.roleLevel : null;
      },
      async save() {
        return this;
      },
    };
  }

  const usersById = new Map();
  const execA = attachRoleHelper({
    _id: execAId,
    asgardeoId: "asg-exec-a",
    email: "execa@orga.ph",
    displayName: "Exec A",
    walletAddress: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    walletType: "asgardeo_generated",
    linkedWallets: ["0xdddddddddddddddddddddddddddddddddddddddd"],
    isActive: true,
    isSuperAdmin: false,
    memberships: [{ organization: orgA, roleLevel: 1, isActive: true }],
  });
  const viewerA = attachRoleHelper({
    _id: viewerAId,
    asgardeoId: "asg-viewer-a",
    email: "viewera@orga.ph",
    displayName: "Viewer A",
    walletAddress: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    walletType: "embedded_bip44",
    linkedWallets: [],
    isActive: true,
    isSuperAdmin: false,
    memberships: [{ organization: orgA, roleLevel: 4, isActive: true }],
  });
  const execB = attachRoleHelper({
    _id: execBId,
    asgardeoId: "asg-exec-b",
    email: "execb@orgb.ph",
    displayName: "Exec B",
    walletAddress: "0xcccccccccccccccccccccccccccccccccccccccc",
    walletType: "embedded_bip44",
    linkedWallets: [],
    isActive: true,
    isSuperAdmin: false,
    memberships: [
      { organization: orgB, roleLevel: 1, isActive: true },
      { organization: revokedOrgId, roleLevel: 1, isActive: true },
    ],
  });
  const inviteStub = attachRoleHelper({
    _id: inviteStubId,
    email: "invited@orga.ph",
    displayName: "Invited Stub",
    walletAddress: null,
    inviteTokenHash: crypto.createHash("sha256").update(validInviteToken).digest("hex"),
    inviteTokenExpiresAt: new Date(Date.now() + 3600 * 1000),
    isActive: true,
    isSuperAdmin: false,
    memberships: [{ organization: orgA, roleLevel: 3, isActive: true }],
  });

  [execA, viewerA, execB, inviteStub].forEach((u) => usersById.set(u._id.toString(), u));

  const orgsById = new Map([
    [
      orgA.toString(),
      {
        _id: orgA,
        name: "Org A",
        isActive: true,
        highValueThreshold: 10000,
        requiredApprovals: 2,
        contractAddress: "0x1000000000000000000000000000000000000001",
        verification: { status: "verified" },
      },
    ],
    [
      revokedOrgId.toString(),
      {
        _id: revokedOrgId,
        name: "Revoked Org",
        isActive: true,
        verification: { status: "revoked", revocationReason: "Expired registration" },
      },
    ],
  ]);

  let txStore;

  function resetTxStore() {
    txStore = new Map([
      [
        pendingTxId.toString(),
        {
          _id: pendingTxId,
          organization: orgA,
          submittedBy: viewerAId,
          status: "pending_approval",
          executed: false,
          isEscrow: false,
          escrowStatus: "none",
          blockchainTxHash: null,
          async save() {
            return this;
          },
        },
      ],
      [
        approvedExecutedTxId.toString(),
        {
          _id: approvedExecutedTxId,
          organization: orgA,
          submittedBy: viewerAId,
          status: "approved",
          executed: true,
          isEscrow: false,
          escrowStatus: "none",
          blockchainTxHash: null,
          async save() {
            return this;
          },
        },
      ],
      [
        releasedEscrowTxId.toString(),
        {
          _id: releasedEscrowTxId,
          organization: orgA,
          submittedBy: viewerAId,
          status: "approved",
          executed: false,
          isEscrow: true,
          escrowStatus: "released",
          async save() {
            return this;
          },
        },
      ],
      [
        lockedEscrowTxId.toString(),
        {
          _id: lockedEscrowTxId,
          organization: orgA,
          submittedBy: {
            _id: execAId,
            walletAddress: execA.walletAddress,
            displayName: execA.displayName,
            email: execA.email,
          },
          status: "approved",
          executed: true,
          isEscrow: true,
          escrowStatus: "locked",
          payerApproved: false,
          payeeApproved: false,
          onChainTxId: null,
          async save() {
            return this;
          },
        },
      ],
    ]);
  }

  function makeQuery(doc) {
    const q = Promise.resolve(doc);
    q.select = () => q;
    q.lean = () => q;
    q.populate = () => q;
    q.sort = () => q;
    q.limit = () => q;
    q.session = () => q;
    return q;
  }

  function tokenFor(user) {
    return jwt.sign(
      { sub: user._id.toString(), wallet: user.walletAddress, iss: "chainbudget-api" },
      process.env.JWT_SECRET,
      { algorithm: "HS256", expiresIn: "1h" }
    );
  }

  async function reqHttp(method, urlPath, { body, token, csrf } = {}) {
    const headers = { "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (csrf) headers["X-CSRF-Token"] = csrf;
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json };
  }

  before(async () => {
    delete process.env.DISABLE_KEY_EXPORT;
    delete process.env.DISABLE_MARK_EXECUTED;
    resetTxStore();

    originals.UserFindById = User.findById;
    originals.UserFindOne = User.findOne;
    originals.UserFind = User.find;
    originals.OrgFindById = Organization.findById;
    originals.TxFindById = Transaction.findById;
    originals.TxFindOneAndUpdate = Transaction.findOneAndUpdate;
    originals.NotifFindById = Notification.findById;
    originals.ApprovalFindOneAndUpdate = Approval.findOneAndUpdate;
    originals.AuditCreate = AuditLog.create;
    originals.ChatFindOne = ChatMessage.findOne;
    originals.ProposalFindById = Proposal.findById;
    originals.StartSession = mongoose.startSession;

    mongoose.startSession = async () => ({
      startTransaction() {},
      async abortTransaction() {},
      async commitTransaction() {},
      endSession() {},
    });

    User.findById = (id) => makeQuery(usersById.get(String(id)) || null);
    User.findOne = (query) => {
      if (Array.isArray(query?.$or)) {
        const match = [...usersById.values()].find((u) =>
          query.$or.some((clause) => {
            if (clause.walletAddress) {
              return u.walletAddress && u.walletAddress.toLowerCase() === clause.walletAddress.toLowerCase();
            }
            if (clause.linkedWallets) {
              return (
                Array.isArray(u.linkedWallets) &&
                u.linkedWallets.some((w) => w.toLowerCase() === clause.linkedWallets.toLowerCase())
              );
            }
            return false;
          })
        );
        return makeQuery(match || null);
      }
      if (query?.walletAddress) {
        const match = [...usersById.values()].find(
          (u) => u.walletAddress && u.walletAddress.toLowerCase() === query.walletAddress.toLowerCase()
        );
        return makeQuery(match || null);
      }
      if (query?.email) {
        const match = [...usersById.values()].find(
          (u) => u.email && u.email.toLowerCase() === query.email.toLowerCase()
        );
        return makeQuery(match || null);
      }
      if (query?.asgardeoId) {
        const match = [...usersById.values()].find((u) => u.asgardeoId === query.asgardeoId);
        return makeQuery(match || null);
      }
      return makeQuery(null);
    };
    User.find = (query) => {
      const targetOrg = (
        query?.memberships?.$elemMatch?.organization || query?.["memberships.organization"]
      )?.toString();
      const requireUserActive = query?.isActive;
      const matches = [...usersById.values()]
        .filter((u) => {
          if (requireUserActive && typeof requireUserActive === "object" && requireUserActive.$ne === false) {
            if (u.isActive === false) return false;
          }
          return (u.memberships || []).some(
            (m) => m.organization.toString() === targetOrg && m.isActive !== false
          );
        })
        .map((u) => ({
          _id: u._id,
          displayName: u.displayName,
          email: u.email,
          walletAddress: u.walletAddress,
          avatarUrl: u.avatarUrl || "",
          memberships: u.memberships,
        }));
      return makeQuery(matches);
    };

    Organization.findById = (id) => makeQuery(orgsById.get(String(id)) || null);
    Transaction.findById = (id) => makeQuery(txStore.get(String(id)) || null);
    Transaction.findOneAndUpdate = (filter, update = {}) => {
      const doc = txStore.get(String(filter?._id));
      if (!doc) return makeQuery(null);
      for (const [k, cond] of Object.entries(filter || {})) {
        if (k === "_id") continue;
        const val = doc[k];
        if (cond && typeof cond === "object" && "$ne" in cond) {
          if (val === cond.$ne) return makeQuery(null);
        } else if (val !== cond) {
          return makeQuery(null);
        }
      }
      if (update.$set) {
        Object.assign(doc, update.$set);
      }
      return makeQuery(doc);
    };
    Notification.findById = (id) =>
      makeQuery(
        String(id) === notifBId.toString()
          ? { _id: notifBId, organization: orgB, recipientUser: null, readBy: [], async save() {} }
          : null
      );
    Approval.findOneAndUpdate = async () => ({});
    AuditLog.create = async () => ({});
    ChatMessage.findOne = (query) => {
      // Only msgOrgBId exists, and it belongs to orgB — never orgA
      if (
        String(query?._id) === msgOrgBId.toString() &&
        String(query?.organization) === orgB.toString()
      ) {
        return makeQuery({ _id: msgOrgBId, organization: orgB });
      }
      return makeQuery(null);
    };
    Proposal.findById = () =>
      makeQuery({
        _id: new mongoose.Types.ObjectId(),
        organization: orgB,
        creator: execAId, // execA is creator, but NOT a member of orgB (removed ex-member)
        async save() {
          return this;
        },
      });

    const app = express();
    app.use(express.json());
    app.use("/api/", csrfProtection);
    app.use("/api/auth", authRouter);
    app.use("/api/transactions", transactionsRouter);
    app.use("/api/ai", aiRouter);
    app.use("/api/notifications", notificationsRouter);
    app.use("/api/dao", daoRouter);
    app.use("/api/approvals", approvalsRouter);
    app.use("/api/users", usersRouter);
    app.use("/api/organizations", orgsRouter);
    app.use("/api/chat", chatRouter);

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    User.findById = originals.UserFindById;
    User.findOne = originals.UserFindOne;
    User.find = originals.UserFind;
    Organization.findById = originals.OrgFindById;
    Transaction.findById = originals.TxFindById;
    Transaction.findOneAndUpdate = originals.TxFindOneAndUpdate;
    Notification.findById = originals.NotifFindById;
    Approval.findOneAndUpdate = originals.ApprovalFindOneAndUpdate;
    AuditLog.create = originals.AuditCreate;
    ChatMessage.findOne = originals.ChatFindOne;
    Proposal.findById = originals.ProposalFindById;
    mongoose.startSession = originals.StartSession;
    approvalsRouter._setTxVerifier(null);
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  // ── C-01 & C-02 ────────────────────────────────────────────────────────────
  it("C-01: unsigned POST /api/auth/register is rejected with 401", async () => {
    const w = ethers.Wallet.createRandom();
    const { status } = await reqHttp("POST", "/api/auth/register", {
      body: { walletAddress: w.address, displayName: "NoSig", email: "nosig@example.ph" },
    });
    assert.equal(status, 401);
  });

  it("C-01: signed POST /api/auth/register attempting Case A rebind returns 409", async () => {
    const attacker = ethers.Wallet.createRandom();
    const ts = Date.now();
    const signature = await attacker.signMessage(`ChainBudget Register: ${attacker.address.toLowerCase()}:${ts}`);
    const { status } = await reqHttp("POST", "/api/auth/register", {
      body: {
        walletAddress: attacker.address,
        displayName: "Attacker",
        email: execA.email,
        registrationTimestamp: ts,
        signature,
      },
    });
    assert.equal(status, 409);
  });

  it("C-01: signed POST /api/auth/register claiming invite stub without valid inviteToken returns 403", async () => {
    const w = ethers.Wallet.createRandom();
    const ts = Date.now();
    const signature = await w.signMessage(`ChainBudget Register: ${w.address.toLowerCase()}:${ts}`);
    const { status } = await reqHttp("POST", "/api/auth/register", {
      body: {
        walletAddress: w.address,
        displayName: "Stub Attacker",
        email: inviteStub.email,
        registrationTimestamp: ts,
        signature,
      },
    });
    assert.equal(status, 403);
  });

  it("C-02 + M-07: POST /api/auth/keys/export requires CSRF (403) and signed challenge (401)", async () => {
    const noCsrf = await reqHttp("POST", "/api/auth/keys/export", {
      token: tokenFor(execA),
      body: {},
    });
    assert.equal(noCsrf.status, 403);

    const noSig = await reqHttp("POST", "/api/auth/keys/export", {
      token: tokenFor(execA),
      csrf: generateCSRFToken(),
      body: {},
    });
    assert.equal(noSig.status, 401);
  });

  // ── H-13 ───────────────────────────────────────────────────────────────────
  it("H-13: attachUser blocks email-based linking when email_verified is missing or false", async () => {
    const attachUser = authenticate[1];
    let statusCode = null;
    let body = null;
    let nextCalled = false;

    const req = {
      auth: { sub: "new-asgardeo-sub", email: execA.email, email_verified: false, _source: "asgardeo" },
      headers: {},
    };
    const res = {
      status(c) {
        statusCode = c;
        return this;
      },
      json(b) {
        body = b;
        return this;
      },
    };
    await attachUser(req, res, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, false);
    assert.equal(statusCode, 409); // existing user already has another asgardeoId

    // Unverified token targeting inviteStub (no asgardeoId yet) -> 403
    statusCode = null;
    body = null;
    const req2 = {
      auth: { sub: "brand-new-sub", email: inviteStub.email, email_verified: false, _source: "asgardeo" },
      headers: {},
    };
    await attachUser(req2, res, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, false);
    assert.equal(statusCode, 403);
    assert.match(body.error, /verification is required/i);
  });

  // ── C-03, L-51, H-07, H-08 ─────────────────────────────────────────────────
  it("C-03 & L-51: GET /transactions and GET /transactions/pending-count return 403 for non-members", async () => {
    const rList = await reqHttp("GET", `/api/transactions?orgId=${orgB}`, {
      token: tokenFor(execA),
    });
    assert.equal(rList.status, 403);

    const rCount = await reqHttp("GET", `/api/transactions/pending-count?orgId=${orgB}`, {
      token: tokenFor(execA),
    });
    assert.equal(rCount.status, 403);
  });

  it("H-07: GET /api/ai/forecast returns 403 for non-member orgId", async () => {
    const res = await reqHttp("GET", `/api/ai/forecast?orgId=${orgB}`, {
      token: tokenFor(execA),
    });
    assert.equal(res.status, 403);
  });

  it("H-08: cross-org notifications read and mark-read return 403", async () => {
    const rGet = await reqHttp("GET", `/api/notifications?orgId=${orgB}`, {
      token: tokenFor(execA),
    });
    assert.equal(rGet.status, 403);

    const rReadAll = await reqHttp("POST", "/api/notifications/read-all", {
      token: tokenFor(execA),
      csrf: generateCSRFToken(),
      body: { orgId: orgB.toString() },
    });
    assert.equal(rReadAll.status, 403);

    const rReadOne = await reqHttp("POST", `/api/notifications/${notifBId}/read`, {
      token: tokenFor(execA),
      csrf: generateCSRFToken(),
      body: {},
    });
    assert.equal(rReadOne.status, 403);
  });

  // ── H-09 & M-09 ────────────────────────────────────────────────────────────
  it("H-09: POST /api/dao/proposals with revoked org passed via req.body.orgId returns 403", async () => {
    const res = await reqHttp("POST", "/api/dao/proposals", {
      token: tokenFor(execB),
      csrf: generateCSRFToken(),
      body: {
        orgId: revokedOrgId.toString(),
        title: "Test Proposal",
        description: "Should be blocked by requireVerifiedOrg",
        amount: 1000,
      },
    });
    assert.equal(res.status, 403);
    assert.equal(res.json.error, "ORGANIZATION_VERIFICATION_REVOKED");
  });

  it("M-09: DAO route no longer populates memberships on creator or voter", () => {
    const daoSrc = fs.readFileSync(path.join(__dirname, "../src/routes/dao.js"), "utf8");
    assert.doesNotMatch(daoSrc, /populate\(["'](creator|voter)["']\s*,\s*["'][^"']*memberships/);
  });

  // ── H-10 ───────────────────────────────────────────────────────────────────
  it("H-10: PATCH /api/transactions/:id/execute rejects pending (409), already-executed (409), and preserves released escrowStatus", async () => {
    resetTxStore();

    const rPending = await reqHttp("PATCH", `/api/transactions/${pendingTxId}/execute`, {
      token: tokenFor(execA),
      csrf: generateCSRFToken(),
      body: {},
    });
    assert.equal(rPending.status, 409);

    const rAlready = await reqHttp("PATCH", `/api/transactions/${approvedExecutedTxId}/execute`, {
      token: tokenFor(execA),
      csrf: generateCSRFToken(),
      body: {},
    });
    assert.equal(rAlready.status, 409);

    const rEscrow = await reqHttp("PATCH", `/api/transactions/${releasedEscrowTxId}/execute`, {
      token: tokenFor(execA),
      csrf: generateCSRFToken(),
      body: {},
    });
    assert.equal(rEscrow.status, 200);
    assert.equal(txStore.get(releasedEscrowTxId.toString()).escrowStatus, "released");
  });

  // ── H-11 & H-12 ────────────────────────────────────────────────────────────
  it("H-11: documentUrl rejects javascript: and SVG data URIs on create, receipt, and public output", async () => {
    assert.equal(isSafeDocumentUrl("javascript:alert(1)"), false);
    assert.equal(isSafeDocumentUrl("data:image/svg+xml;base64,PHN2Zz4="), false);
    assert.equal(isSafeDocumentUrl("https://gateway.pinata.cloud/ipfs/QmTest"), true);
    assert.equal(isSafeDocumentUrl("/uploads/receipt_123.png"), true);
    assert.equal(sanitizePublicDocumentUrl("javascript:alert(1)"), null);

    const rCreate = await reqHttp("POST", "/api/transactions", {
      token: tokenFor(execA),
      csrf: generateCSRFToken(),
      body: {
        organizationId: orgA.toString(),
        type: "income",
        amount: 500,
        description: "Test XSS link",
        documentUrl: "javascript:alert(1)",
      },
    });
    assert.equal(rCreate.status, 400);

    const rReceipt = await reqHttp("PATCH", `/api/transactions/${approvedExecutedTxId}/receipt`, {
      token: tokenFor(execA),
      csrf: generateCSRFToken(),
      body: { documentUrl: "data:image/svg+xml;base64,PHN2Zz4=" },
    });
    assert.equal(rReceipt.status, 400);
  });

  it("H-12: orgApplications.js does not pin plaintext KYC documents to public IPFS", () => {
    const src = fs.readFileSync(path.join(__dirname, "../src/routes/orgApplications.js"), "utf8");
    assert.doesNotMatch(src, /uploadToPinata\s*\(/);
  });

  // ── H-14 ───────────────────────────────────────────────────────────────────
  it("H-14: escrow release blocks submitter-admin from self-releasing both payer and payee", async () => {
    resetTxStore();

    // Explicit payer role attempt by submitter-admin -> 403
    const rPayer = await reqHttp("POST", `/api/transactions/${lockedEscrowTxId}/release-escrow`, {
      token: tokenFor(execA),
      csrf: generateCSRFToken(),
      body: { role: "payer" },
    });
    assert.equal(rPayer.status, 403);

    // Default call by submitter-admin only records payeeApproved, never payerApproved or released
    const rPayee = await reqHttp("POST", `/api/transactions/${lockedEscrowTxId}/release-escrow`, {
      token: tokenFor(execA),
      csrf: generateCSRFToken(),
      body: {},
    });
    assert.equal(rPayee.status, 200);
    const updated = txStore.get(lockedEscrowTxId.toString());
    assert.equal(updated.payeeApproved, true);
    assert.equal(updated.payerApproved, false);
    assert.equal(updated.escrowStatus, "locked");
  });

  // ── H-15 ───────────────────────────────────────────────────────────────────
  it("H-15: PATCH /api/approvals/:txId/hash requires executed tx, verifies on-chain, and blocks overwrite", async () => {
    resetTxStore();
    const txHash1 = "0x" + "a".repeat(64);
    const txHash2 = "0x" + "b".repeat(64);

    // Unexecuted pending tx -> 409
    const rPending = await reqHttp("PATCH", `/api/approvals/${pendingTxId}/hash`, {
      token: tokenFor(execA),
      csrf: generateCSRFToken(),
      body: { blockchainTxHash: txHash1 },
    });
    assert.equal(rPending.status, 409);

    // Executed tx with failing on-chain verification -> 400
    approvalsRouter._setTxVerifier(async () => ({ valid: false, reason: "Not mined" }));
    const rUnverified = await reqHttp("PATCH", `/api/approvals/${approvedExecutedTxId}/hash`, {
      token: tokenFor(execA),
      csrf: generateCSRFToken(),
      body: { blockchainTxHash: txHash1 },
    });
    assert.equal(rUnverified.status, 400);

    // Executed tx with valid on-chain receipt -> 200
    approvalsRouter._setTxVerifier(async () => ({ valid: true, receipt: { status: 1 } }));
    const rOk = await reqHttp("PATCH", `/api/approvals/${approvedExecutedTxId}/hash`, {
      token: tokenFor(execA),
      csrf: generateCSRFToken(),
      body: { blockchainTxHash: txHash1 },
    });
    assert.equal(rOk.status, 200);

    // Attempt to overwrite with a different hash -> 409
    const rOverwrite = await reqHttp("PATCH", `/api/approvals/${approvedExecutedTxId}/hash`, {
      token: tokenFor(execA),
      csrf: generateCSRFToken(),
      body: { blockchainTxHash: txHash2 },
    });
    assert.equal(rOverwrite.status, 409);
  });

  // ── M-01 & M-02 ────────────────────────────────────────────────────────────
  it("M-01: /users/by-email and /by-wallet reject cross-org lookups (404) and omit email for shared-org members", async () => {
    const rForeignEmail = await reqHttp("GET", `/api/users/by-email/${encodeURIComponent(execB.email)}`, {
      token: tokenFor(execA),
    });
    assert.equal(rForeignEmail.status, 404);

    const rForeignWallet = await reqHttp("GET", `/api/users/by-wallet/${execB.walletAddress}`, {
      token: tokenFor(execA),
    });
    assert.equal(rForeignWallet.status, 404);

    const rShared = await reqHttp("GET", `/api/users/by-email/${encodeURIComponent(viewerA.email)}`, {
      token: tokenFor(execA),
    });
    assert.equal(rShared.status, 200);
    assert.equal(rShared.json.displayName, viewerA.displayName);
    assert.equal(rShared.json.email, undefined);
  });

  it("Invite lookup: Level 1 org admin can resolve registered user name by email/wallet without exposing email, while non-admins get 403", async () => {
    const rEmail = await reqHttp(
      "GET",
      `/api/users/${orgA}/invite-lookup?identifier=${encodeURIComponent(execB.email)}`,
      { token: tokenFor(execA) }
    );
    assert.equal(rEmail.status, 200);
    assert.equal(rEmail.json.found, true);
    assert.equal(rEmail.json.displayName, execB.displayName);
    assert.equal(rEmail.json.hasWallet, true);
    assert.equal(rEmail.json.alreadyMember, false);
    assert.equal(rEmail.json.email, undefined);

    const rWallet = await reqHttp(
      "GET",
      `/api/users/${orgA}/invite-lookup?identifier=${encodeURIComponent(execB.walletAddress)}`,
      { token: tokenFor(execA) }
    );
    assert.equal(rWallet.status, 200);
    assert.equal(rWallet.json.found, true);
    assert.equal(rWallet.json.displayName, execB.displayName);
    assert.equal(rWallet.json.alreadyMember, false);
    assert.equal(rWallet.json.email, undefined);

    const rExisting = await reqHttp(
      "GET",
      `/api/users/${orgA}/invite-lookup?identifier=${encodeURIComponent(viewerA.email)}`,
      { token: tokenFor(execA) }
    );
    assert.equal(rExisting.status, 200);
    assert.equal(rExisting.json.found, true);
    assert.equal(rExisting.json.alreadyMember, true);

    const rUnknown = await reqHttp(
      "GET",
      `/api/users/${orgA}/invite-lookup?identifier=${encodeURIComponent("unknown-person@example.com")}`,
      { token: tokenFor(execA) }
    );
    assert.equal(rUnknown.status, 200);
    assert.equal(rUnknown.json.found, false);
    assert.equal(rUnknown.json.displayName, "");

    const rInvalid = await reqHttp(
      "GET",
      `/api/users/${orgA}/invite-lookup?identifier=${encodeURIComponent("not-an-email")}`,
      { token: tokenFor(execA) }
    );
    assert.equal(rInvalid.status, 400);

    const rForbidden = await reqHttp(
      "GET",
      `/api/users/${orgA}/invite-lookup?identifier=${encodeURIComponent(execB.email)}`,
      { token: tokenFor(viewerA) }
    );
    assert.equal(rForbidden.status, 403);
  });

  it("M-02: Level 4 viewers do not receive email or asgardeoId on member lists", async () => {
    const rUsers = await reqHttp("GET", `/api/users/${orgA}/members`, {
      token: tokenFor(viewerA),
    });
    assert.equal(rUsers.status, 200);
    assert.ok(Array.isArray(rUsers.json) && rUsers.json.length > 0);
    for (const m of rUsers.json) {
      assert.equal(m.email, undefined);
      assert.equal(m.asgardeoId, undefined);
    }

    const rOrgs = await reqHttp("GET", `/api/organizations/${orgA}/members`, {
      token: tokenFor(viewerA),
    });
    assert.equal(rOrgs.status, 200);
    for (const m of rOrgs.json) {
      assert.equal(m.email, undefined);
      assert.equal(m.asgardeoId, undefined);
    }
  });

  // ── M-03 ───────────────────────────────────────────────────────────────────
  it("M-03: POST /api/chat/:orgId/messages rejects replyTo from another organization with 400", async () => {
    const res = await reqHttp("POST", `/api/chat/${orgA}/messages`, {
      token: tokenFor(execA),
      csrf: generateCSRFToken(),
      body: { content: "Attempting cross-org reply", replyTo: msgOrgBId.toString() },
    });
    assert.equal(res.status, 400);
    assert.match(res.json.error, /does not belong to this organization/i);
  });

  // ── M-08 ───────────────────────────────────────────────────────────────────
  it("M-08: CORS origin validation enforces dot boundary and HTTPS", () => {
    assert.equal(isAllowedCorsOrigin("https://evilchainbudget.vercel.app", [], "production"), false);
    assert.equal(isAllowedCorsOrigin("http://chainbudget.vercel.app", [], "production"), false);
    assert.equal(isAllowedCorsOrigin("https://chainbudget.vercel.app", [], "production"), true);
    assert.equal(isAllowedCorsOrigin("https://preview-123.chainbudget.vercel.app", [], "production"), true);
    assert.equal(isAllowedCorsOrigin("https://chainbudget.cc", [], "production"), true);
    assert.equal(isAllowedCorsOrigin("https://www.chainbudget.cc", [], "production"), true);
    assert.equal(isAllowedCorsOrigin("https://evilchainbudget.cc", [], "production"), false);
    assert.equal(isAllowedCorsOrigin("http://chainbudget.cc", [], "production"), false);
    assert.equal(isAllowedCorsOrigin("https://attacker.com", [], "production"), false);
  });

  // ── Deep-audit Phase 1 edge cases ──────────────────────────────────────────
  it("Cross-org approval bypass via ?orgId=<attackerOrg> (without req.body.organizationId) returns 403", async () => {
    resetTxStore();
    const res = await reqHttp("POST", `/api/approvals/${pendingTxId}?orgId=${orgB}`, {
      token: tokenFor(execB),
      csrf: generateCSRFToken(),
      body: { action: "approved", signature: "0xdeadbeef" },
    });
    assert.equal(res.status, 403);
    assert.match(res.json.error, /does not belong to this organization/i);
  });

  it("Removed ex-member creator cannot sync DAO proposal via PUT /api/dao/proposals/:id/sync (403)", async () => {
    const res = await reqHttp("PUT", `/api/dao/proposals/${new mongoose.Types.ObjectId()}/sync`, {
      token: tokenFor(execA),
      csrf: generateCSRFToken(),
      body: { blockchainProposalId: 99 },
    });
    assert.equal(res.status, 403);
  });

  it("PUT /api/users/:orgId/members/:userId/role strips cross-org memberships and internal fields", async () => {
    const res = await reqHttp("PUT", `/api/users/${orgB}/members/${execBId}/role`, {
      token: tokenFor(execB),
      csrf: generateCSRFToken(),
      body: { roleLevel: 1, roleLabel: "President" },
    });
    assert.equal(res.status, 200);
    assert.equal(res.json.user.asgardeoId, undefined);
    assert.equal(res.json.user.inviteTokenHash, undefined);
    assert.equal(res.json.user.memberships.length, 1);
    assert.equal(res.json.user.memberships[0].organization.toString(), orgB.toString());
  });

  it("Level 3 member cannot view another member's requested transaction by ID (403)", async () => {
    const otherMemberReqId = new mongoose.Types.ObjectId();
    const memberAId = new mongoose.Types.ObjectId();
    const memberA = attachRoleHelper({
      _id: memberAId,
      email: "membera@orga.ph",
      displayName: "Member A",
      walletAddress: "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee",
      isActive: true,
      isSuperAdmin: false,
      memberships: [{ organization: orgA, roleLevel: 3, isActive: true }],
    });
    usersById.set(memberAId.toString(), memberA);
    txStore.set(otherMemberReqId.toString(), {
      _id: otherMemberReqId,
      organization: orgA,
      submittedBy: { _id: viewerAId },
      status: "requested",
    });

    const res = await reqHttp("GET", `/api/transactions/${otherMemberReqId}`, {
      token: tokenFor(memberA),
    });
    assert.equal(res.status, 403);
  });

  it("C-01: signed POST /api/auth/register with a wallet already in linkedWallets returns 409", async () => {
    const secondaryWallet = ethers.Wallet.createRandom();
    const prevLinked = viewerA.linkedWallets;
    const prevAsg = viewerA.asgardeoId;
    viewerA.linkedWallets = [secondaryWallet.address.toLowerCase()];
    viewerA.asgardeoId = undefined;
    try {
      const ts = Date.now();
      const signature = await secondaryWallet.signMessage(
        `ChainBudget Register: ${secondaryWallet.address.toLowerCase()}:${ts}`
      );
      const { status } = await reqHttp("POST", "/api/auth/register", {
        body: {
          walletAddress: secondaryWallet.address,
          displayName: "Collision",
          email: "collision@example.ph",
          registrationTimestamp: ts,
          signature,
        },
      });
      assert.equal(status, 409);
    } finally {
      viewerA.linkedWallets = prevLinked;
      viewerA.asgardeoId = prevAsg;
    }
  });
});
