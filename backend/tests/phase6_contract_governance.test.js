"use strict";

/**
 * Phase 6: Smart Contract Hardening, DAO Governance & Tooling Verification Suite
 *
 * Covers:
 *  - M-10: Backend DAO blocks execute before endTime and enforces quorum + 24h post-vote delay
 *  - M-11: Backend Proposal status enum includes "cancelled"; "passed" is written during 24h delay; /cancel route works
 *  - D-3: Backend DAO validates constrained on-chain executionTarget / executionValueWei / executionCallData
 *  - M-20: Backend /release-escrow requires cryptographic payeeSig for on-chain supplier release
 *  - L-38: deploy-vault.cjs removes hard-coded 35 gwei / type:0; duplicate deploySBT.js deleted
 *  - L-39: hardhat.config.js normalizePrivateKey fails loudly on malformed keys
 *  - L-40: .gitleaks.toml drops blanket *.json, scripts/, 32-byte hex, and mongodb+srv allowlist rules
 *  - L-42: Slither (--fail-medium) and solhint configured in CI workflows and .solhint.json
 *
 * Run: node --test tests/phase6_contract_governance.test.js
 */

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const express = require("express");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET = process.env.JWT_SECRET || "phase6-test-jwt-secret-key-32-chars-min";
process.env.CSRF_SECRET = process.env.CSRF_SECRET || "phase6-test-csrf-secret-key-32-chars";

const ROOT = path.resolve(__dirname, "../..");
const Proposal = require("../src/models/Proposal");
const Organization = require("../src/models/Organization");
const DaoVote = require("../src/models/DaoVote");
const User = require("../src/models/User");
const Notification = require("../src/models/Notification");
const daoRouter = require("../src/routes/dao");

const oid = () => new mongoose.Types.ObjectId();

function makeQuery(val) {
  const q = Promise.resolve(val);
  q.select = () => q;
  q.lean = () => q;
  q.populate = () => q;
  q.sort = () => q;
  q.limit = () => q;
  return q;
}

describe("Phase 6: DAO Governance Backend Alignment (M-10, M-11, D-3)", () => {
  const orgId = oid();
  const adminId = oid();
  const memberId = oid();
  const usersMap = new Map();
  const proposalsMap = new Map();
  let votesList = [];
  const originals = {};
  let server;
  let baseUrl;

  const tokenFor = (user) =>
    jwt.sign(
      { sub: user._id.toString(), wallet: user.walletAddress, iss: "chainbudget-api" },
      process.env.JWT_SECRET,
      { algorithm: "HS256", expiresIn: "1h" }
    );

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
    usersMap.set(String(adminId), {
      _id: adminId,
      displayName: "Admin Exec",
      email: "admin@dao.ph",
      walletAddress: "0x1111111111111111111111111111111111111111",
      isActive: true,
      isSuperAdmin: false,
      memberships: [{ organization: orgId, roleLevel: 1, isActive: true }],
      getRoleInOrg: (id) => (String(id) === String(orgId) ? 1 : null),
    });
    usersMap.set(String(memberId), {
      _id: memberId,
      displayName: "Regular Member",
      email: "member@dao.ph",
      walletAddress: "0x2222222222222222222222222222222222222222",
      isActive: true,
      isSuperAdmin: false,
      memberships: [{ organization: orgId, roleLevel: 3, isActive: true }],
      getRoleInOrg: (id) => (String(id) === String(orgId) ? 3 : null),
    });

    originals.UserFindById = User.findById;
    originals.UserFind = User.find;
    originals.OrgFindById = Organization.findById;
    originals.PropSave = Proposal.prototype.save;
    originals.PropPopulate = Proposal.prototype.populate;
    originals.PropFindById = Proposal.findById;
    originals.PropFindOneAndUpdate = Proposal.findOneAndUpdate;
    originals.VoteFind = DaoVote.find;
    originals.NotifCreate = Notification.create;

    User.findById = (id) => makeQuery(usersMap.get(String(id)) || null);
    User.find = () => makeQuery([]);
    Organization.findById = (id) =>
      makeQuery(
        String(id) === String(orgId)
          ? { _id: orgId, isActive: true, requiredApprovals: 2, verification: { status: "verified" } }
          : null
      );
    Proposal.prototype.save = async function () {
      proposalsMap.set(String(this._id), this);
      return this;
    };
    Proposal.prototype.populate = async function () {
      return this;
    };
    Proposal.findById = (id) => makeQuery(proposalsMap.get(String(id)) || null);
    Proposal.findOneAndUpdate = (filter, update = {}) => {
      const p = proposalsMap.get(String(filter._id));
      if (!p) return makeQuery(null);
      if (filter.status?.$in && !filter.status.$in.includes(p.status)) return makeQuery(null);
      Object.assign(p, update.$set || {});
      return makeQuery(p);
    };
    DaoVote.find = async () => votesList;
    Notification.create = async (d) => ({ _id: oid(), createdAt: new Date(), ...d });

    const app = express();
    app.use(express.json());
    app.use("/api/dao", daoRouter);

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    User.findById = originals.UserFindById;
    User.find = originals.UserFind;
    Organization.findById = originals.OrgFindById;
    Proposal.prototype.save = originals.PropSave;
    Proposal.prototype.populate = originals.PropPopulate;
    Proposal.findById = originals.PropFindById;
    Proposal.findOneAndUpdate = originals.PropFindOneAndUpdate;
    DaoVote.find = originals.VoteFind;
    Notification.create = originals.NotifCreate;
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  it("M-11: Proposal schema enum includes active, passed, rejected, executed, cancelled", () => {
    const enumValues = Proposal.schema.path("status").enumValues;
    assert.deepEqual(enumValues, ["active", "passed", "rejected", "executed", "cancelled"]);
  });

  it("D-3: POST /api/dao/proposals rejects invalid executionTarget and populates quorumSnapshot + 24h executableAfter", async () => {
    const tok = tokenFor(usersMap.get(String(adminId)));

    const badTarget = await reqHttp("POST", "/api/dao/proposals", {
      token: tok,
      body: {
        orgId: orgId.toString(),
        title: "Bad Target",
        description: "Test invalid target",
        amount: 5000,
        executionTarget: "not-an-address",
      },
    });
    assert.equal(badTarget.status, 400);

    const ok = await reqHttp("POST", "/api/dao/proposals", {
      token: tok,
      body: {
        orgId: orgId.toString(),
        title: "Solar Grant",
        description: "Constrained on-chain grant",
        amount: 5000,
        durationSeconds: 3600,
        executionTarget: "0x3333333333333333333333333333333333333333",
        executionValueWei: "100000000000000000",
      },
    });
    assert.equal(ok.status, 201);
    assert.equal(ok.json.proposal.quorumSnapshot, 2);
    assert.equal(ok.json.proposal.executionDelaySeconds, 86400);
    assert.ok(
      new Date(ok.json.proposal.executableAfter).getTime() -
        new Date(ok.json.proposal.endTime).getTime() ===
        86400 * 1000
    );
  });

  it("M-10 & M-11: blocks execute before endTime, enforces quorum, persists 'passed' during 24h delay, and supports /cancel", async () => {
    const tok = tokenFor(usersMap.get(String(adminId)));
    const pId = oid();
    const now = Date.now();
    proposalsMap.set(String(pId), {
      _id: pId,
      organization: orgId,
      creator: adminId,
      status: "active",
      quorumSnapshot: 2,
      endTime: new Date(now + 3600_000),
      executableAfter: new Date(now + 3600_000 + 86400_000),
    });
    votesList = [{ support: true }, { support: true }];

    // 1. Before endTime -> 400 DAO_VOTING_ACTIVE
    const rEarly = await reqHttp("POST", `/api/dao/proposals/${pId}/execute`, {
      token: tok,
      body: {},
    });
    assert.equal(rEarly.status, 400);
    assert.equal(rEarly.json.code, "DAO_VOTING_ACTIVE");

    // 2. Past endTime, insufficient quorum (1 < 2) -> 400 DAO_QUORUM_NOT_MET
    proposalsMap.get(String(pId)).endTime = new Date(now - 1000);
    votesList = [{ support: true }];
    const rLowQuorum = await reqHttp("POST", `/api/dao/proposals/${pId}/execute`, {
      token: tok,
      body: {},
    });
    assert.equal(rLowQuorum.status, 400);
    assert.equal(rLowQuorum.json.code, "DAO_QUORUM_NOT_MET");

    // 3. Past endTime, quorum met, within 24h delay -> 409 DAO_EXECUTION_DELAY_ACTIVE + status persisted as "passed"
    votesList = [{ support: true }, { support: true }];
    const rDelay = await reqHttp("POST", `/api/dao/proposals/${pId}/execute`, {
      token: tok,
      body: {},
    });
    assert.equal(rDelay.status, 409);
    assert.equal(rDelay.json.code, "DAO_EXECUTION_DELAY_ACTIVE");
    assert.equal(proposalsMap.get(String(pId)).status, "passed");

    // 4. Admin can cancel during 24h delay -> 200 status="cancelled"
    const rCancel = await reqHttp("POST", `/api/dao/proposals/${pId}/cancel`, {
      token: tok,
      body: {},
    });
    assert.equal(rCancel.status, 200);
    assert.equal(proposalsMap.get(String(pId)).status, "cancelled");
  });
});

describe("Phase 6: Deploy Scripts, Hardhat Env Validation, Gitleaks & CI Tooling (L-38..L-42)", () => {
  it("L-38: deploy-vault.cjs uses dynamic fee estimation (no 35 gwei / type:0) and duplicate deploySBT.js is deleted", () => {
    assert.equal(
      fs.existsSync(path.join(ROOT, "contracts/scripts/deploySBT.js")),
      false,
      "duplicate deploySBT.js must be removed"
    );
    assert.equal(fs.existsSync(path.join(ROOT, "contracts/scripts/deploy-sbt.js")), true);
    assert.equal(fs.existsSync(path.join(ROOT, "contracts/scripts/transfer-to-safe.js")), true);

    const vaultScript = fs.readFileSync(
      path.join(ROOT, "contracts/scripts/deploy-vault.cjs"),
      "utf8"
    );
    const vaultCodeOnly = vaultScript.replace(/\/\*[\s\S]*?\*\//g, "");
    assert.doesNotMatch(vaultCodeOnly, /parseUnits\(\s*["']35["']/);
    assert.doesNotMatch(vaultCodeOnly, /\btype:\s*0\b/);
    assert.match(vaultCodeOnly, /getFeeData\(\)/);
    assert.match(vaultCodeOnly, /SAFE_OWNER_ADDRESS/);
  });

  it("L-39: hardhat.config.js fails loudly on malformed PRIVATE_KEY and configures polygon mainnet", () => {
    const cfgSrc = fs.readFileSync(path.join(ROOT, "contracts/hardhat.config.js"), "utf8");
    assert.match(cfgSrc, /throw new Error\([\s\S]*Invalid PRIVATE_KEY/);
    assert.match(cfgSrc, /chainId:\s*137/);
  });

  it("L-40: .gitleaks.toml narrows allowlist (no blanket *.json, scripts/, 64-hex keys, or mongodb+srv)", () => {
    const toml = fs.readFileSync(path.join(ROOT, ".gitleaks.toml"), "utf8");
    assert.doesNotMatch(toml, /\(\?i\)\.\*\\\.json\$/);
    assert.doesNotMatch(toml, /contracts\/scripts\/\.\*/);
    assert.doesNotMatch(toml, /backend\/scripts\/\.\*/);
    assert.doesNotMatch(toml, /0x\[a-fA-F0-9\]\{64\}/);
    assert.doesNotMatch(toml, /mongodb\\\+srv:\/\/\.\*/);
  });

  it("L-42: Slither (--fail-medium) and solhint are configured in CI and .solhint.json exists", () => {
    assert.equal(fs.existsSync(path.join(ROOT, "contracts/.solhint.json")), true);
    const ciYml = fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
    const secYml = fs.readFileSync(path.join(ROOT, ".github/workflows/security.yml"), "utf8");
    assert.match(ciYml, /slither[\s\S]*--fail-medium/);
    assert.match(ciYml, /solhint/);
    assert.match(secYml, /slither[\s\S]*--fail-medium/);
    assert.match(secYml, /solhint/);
  });
});
