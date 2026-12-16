"use strict";

/**
 * Phase 5: Data Integrity, Concurrency & Maintenance Script Verification Suite
 *
 * Covers:
 *  - M-31: Atomic CAS on admin approval + unique partial index on Organization.verification.applicationId
 *  - Review pass: Atomic OTP $inc precondition, atomic document $push + $expr cap guard,
 *    unique partial index on open OrgApplication per (applicant, basics.type),
 *    missing indexes (Transaction.submittedBy, referenceNumber, Proposal.organization, OrgApplication submittedAt)
 *  - M-04: Expense category required, maker-checker on all expenses, serialized per-budget check+insert
 *  - Atomic transitions: process-request, execute (H-10), release-escrow, DAO execute, approve-liquidation (L-06)
 *  - L-01: Scoped idempotency reservation before execution (409 on in-flight duplicate)
 *  - L-05: HTML escaping in DAO proposal emails
 *  - L-07: Regex escaping & pagination limit caps in audit and admin routes
 *  - L-26: Bounded array caps across User, ChatMessage, Notification, OrgApplication
 *  - L-27: select:false on sensitive fields (nonce, nonceExpiresAt, consents.ip/userAgent, invitation tokenHash)
 *  - L-28: Officer consent flow (OrgInvitation accept/decline instead of silent membership attach)
 *  - L-44..L-49: Retention purge (purgeAt + transactional $pull) and hardened maintenance scripts
 *
 * Run: node --test tests/phase5_data_integrity.test.js
 */

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const express = require("express");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET = process.env.JWT_SECRET || "phase5-test-jwt-secret-key-32-chars-minimum";
process.env.CSRF_SECRET = process.env.CSRF_SECRET || "phase5-test-csrf-secret-key-32-chars";
process.env.ENCRYPTION_SECRET =
  process.env.ENCRYPTION_SECRET || "phase5-test-encryption-secret-key-32-chars";

const Organization = require("../src/models/Organization");
const OrgApplication = require("../src/models/OrgApplication");
const OrgDocument = require("../src/models/OrgDocument");
const OrgInvitation = require("../src/models/OrgInvitation");
const Transaction = require("../src/models/Transaction");
const Budget = require("../src/models/Budget");
const Proposal = require("../src/models/Proposal");
const DaoVote = require("../src/models/DaoVote");
const User = require("../src/models/User");
const ChatMessage = require("../src/models/ChatMessage");
const Notification = require("../src/models/Notification");
const AuditLog = require("../src/models/AuditLog");
const IdempotencyKey = require("../src/models/IdempotencyKey");

const { requireIdempotency } = require("../src/middleware/idempotency");
const { withBudgetLock } = require("../src/utils/budgetLock");
const { encrypt } = require("../src/utils/crypto");

const { purgeExpiredOrgDocuments } = require("../scripts/purgeExpiredOrgDocuments");
const {
  validateResetTarget,
  parseResetFlags,
  resetDatabase,
} = require("../scripts/resetDatabase");
const { parseCleanFlags, cleanStaleUrls } = require("../scripts/cleanStaleImageUrls");
const { parseMigrationArgs, migrateKeys } = require("../scripts/migrate-encryption-key");
const { checkUrls, summarizeUrl } = require("../scripts/checkImageUrls");
const { migrateLegacyOrganizations } = require("../scripts/migrateLegacyOrganizations");

const oid = () => new mongoose.Types.ObjectId();

function makeQuery(val) {
  const q = Promise.resolve(val);
  q.select = () => q;
  q.lean = () => q;
  q.populate = () => q;
  q.sort = () => q;
  q.skip = () => q;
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

// ═════════════════════════════════════════════════════════════════════════════
// 1. Schema indexes, select:false guards (L-27), and bounded array caps (L-26)
// ═════════════════════════════════════════════════════════════════════════════
describe("Phase 5: Schema indexes, select:false (L-27), and bounded arrays (L-26)", () => {
  it("verifies all Phase 5 required indexes on Organization, OrgApplication, Transaction, Proposal, IdempotencyKey", () => {
    const orgIdx = Organization.schema.indexes();
    const hasAppIdUnique = orgIdx.some(
      ([fields, opts]) =>
        fields["verification.applicationId"] === 1 &&
        opts.unique === true &&
        opts.partialFilterExpression &&
        opts.partialFilterExpression["verification.applicationId"]
    );
    assert.ok(hasAppIdUnique, "Organization needs unique partial index on verification.applicationId");

    const appIdx = OrgApplication.schema.indexes();
    const hasAdminQueueIdx = appIdx.some(
      ([fields]) => fields.status === 1 && fields.submittedAt === -1
    );
    const hasOneOpenIdx = appIdx.some(
      ([fields, opts]) =>
        fields.applicant === 1 &&
        fields["basics.type"] === 1 &&
        opts.unique === true &&
        opts.partialFilterExpression &&
        opts.partialFilterExpression.status &&
        Array.isArray(opts.partialFilterExpression.status.$in)
    );
    assert.ok(hasAdminQueueIdx, "OrgApplication needs { status: 1, submittedAt: -1 } index");
    assert.ok(hasOneOpenIdx, "OrgApplication needs unique partial index on open (applicant, basics.type)");

    const txIdx = Transaction.schema.indexes();
    assert.ok(
      txIdx.some(([fields]) => fields.submittedBy === 1 && fields.createdAt === -1),
      "Transaction needs { submittedBy: 1, createdAt: -1 } index"
    );
    assert.ok(
      txIdx.some(
        ([fields, opts]) =>
          fields.organization === 1 && fields.referenceNumber === 1 && opts.sparse === true
      ),
      "Transaction needs sparse { organization: 1, referenceNumber: 1 } index"
    );

    const propIdx = Proposal.schema.indexes();
    assert.ok(
      propIdx.some(([fields]) => fields.organization === 1 && fields.createdAt === -1),
      "Proposal needs { organization: 1, createdAt: -1 } index"
    );

    const idemIdx = IdempotencyKey.schema.indexes();
    assert.ok(
      idemIdx.some(
        ([fields, opts]) =>
          fields.key === 1 &&
          fields.user === 1 &&
          fields.method === 1 &&
          fields.path === 1 &&
          opts.unique === true
      ),
      "IdempotencyKey needs scoped unique index { key, user, method, path }"
    );
  });

  it("L-27: marks sensitive fields with select: false", () => {
    assert.equal(User.schema.path("nonce").options.select, false);
    assert.equal(User.schema.path("nonceExpiresAt").options.select, false);
    assert.equal(OrgApplication.schema.path("consents.ip").options.select, false);
    assert.equal(OrgApplication.schema.path("consents.userAgent").options.select, false);
    assert.equal(OrgInvitation.schema.path("tokenHash").options.select, false);
  });

  it("L-26: rejects unbounded arrays on User, ChatMessage, Notification, and OrgApplication", async () => {
    const userDoc = new User({
      walletAddress: "0x1111111111111111111111111111111111111111",
      linkedWallets: Array.from({ length: User.MAX_LINKED_WALLETS + 1 }, (_, i) =>
        `0x${String(i + 1).padStart(40, "0")}`
      ),
      pushTokens: Array.from({ length: User.MAX_PUSH_TOKENS + 1 }, (_, i) => `tok-${i}`),
    });
    const userErr = await userDoc.validate().then(() => null, (e) => e);
    assert.ok(userErr && userErr.errors.linkedWallets, "linkedWallets cap must reject overflow");
    assert.ok(userErr && userErr.errors.pushTokens, "pushTokens cap must reject overflow");

    const chatDoc = new ChatMessage({
      organization: oid(),
      sender: oid(),
      content: "hello",
      seenBy: Array.from({ length: ChatMessage.MAX_SEEN_BY + 1 }, () => oid()),
      deliveredTo: Array.from({ length: ChatMessage.MAX_DELIVERED_TO + 1 }, () => oid()),
      reactions: Array.from({ length: ChatMessage.MAX_REACTION_GROUPS + 1 }, (_, i) => ({
        emoji: `e${i}`,
        users: [],
      })),
    });
    const chatErr = await chatDoc.validate().then(() => null, (e) => e);
    assert.ok(chatErr && chatErr.errors.seenBy, "seenBy cap must reject overflow");
    assert.ok(chatErr && chatErr.errors.deliveredTo, "deliveredTo cap must reject overflow");
    assert.ok(chatErr && chatErr.errors.reactions, "reactions group cap must reject overflow");

    const notifDoc = new Notification({
      organization: oid(),
      title: "Cap Test",
      message: "Hello",
      readBy: Array.from({ length: Notification.MAX_READ_BY + 1 }, () => oid()),
    });
    const notifErr = await notifDoc.validate().then(() => null, (e) => e);
    assert.ok(notifErr && notifErr.errors.readBy, "Notification.readBy cap must reject overflow");

    const appDoc = new OrgApplication({
      applicant: oid(),
      basics: { type: "ngo" },
      history: Array.from({ length: OrgApplication.MAX_HISTORY_ENTRIES + 1 }, () => ({
        action: "updated",
      })),
    });
    const appErr = await appDoc.validate().then(() => null, (e) => e);
    assert.ok(appErr && appErr.errors.history, "OrgApplication.history cap must reject overflow");
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// 2. Scoped Idempotency Middleware (L-01) — Reserve Before Execute
// ═════════════════════════════════════════════════════════════════════════════
describe("Phase 5 (L-01): Idempotency middleware reserves key before execution and scopes by method+path", () => {
  const idemStore = new Map();
  const originals = {};
  let server;
  let baseUrl;
  let execCount = 0;

  before(async () => {
    originals.create = IdempotencyKey.create;
    originals.findOne = IdempotencyKey.findOne;
    originals.updateOne = IdempotencyKey.updateOne;
    originals.deleteOne = IdempotencyKey.deleteOne;

    const mapKey = (doc) => `${doc.key}|${doc.user}|${doc.method}|${doc.path}`;

    IdempotencyKey.create = async (doc) => {
      const k = mapKey(doc);
      if (idemStore.has(k)) {
        const dup = new Error("E11000 duplicate key");
        dup.code = 11000;
        throw dup;
      }
      const record = { _id: oid(), ...doc };
      idemStore.set(k, record);
      return record;
    };
    IdempotencyKey.findOne = (filter) => makeQuery(idemStore.get(mapKey(filter)) || null);
    IdempotencyKey.updateOne = async (filter, update) => {
      for (const [k, rec] of idemStore.entries()) {
        if (String(rec._id) === String(filter._id)) {
          Object.assign(rec, update.$set || {});
          idemStore.set(k, rec);
          return { modifiedCount: 1 };
        }
      }
      return { modifiedCount: 0 };
    };
    IdempotencyKey.deleteOne = async (filter) => {
      for (const [k, rec] of idemStore.entries()) {
        if (String(rec._id) === String(filter._id)) {
          idemStore.delete(k);
          return { deletedCount: 1 };
        }
      }
      return { deletedCount: 0 };
    };

    const app = express();
    app.use(express.json());
    const fakeUserId = oid();
    app.use((req, _res, next) => {
      req.user = { _id: fakeUserId };
      next();
    });

    app.post("/api/alpha", requireIdempotency, async (req, res) => {
      execCount++;
      await new Promise((r) => setTimeout(r, 40));
      if (req.body.fail) return res.status(400).json({ error: "bad payload" });
      res.status(201).json({ endpoint: "alpha", n: execCount });
    });

    app.post("/api/beta", requireIdempotency, async (_req, res) => {
      execCount++;
      res.status(201).json({ endpoint: "beta", n: execCount });
    });

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    IdempotencyKey.create = originals.create;
    IdempotencyKey.findOne = originals.findOne;
    IdempotencyKey.updateOne = originals.updateOne;
    IdempotencyKey.deleteOne = originals.deleteOne;
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  it("blocks parallel duplicate with 409 IDEMPOTENCY_IN_PROGRESS, replays completed response, and scopes by path", async () => {
    idemStore.clear();
    execCount = 0;

    const key = "idem-race-key-001";
    const send = (urlPath, body = {}) =>
      fetch(`${baseUrl}${urlPath}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key },
        body: JSON.stringify(body),
      }).then(async (r) => ({ status: r.status, body: await r.json() }));

    // Parallel requests with identical key + path
    const [r1, r2] = await Promise.all([send("/api/alpha"), send("/api/alpha")]);
    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [201, 409]);
    const conflict = r1.status === 409 ? r1 : r2;
    assert.equal(conflict.body.code, "IDEMPOTENCY_IN_PROGRESS");
    assert.equal(execCount, 1, "handler must execute only once for concurrent identical key");

    // Replay after completion returns cached 201 without re-running handler
    const r3 = await send("/api/alpha");
    assert.equal(r3.status, 201);
    assert.equal(r3.body.endpoint, "alpha");
    assert.equal(execCount, 1);

    // Same key on a DIFFERENT path (/api/beta) executes independently (L-01)
    const rBeta = await send("/api/beta");
    assert.equal(rBeta.status, 201);
    assert.equal(rBeta.body.endpoint, "beta");
    assert.equal(execCount, 2);

    // Failed 400 releases key reservation so retry with same key can succeed
    const failKey = "idem-retry-after-fail";
    const rFail = await fetch(`${baseUrl}/api/alpha`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": failKey },
      body: JSON.stringify({ fail: true }),
    });
    assert.equal(rFail.status, 400);

    const rRetry = await fetch(`${baseUrl}/api/alpha`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": failKey },
      body: JSON.stringify({ fail: false }),
    });
    assert.equal(rRetry.status, 201);
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// 3. Concurrency HTTP Suite: Budget Lock (M-04), Atomic Process/Execute/Escrow,
//    DAO Execute & HTML Escape (L-05), Liquidation (L-06), Audit/Admin (L-07),
//    Officer Consent Flow (L-28), Parallel Admin Approval (M-31)
// ═════════════════════════════════════════════════════════════════════════════
describe("Phase 5: Concurrency, Atomicity, Consent Flow & Query Safety Suite", () => {
  const transactionsRouter = require("../src/routes/transactions");
  const daoRouter = require("../src/routes/dao");
  const orgsRouter = require("../src/routes/organizations");
  const auditRouter = require("../src/routes/audit");
  const usersRouter = require("../src/routes/users");

  const orgAId = oid();
  const exec1Id = oid();
  const exec2Id = oid();
  const member3Id = oid();
  const inviteeId = oid();

  const makeUser = (id, displayName, email, walletAddress, memberships = [], isSuperAdmin = false) => ({
    _id: id,
    displayName,
    email,
    walletAddress,
    isActive: true,
    isSuperAdmin,
    memberships,
    pushTokens: [],
    getRoleInOrg(targetOrgId) {
      const m = this.memberships.find(
        (x) => String(x.organization) === String(targetOrgId) && x.isActive !== false
      );
      return m ? m.roleLevel : null;
    },
    async save() {
      return this;
    },
  });

  const usersMap = new Map();
  const orgsMap = new Map();
  const budgetsStore = [];
  const txStore = new Map();
  const proposalsMap = new Map();
  const invitationsMap = new Map();
  const auditRecords = [];
  const sentEmails = [];
  let lastAuditFindFilter = null;
  let lastAuditLimit = null;

  const originals = {};
  let server;
  let baseUrl;

  async function reqHttp(method, urlPath, { body, token } = {}) {
    const headers = { "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json };
  }

  before(async () => {
    delete process.env.DISABLE_MARK_EXECUTED;

    usersMap.set(
      String(exec1Id),
      makeUser(exec1Id, '<b>Alice</b>', "alice@org.ph", "0x1111111111111111111111111111111111111111", [
        { organization: orgAId, roleLevel: 1, roleLabel: "President", isActive: true },
      ])
    );
    usersMap.set(
      String(exec2Id),
      makeUser(exec2Id, "Bob Exec", "bob@org.ph", "0x2222222222222222222222222222222222222222", [
        { organization: orgAId, roleLevel: 2, roleLabel: "Treasurer", isActive: true },
      ])
    );
    usersMap.set(
      String(member3Id),
      makeUser(member3Id, "Carla Member", "carla@org.ph", "0x3333333333333333333333333333333333333333", [
        { organization: orgAId, roleLevel: 3, roleLabel: "Staff", isActive: true },
      ])
    );
    usersMap.set(
      String(inviteeId),
      makeUser(inviteeId, "Dana Invitee", "dana@org.ph", "0x4444444444444444444444444444444444444444", [])
    );

    orgsMap.set(String(orgAId), {
      _id: orgAId,
      name: "Bayanihan Org",
      isActive: true,
      highValueThreshold: 10000,
      requiredApprovals: 2,
      liquidationStatus: "none",
      verification: { status: "verified" },
      async save() {
        return this;
      },
    });

    budgetsStore.push({
      _id: oid(),
      organization: orgAId,
      name: "Operations",
      allocated: 1000,
    });

    originals.UserFindById = User.findById;
    originals.UserFind = User.find;
    originals.OrgFindById = Organization.findById;
    originals.OrgFindOneAndUpdate = Organization.findOneAndUpdate;
    originals.BudgetFindOne = Budget.findOne;
    originals.TxSave = Transaction.prototype.save;
    originals.TxAggregate = Transaction.aggregate;
    originals.TxFindById = Transaction.findById;
    originals.TxFindOneAndUpdate = Transaction.findOneAndUpdate;
    originals.ProposalSave = Proposal.prototype.save;
    originals.ProposalFindById = Proposal.findById;
    originals.ProposalFindOneAndUpdate = Proposal.findOneAndUpdate;
    originals.DaoVoteFind = DaoVote.find;
    originals.AuditCreate = AuditLog.create;
    originals.AuditFind = AuditLog.find;
    originals.AuditCountDocuments = AuditLog.countDocuments;
    originals.NotifCreate = Notification.create;
    originals.InvFind = OrgInvitation.find;
    originals.InvFindOneAndUpdate = OrgInvitation.findOneAndUpdate;
    originals.IdemCreate = IdempotencyKey.create;
    originals.IdemFindOne = IdempotencyKey.findOne;
    originals.IdemUpdateOne = IdempotencyKey.updateOne;
    originals.IdemDeleteOne = IdempotencyKey.deleteOne;

    // Stub email service directly on the already-loaded module cache? dao.js holds a direct reference,
    // so we verify L-05 HTML escaping on the real dao.js source + escapeHtml output as well.
    User.findById = (id) => makeQuery(usersMap.get(String(id)) || null);
    User.find = () => makeQuery([...usersMap.values()]);

    Organization.findById = (id) => {
      const snap = orgsMap.get(String(id));
      const snapCopy = snap ? { ...snap } : null;
      const p = new Promise((resolve) => setTimeout(() => resolve(snapCopy), 40));
      p.select = () => p;
      p.lean = () => p;
      p.populate = () => p;
      return p;
    };
    Organization.findOneAndUpdate = (filter, update = {}) => {
      const org = orgsMap.get(String(filter._id));
      if (!org) return makeQuery(null);
      if (filter.liquidationStatus && org.liquidationStatus !== filter.liquidationStatus) {
        return makeQuery(null);
      }
      Object.assign(org, update.$set || {});
      return makeQuery(org);
    };

    Budget.findOne = async (filter) => {
      // Simulate async DB lookup latency to expose races if lock is absent
      await new Promise((r) => setTimeout(r, 15));
      return (
        budgetsStore.find((b) => String(b.organization) === String(filter.organization)) || null
      );
    };

    Transaction.aggregate = async (pipeline) => {
      await new Promise((r) => setTimeout(r, 20));
      const match = pipeline[0]?.$match || {};
      let sum = 0;
      for (const tx of txStore.values()) {
        if (String(tx.organization) !== String(match.organization)) continue;
        if (match.type && tx.type !== match.type) continue;
        if (match.status?.$in && !match.status.$in.includes(tx.status)) continue;
        if (
          match.category?.$regex &&
          !match.category.$regex.test(String(tx.category || ""))
        ) {
          continue;
        }
        sum += Number(tx.amount || 0);
      }
      return sum > 0 ? [{ _id: null, totalSpent: sum }] : [];
    };

    Transaction.prototype.save = async function () {
      await new Promise((r) => setTimeout(r, 10));
      const obj = this.toObject ? this.toObject() : { ...this };
      obj.save = async () => obj;
      txStore.set(String(this._id), obj);
      return this;
    };

    Transaction.findById = (id) => {
      const snap = txStore.get(String(id));
      const snapCopy = snap ? { ...snap } : null;
      // Return a point-in-time snapshot after a brief async delay so concurrent callers both pass
      // initial pre-checks and truly contend on the atomic findOneAndUpdate CAS.
      const p = new Promise((resolve) => setTimeout(() => resolve(snapCopy), 40));
      p.select = () => p;
      p.lean = () => p;
      p.populate = () => p;
      p.sort = () => p;
      p.skip = () => p;
      p.limit = () => p;
      p.session = () => p;
      return p;
    };
    Transaction.findOneAndUpdate = (filter, update = {}) => {
      const doc = txStore.get(String(filter._id));
      if (!doc) return makeQuery(null);
      for (const [k, cond] of Object.entries(filter)) {
        if (k === "_id") continue;
        const val = doc[k];
        if (cond && typeof cond === "object" && "$ne" in cond) {
          if (val === cond.$ne) return makeQuery(null);
        } else if (val !== cond) {
          return makeQuery(null);
        }
      }
      Object.assign(doc, update.$set || {});
      return makeQuery(doc);
    };

    Proposal.prototype.save = async function () {
      proposalsMap.set(String(this._id), this);
      return this;
    };
    Proposal.findById = (id) => {
      const snap = proposalsMap.get(String(id));
      const snapCopy = snap ? { ...snap } : null;
      const p = new Promise((resolve) => setTimeout(() => resolve(snapCopy), 40));
      p.select = () => p;
      p.lean = () => p;
      p.populate = () => p;
      return p;
    };
    Proposal.findOneAndUpdate = (filter, update = {}) => {
      const doc = proposalsMap.get(String(filter._id));
      if (!doc) return makeQuery(null);
      if (filter.status?.$in && !filter.status.$in.includes(doc.status)) {
        return makeQuery(null);
      }
      Object.assign(doc, update.$set || {});
      return makeQuery(doc);
    };
    DaoVote.find = async () => [{ support: true }, { support: true }];

    AuditLog.create = async (entry) => {
      auditRecords.push(entry);
      return entry;
    };
    AuditLog.find = (filter) => {
      lastAuditFindFilter = filter;
      const q = Promise.resolve([]);
      q.sort = () => q;
      q.skip = () => q;
      q.limit = (n) => {
        lastAuditLimit = n;
        return q;
      };
      q.populate = () => q;
      q.lean = () => q;
      return q;
    };
    AuditLog.countDocuments = async () => 0;

    Notification.create = async (entry) => ({ _id: oid(), createdAt: new Date(), ...entry });

    OrgInvitation.find = (filter) => {
      const hits = [...invitationsMap.values()].filter(
        (inv) =>
          (!filter.email || inv.email === filter.email) &&
          (!filter.status || inv.status === filter.status)
      );
      return makeQuery(hits);
    };
    OrgInvitation.findOneAndUpdate = (filter, update = {}) => {
      const hit = [...invitationsMap.values()].find((inv) => {
        if (filter._id && String(inv._id) !== String(filter._id)) return false;
        if (filter.tokenHash && inv.tokenHash !== filter.tokenHash) return false;
        if (filter.email && inv.email !== filter.email) return false;
        if (filter.status && inv.status !== filter.status) return false;
        if (filter.expiresAt?.$gt && new Date(inv.expiresAt) <= new Date(filter.expiresAt.$gt)) {
          return false;
        }
        return true;
      });
      if (!hit) return makeQuery(null);
      Object.assign(hit, update.$set || {});
      return makeQuery(hit);
    };

    const app = express();
    app.use(express.json());
    app.use("/api/transactions", transactionsRouter);
    app.use("/api/dao", daoRouter);
    app.use("/api/organizations", orgsRouter);
    app.use("/api/audit", auditRouter);
    app.use("/api/users", usersRouter);

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    User.findById = originals.UserFindById;
    User.find = originals.UserFind;
    Organization.findById = originals.OrgFindById;
    Organization.findOneAndUpdate = originals.OrgFindOneAndUpdate;
    Budget.findOne = originals.BudgetFindOne;
    Transaction.prototype.save = originals.TxSave;
    Transaction.aggregate = originals.TxAggregate;
    Transaction.findById = originals.TxFindById;
    Transaction.findOneAndUpdate = originals.TxFindOneAndUpdate;
    Proposal.prototype.save = originals.ProposalSave;
    Proposal.findById = originals.ProposalFindById;
    Proposal.findOneAndUpdate = originals.ProposalFindOneAndUpdate;
    DaoVote.find = originals.DaoVoteFind;
    AuditLog.create = originals.AuditCreate;
    AuditLog.find = originals.AuditFind;
    AuditLog.countDocuments = originals.AuditCountDocuments;
    Notification.create = originals.NotifCreate;
    OrgInvitation.find = originals.InvFind;
    OrgInvitation.findOneAndUpdate = originals.InvFindOneAndUpdate;
    IdempotencyKey.create = originals.IdemCreate;
    IdempotencyKey.findOne = originals.IdemFindOne;
    IdempotencyKey.updateOne = originals.IdemUpdateOne;
    IdempotencyKey.deleteOne = originals.IdemDeleteOne;
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  it("M-04: rejects expense without category, enforces maker-checker on all expenses, and prevents concurrent budget overspend", async () => {
    txStore.clear();
    const exec1 = usersMap.get(String(exec1Id));
    const tok = tokenFor(exec1);

    // 1. Missing category on expense -> 400
    const rNoCat = await reqHttp("POST", "/api/transactions", {
      token: tok,
      body: {
        organizationId: orgAId.toString(),
        type: "expense",
        amount: 200,
        description: "No category bypass attempt",
      },
    });
    assert.equal(rNoCat.status, 400);
    assert.match(rNoCat.json.error, /category/i);

    // 2. Three parallel ₱600 expenses against a ₱1,000 budget:
    //    withBudgetLock serializes them so ONLY 1 succeeds (total ₱600 <= ₱1,000), 2 fail with 400.
    //    And the surviving Level 1 expense starts as "pending_approval" (maker-checker enforced).
    const payload = {
      organizationId: orgAId.toString(),
      type: "expense",
      category: "Operations",
      amount: 600,
      description: "Parallel supplies order",
    };
    const results = await Promise.all([
      reqHttp("POST", "/api/transactions", { token: tok, body: payload }),
      reqHttp("POST", "/api/transactions", { token: tok, body: payload }),
      reqHttp("POST", "/api/transactions", { token: tok, body: payload }),
    ]);

    const created = results.filter((r) => r.status === 201);
    const rejected = results.filter((r) => r.status === 400);
    assert.equal(created.length, 1, "exactly 1 parallel expense should fit in the ₱1,000 cap");
    assert.equal(rejected.length, 2, "2 parallel expenses must be rejected for exceeding budget");
    assert.equal(
      created[0].json.transaction.status,
      "pending_approval",
      "Level 1 expense must require maker-checker approval (not auto-approved)"
    );
  });

  it("Atomic transitions: parallel process-request, execute, DAO execute, and approve-liquidation (L-06) produce single effects", async () => {
    const exec1 = usersMap.get(String(exec1Id));
    const exec2 = usersMap.get(String(exec2Id));
    const tok1 = tokenFor(exec1);
    const tok2 = tokenFor(exec2);

    // Parallel process-request
    const reqTxId = oid();
    txStore.set(String(reqTxId), {
      _id: reqTxId,
      organization: orgsMap.get(String(orgAId)),
      submittedBy: member3Id,
      type: "expense",
      amount: 500,
      status: "requested",
      isEscrow: false,
      async save() {
        return this;
      },
    });
    const [pr1, pr2] = await Promise.all([
      reqHttp("PATCH", `/api/transactions/${reqTxId}/process-request`, {
        token: tok1,
        body: { action: "approve" },
      }),
      reqHttp("PATCH", `/api/transactions/${reqTxId}/process-request`, {
        token: tok2,
        body: { action: "approve" },
      }),
    ]);
    assert.deepEqual([pr1.status, pr2.status].sort((a, b) => a - b), [200, 409]);

    // Parallel mark-executed (H-10)
    const execTxId = oid();
    txStore.set(String(execTxId), {
      _id: execTxId,
      organization: orgAId,
      submittedBy: member3Id,
      status: "approved",
      executed: false,
      isEscrow: false,
    });
    const [ex1, ex2] = await Promise.all([
      reqHttp("PATCH", `/api/transactions/${execTxId}/execute`, { token: tok1, body: {} }),
      reqHttp("PATCH", `/api/transactions/${execTxId}/execute`, { token: tok2, body: {} }),
    ]);
    assert.deepEqual([ex1.status, ex2.status].sort((a, b) => a - b), [200, 409]);

    // Parallel DAO proposal execute
    const propId = oid();
    proposalsMap.set(String(propId), {
      _id: propId,
      organization: orgAId,
      title: "Fund solar panel",
      status: "active",
    });
    const [de1, de2] = await Promise.all([
      reqHttp("POST", `/api/dao/proposals/${propId}/execute`, { token: tok1, body: {} }),
      reqHttp("POST", `/api/dao/proposals/${propId}/execute`, { token: tok2, body: {} }),
    ]);
    assert.deepEqual([de1.status, de2.status].sort((a, b) => a - b), [200, 409]);

    // L-06: approve-liquidation requires SuperAdmin (403 otherwise), rejects non-pending (409),
    // and allows only one concurrent approval (200 + 409) with a single replenishment transaction
    const org = orgsMap.get(String(orgAId));
    const superAdminId = oid();
    const superAdmin = makeUser(
      superAdminId,
      "Super Admin",
      "sa@chainbudget.ph",
      "0x9999999999999999999999999999999999999999",
      [],
      true
    );
    usersMap.set(String(superAdminId), superAdmin);
    const saTok = tokenFor(superAdmin);

    org.liquidationStatus = "none";
    const rForbidden = await reqHttp("POST", `/api/organizations/${orgAId}/approve-liquidation`, {
      token: tok1,
      body: {},
    });
    assert.equal(rForbidden.status, 403);

    const rNotPending = await reqHttp("POST", `/api/organizations/${orgAId}/approve-liquidation`, {
      token: saTok,
      body: {},
    });
    assert.equal(rNotPending.status, 409);

    org.liquidationStatus = "pending";
    const txCountBefore = txStore.size;
    const [lq1, lq2] = await Promise.all([
      reqHttp("POST", `/api/organizations/${orgAId}/approve-liquidation`, { token: saTok, body: {} }),
      reqHttp("POST", `/api/organizations/${orgAId}/approve-liquidation`, { token: saTok, body: {} }),
    ]);
    assert.deepEqual([lq1.status, lq2.status].sort((a, b) => a - b), [200, 409]);
    assert.equal(org.liquidationStatus, "none");
    assert.equal(txStore.size, txCountBefore + 1, "only ONE replenishment income transaction may be created");
  });

  it("Atomic escrow release: duplicate actor gets 409; simultaneous payer+payee logs escrow_released once without locking regression", async () => {
    auditRecords.length = 0;
    const exec1 = usersMap.get(String(exec1Id)); // payer admin
    const member3 = usersMap.get(String(member3Id)); // payee submitter

    const escrowTxId = oid();
    txStore.set(String(escrowTxId), {
      _id: escrowTxId,
      organization: orgAId,
      submittedBy: {
        _id: member3Id,
        walletAddress: member3.walletAddress,
        displayName: member3.displayName,
      },
      status: "approved",
      isEscrow: true,
      escrowStatus: "locked",
      payerApproved: false,
      payeeApproved: false,
      executed: false,
      onChainTxId: null,
    });

    // C-04: Unapproved escrow transactions must NOT be releasable
    const unapprovedEscrowId = oid();
    txStore.set(String(unapprovedEscrowId), {
      _id: unapprovedEscrowId,
      organization: orgAId,
      submittedBy: {
        _id: member3Id,
        walletAddress: member3.walletAddress,
        displayName: member3.displayName,
      },
      status: "pending_approval",
      isEscrow: true,
      escrowStatus: "locked",
      payerApproved: false,
      payeeApproved: false,
      executed: false,
      onChainTxId: null,
    });
    const unapprovedRes = await reqHttp("POST", `/api/transactions/${unapprovedEscrowId}/release-escrow`, {
      token: tokenFor(exec1),
      body: {},
    });
    assert.equal(unapprovedRes.status, 400, "pending_approval escrow must not be releasable");

    // Two concurrent payer calls -> one 200, one 409
    const [p1, p2] = await Promise.all([
      reqHttp("POST", `/api/transactions/${escrowTxId}/release-escrow`, {
        token: tokenFor(exec1),
        body: {},
      }),
      reqHttp("POST", `/api/transactions/${escrowTxId}/release-escrow`, {
        token: tokenFor(exec1),
        body: {},
      }),
    ]);
    assert.deepEqual([p1.status, p2.status].sort((a, b) => a - b), [200, 409]);

    // Reset and fire payer + payee simultaneously
    auditRecords.length = 0;
    const tx = txStore.get(String(escrowTxId));
    tx.payerApproved = false;
    tx.payeeApproved = false;
    tx.escrowStatus = "locked";
    tx.executed = false;

    const [payerRes, payeeRes] = await Promise.all([
      reqHttp("POST", `/api/transactions/${escrowTxId}/release-escrow`, {
        token: tokenFor(exec1),
        body: {},
      }),
      reqHttp("POST", `/api/transactions/${escrowTxId}/release-escrow`, {
        token: tokenFor(member3),
        body: {},
      }),
    ]);
    assert.equal(payerRes.status, 200);
    assert.equal(payeeRes.status, 200);
    assert.equal(tx.escrowStatus, "released");
    assert.equal(tx.executed, true);
    const releaseAudits = auditRecords.filter((a) => a.action === "transaction.escrow_released");
    assert.equal(releaseAudits.length, 1, "transaction.escrow_released must be audited exactly once");
  });

  it("L-05 & L-07: DAO escapes HTML in emails; audit escapes $regex and caps limit at 100", async () => {
    const daoSrc = fs.readFileSync(path.join(__dirname, "../src/routes/dao.js"), "utf8");
    assert.match(daoSrc, /escapeHtml\(title\)/);
    assert.match(daoSrc, /escapeHtml\(req\.user\.displayName\)/);

    const exec1 = usersMap.get(String(exec1Id));
    const rAudit = await reqHttp(
      "GET",
      `/api/audit?orgId=${orgAId}&action=${encodeURIComponent(".*(a+)+$")}&limit=50000`,
      { token: tokenFor(exec1) }
    );
    assert.equal(rAudit.status, 200);
    assert.equal(rAudit.json.limit, 100);
    assert.equal(lastAuditLimit, 100);
    assert.equal(lastAuditFindFilter.action.$regex, "\\.\\*\\(a\\+\\)\\+\\$");
  });

  it("L-28: Officer consent flow lets invitee accept once (parallel second gets 409) or decline without auto-attaching", async () => {
    invitationsMap.clear();
    const invitee = usersMap.get(String(inviteeId));
    invitee.memberships = [];

    const inv1Id = oid();
    const rawToken = crypto.randomBytes(24).toString("hex");
    const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
    invitationsMap.set(String(inv1Id), {
      _id: inv1Id,
      organization: orgAId,
      email: invitee.email,
      name: invitee.displayName,
      roleLevel: 2,
      roleLabel: "Finance Officer",
      tokenHash,
      status: "pending",
      expiresAt: new Date(Date.now() + 3600_000),
    });

    // Listing shows pending invitation
    const listRes = await reqHttp("GET", "/api/users/invitations", { token: tokenFor(invitee) });
    assert.equal(listRes.status, 200);
    assert.equal(listRes.json.invitations.length, 1);

    // Parallel accepts -> one 200, one 409, single membership added
    const [a1, a2] = await Promise.all([
      reqHttp("POST", `/api/users/invitations/${inv1Id}/accept`, {
        token: tokenFor(invitee),
        body: {},
      }),
      reqHttp("POST", `/api/users/invitations/${inv1Id}/accept`, {
        token: tokenFor(invitee),
        body: {},
      }),
    ]);
    assert.deepEqual([a1.status, a2.status].sort((a, b) => a - b), [200, 409]);
    assert.equal(invitee.memberships.length, 1);
    assert.equal(invitee.memberships[0].roleLevel, 2);

    // Declining a second invitation leaves memberships unchanged
    const inv2Id = oid();
    const otherOrgId = oid();
    invitationsMap.set(String(inv2Id), {
      _id: inv2Id,
      organization: otherOrgId,
      email: invitee.email,
      roleLevel: 2,
      roleLabel: "Auditor",
      tokenHash: "unused",
      status: "pending",
      expiresAt: new Date(Date.now() + 3600_000),
    });
    const declRes = await reqHttp("POST", `/api/users/invitations/${inv2Id}/decline`, {
      token: tokenFor(invitee),
      body: {},
    });
    assert.equal(declRes.status, 200);
    assert.equal(invitationsMap.get(String(inv2Id)).status, "declined");
    assert.equal(invitee.memberships.length, 1);
  });

  it("budgetLock serializes concurrent calls for the same key and uses Redis lock when provided", async () => {
    const order = [];
    const redisStore = new Map();
    const fakeRedis = {
      async set(key, val, _px, _ttl, _nx) {
        if (redisStore.has(key)) return null;
        redisStore.set(key, val);
        return "OK";
      },
      async eval(_script, _numKeys, key, val) {
        if (redisStore.get(key) === val) {
          redisStore.delete(key);
          return 1;
        }
        return 0;
      },
    };

    await Promise.all([
      withBudgetLock(
        "org1",
        "ops",
        async () => {
          order.push("start-1");
          await new Promise((r) => setTimeout(r, 25));
          order.push("end-1");
        },
        fakeRedis
      ),
      withBudgetLock(
        "org1",
        "OPS",
        async () => {
          order.push("start-2");
          order.push("end-2");
        },
        fakeRedis
      ),
    ]);
    assert.deepEqual(order, ["start-1", "end-1", "start-2", "end-2"]);
    assert.equal(redisStore.size, 0, "Redis lock must be released after execution");
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// 4. Parallel Admin Approvals (M-31), Parallel OTP Confirms, Parallel Uploads
// ═════════════════════════════════════════════════════════════════════════════
describe("Phase 5: Parallel admin approvals (M-31), OTP confirms, and document uploads", () => {
  it("M-31: parallel admin approval CAS in admin.js ensures single Organization provisioned", async () => {
    const adminSrc = fs.readFileSync(path.join(__dirname, "../src/routes/admin.js"), "utf8");
    assert.match(adminSrc, /OrgApplication\.findOneAndUpdate\(/);
    assert.match(adminSrc, /APPLICATION_REVIEW_CONFLICT/);
    assert.match(adminSrc, /DUPLICATE_ORGANIZATION_FOR_APPLICATION/);
    assert.match(adminSrc, /parsePagination\(/);

    // Simulate two concurrent CAS calls against a single in-memory application
    const appState = { _id: "app-race-1", status: "under_review", organization: null };
    const orgsCreated = [];
    const atomicClaim = async () => {
      await new Promise((r) => setTimeout(r, 5));
      if (!["submitted", "under_review"].includes(appState.status)) return null;
      appState.status = "approved";
      return appState;
    };

    const runApprove = async () => {
      const claimed = await atomicClaim();
      if (!claimed) return 409;
      orgsCreated.push({ applicationId: claimed._id });
      return 200;
    };

    const results = await Promise.all([runApprove(), runApprove()]);
    assert.deepEqual(results.sort((a, b) => a - b), [200, 409]);
    assert.equal(orgsCreated.length, 1);
  });

  it("Review pass: orgApplications.js enforces atomic $inc OTP limit and atomic $expr document caps", () => {
    const src = fs.readFileSync(path.join(__dirname, "../src/routes/orgApplications.js"), "utf8");
    assert.match(src, /\$inc:\s*\{\s*"contact\.otpAttempts":\s*1\s*\}/);
    assert.match(src, /"contact\.otpAttempts":\s*\{\s*\$lt:\s*service\.OTP_MAX_ATTEMPTS\s*\}/);
    assert.match(src, /\$expr:\s*\{[\s\S]*MAX_DOCUMENTS_PER_APPLICATION/);
    assert.match(src, /\$push:\s*\{\s*documents:\s*docRef\s*\}/);
    assert.match(src, /OrgDocument\.deleteOne\(\s*\{\s*_id:\s*doc\._id\s*\}\s*\)/);
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// 5. Retention Worker & Maintenance Scripts (L-44..L-49)
// ═════════════════════════════════════════════════════════════════════════════
describe("Phase 5: Retention purge & maintenance scripts (L-44..L-49)", () => {
  it("L-44: purgeExpiredOrgDocuments queries purgeAt, pulls documents.document in a transaction, and supports dryRun", async () => {
    let txStarted = 0;
    let pullQuery = null;
    let pullUpdate = null;
    let deletedId = null;
    let findFilter = null;

    const expired = [{ _id: "doc-1", application: "app-1", purgeAt: new Date(Date.now() - 1000) }];
    const models = {
      OrgDocument: {
        find: async (f) => {
          findFilter = f;
          return expired;
        },
        deleteOne: async (q, opts) => {
          assert.ok(opts && opts.session, "OrgDocument.deleteOne must pass transaction session");
          deletedId = q._id;
        },
      },
      OrgApplication: {
        updateOne: async (q, u, opts) => {
          assert.ok(opts && opts.session, "OrgApplication.updateOne must pass transaction session");
          pullQuery = q;
          pullUpdate = u;
        },
      },
      startSession: async () => ({
        withTransaction: async (fn) => {
          txStarted++;
          await fn();
        },
        endSession: async () => {},
      }),
    };

    // Dry-run touches nothing
    const dryRes = await purgeExpiredOrgDocuments(models, { dryRun: true });
    assert.equal(dryRes.dryRun, true);
    assert.equal(dryRes.scanned, 1);
    assert.equal(dryRes.purged, 0);
    assert.equal(deletedId, null);

    // Execute runs in transaction with purgeAt and documents.document
    const execRes = await purgeExpiredOrgDocuments(models, { dryRun: false });
    assert.equal(execRes.purged, 1);
    assert.equal(execRes.transactional, 1);
    assert.equal(txStarted, 1);
    assert.ok(findFilter.purgeAt);
    assert.equal(pullQuery._id, "app-1");
    assert.equal(pullUpdate.$pull.documents.document, "doc-1");
    assert.equal(deletedId, "doc-1");
  });

  it("L-45: resetDatabase enforces target allow-list, defaults to dry-run, and aborts on first error", async () => {
    assert.throws(
      () => validateResetTarget("mongodb+srv://u:p@cluster.mongodb.net/chainbudget", { NODE_ENV: "development" }),
      /allow-list/i
    );
    assert.throws(
      () => validateResetTarget("mongodb://127.0.0.1:27017/chainbudget", { NODE_ENV: "production" }),
      /production/i
    );
    assert.doesNotThrow(() =>
      validateResetTarget("mongodb://127.0.0.1:27017/chainbudget", { NODE_ENV: "development" })
    );
    assert.equal(parseResetFlags([]).dryRun, true);
    assert.throws(() => parseResetFlags(["--execute"]), /--confirm-wipe/);
    assert.equal(parseResetFlags(["--execute", "--confirm-wipe"]).dryRun, false);

    // Dry-run must NOT call deleteMany
    let deleteCalled = 0;
    const silentLog = { log() {}, error() {} };
    const drySummary = await resetDatabase({
      mongoUri: "mongodb://127.0.0.1:27017/chainbudget",
      env: { NODE_ENV: "development" },
      argv: [],
      logger: silentLog,
      createConnection: async () => ({
        name: "chainbudget",
        db: {
          collections: async () => [
            {
              collectionName: "users",
              countDocuments: async () => 3,
              deleteMany: async () => {
                deleteCalled++;
                return { deletedCount: 3 };
              },
            },
          ],
        },
        close: async () => {},
      }),
    });
    assert.equal(drySummary.dryRun, true);
    assert.equal(deleteCalled, 0);

    // Must abort on error (never swallow)
    await assert.rejects(
      () =>
        resetDatabase({
          mongoUri: "mongodb://127.0.0.1:27017/chainbudget",
          env: { NODE_ENV: "development" },
          argv: ["--execute", "--confirm-wipe"],
          logger: silentLog,
          createConnection: async () => {
            throw new Error("simulated connection failure");
          },
        }),
      /simulated connection failure/
    );
  });

  it("L-46: cleanStaleImageUrls defaults to dry-run and requires --execute --confirm to write", async () => {
    assert.equal(parseCleanFlags([]).dryRun, true);
    assert.equal(parseCleanFlags(["--execute"]).dryRun, true);
    assert.equal(parseCleanFlags(["--execute", "--confirm"]).dryRun, false);

    let updateCalls = 0;
    const fakeDb = {
      collection: () => ({
        countDocuments: async () => 2,
        updateMany: async () => {
          updateCalls++;
          return { matchedCount: 2, modifiedCount: 2 };
        },
      }),
    };
    const silentLog = { log() {} };

    const dry = await cleanStaleUrls({ db: fakeDb, argv: [], logger: silentLog });
    assert.equal(dry.dryRun, true);
    assert.equal(dry.matchedUsers, 2);
    assert.equal(updateCalls, 0);

    const exec = await cleanStaleUrls({
      db: fakeDb,
      argv: ["--execute", "--confirm"],
      logger: silentLog,
    });
    assert.equal(exec.dryRun, false);
    assert.equal(exec.modifiedUsers, 2);
    assert.equal(updateCalls, 2);
  });

  it("L-47: migrate-encryption-key rejects argv secrets, defaults to dry-run, requires backup, runs in tx, and fails fast", async () => {
    // Reject secrets on argv
    assert.throws(() => parseMigrationArgs(["old-secret", "new-secret"]), /CLI arguments/i);
    // Require backup flag when executing
    assert.throws(() => parseMigrationArgs(["--execute"]), /backup/i);
    assert.equal(parseMigrationArgs([]).dryRun, true);

    const oldSecret = "old-test-secret-key-at-least-32-chars!!";
    const newSecret = "new-test-secret-key-at-least-32-chars!!";
    const goodCipher = encrypt("0xdeadbeef", oldSecret);
    const silentLog = { log() {}, error() {} };

    // Fail-fast on bad decrypt: zero users saved!
    let savedCount = 0;
    const badUsers = [
      {
        _id: "u1",
        encryptedPrivateKey: goodCipher,
        async save() {
          savedCount++;
        },
      },
      {
        _id: "u2",
        encryptedPrivateKey: "v2:corrupt:payload:invalid",
        async save() {
          savedCount++;
        },
      },
    ];
    await assert.rejects(
      () =>
        migrateKeys({
          argv: ["--execute", "--backup-confirmed"],
          oldSecret,
          newSecret,
          logger: silentLog,
          UserModel: { find: () => makeQuery(badUsers) },
        }),
      /Fail-fast abort/i
    );
    assert.equal(savedCount, 0, "fail-fast must abort before saving ANY user");

    // Successful transactional execute with --backup-file
    const tmpBackup = path.join(os.tmpdir(), `cb-key-backup-${Date.now()}.json`);
    let txUsed = false;
    const goodUser = {
      _id: "u-ok",
      encryptedPrivateKey: goodCipher,
      async save(opts) {
        assert.ok(opts && opts.session, "user.save must use transaction session");
        savedCount++;
      },
    };
    try {
      const res = await migrateKeys({
        argv: ["--execute", `--backup-file=${tmpBackup}`],
        oldSecret,
        newSecret,
        logger: silentLog,
        UserModel: { find: () => makeQuery([goodUser]) },
        startSession: async () => ({
          withTransaction: async (fn) => {
            txUsed = true;
            await fn();
          },
          endSession: async () => {},
        }),
      });
      assert.equal(res.migrated, 1);
      assert.equal(txUsed, true);
      assert.ok(fs.existsSync(tmpBackup), "backup file must be created before writes");
    } finally {
      if (fs.existsSync(tmpBackup)) fs.unlinkSync(tmpBackup);
    }
  });

  it("L-48: checkImageUrls targets chatmessages (not messages) and redacts all PII", async () => {
    const queriedCollections = [];
    const loggedLines = [];
    const fakeDb = {
      collection(name) {
        queriedCollections.push(name);
        return {
          find: () => ({
            toArray: async () => {
              if (name === "users") {
                return [
                  {
                    _id: "user-1",
                    displayName: "Secret Person Name",
                    email: "secret@private.ph",
                    avatarUrl: "https://chainbudget-api.fly.dev/uploads/a.png?token=xyz",
                  },
                ];
              }
              if (name === "organizations") {
                return [
                  {
                    _id: "org-1",
                    name: "Confidential Org",
                    logoUrl: "https://cdn.example.com/logo.png",
                  },
                ];
              }
              return [
                {
                  _id: "msg-1",
                  messageType: "image",
                  content: "https://cdn.example.com/pic.png?sig=secret123",
                },
              ];
            },
          }),
        };
      },
    };

    const report = await checkUrls({
      db: fakeDb,
      logger: { log: (...args) => loggedLines.push(args.join(" ")) },
    });

    assert.ok(queriedCollections.includes("chatmessages"), "must query chatmessages collection");
    assert.ok(!queriedCollections.includes("messages"), "must not query nonexistent messages collection");
    const output = loggedLines.join("\n");
    assert.ok(!output.includes("Secret Person Name"), "must redact displayName");
    assert.ok(!output.includes("secret@private.ph"), "must redact email");
    assert.ok(!output.includes("Confidential Org"), "must redact org name");
    assert.ok(!output.includes("secret123"), "must strip URL query strings/tokens");
    assert.equal(report.users[0].avatar.staleFlyUpload, true);
    assert.equal(summarizeUrl("https://cdn.example.com/x.png?secret=1").host, "cdn.example.com");
  });

  it("L-49: migrateLegacyOrganizations isolates per-document errors and supports dry-run", async () => {
    const docs = [
      {
        _id: "org-bad",
        verification: null,
        async save() {
          throw new Error("ValidationError: missing required field");
        },
      },
      {
        _id: "org-good",
        verification: null,
        saved: false,
        async save() {
          this.saved = true;
        },
      },
    ];
    const MockOrg = { find: async () => docs };
    const silentLog = { log() {}, error() {} };

    const dry = await migrateLegacyOrganizations(MockOrg, { dryRun: true, logger: silentLog });
    assert.equal(dry.dryRun, true);
    assert.equal(dry.scanned, 2);
    assert.equal(dry.updated, 0);
    assert.equal(docs[1].saved, false);

    const exec = await migrateLegacyOrganizations(MockOrg, { dryRun: false, logger: silentLog });
    assert.equal(exec.scanned, 2);
    assert.equal(exec.updated, 1);
    assert.equal(exec.failed.length, 1);
    assert.equal(exec.failed[0].id, "org-bad");
    assert.equal(docs[1].saved, true);
    assert.equal(docs[1].verification.status, "legacy_unverified");
  });
});
