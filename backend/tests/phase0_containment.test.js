/**
 * Tests: Phase 0 Containment Controls (Logged-In Account Verification)
 *
 * Mounts the real Express routers (routes/auth.js and routes/transactions.js)
 * with real HS256 JWT authentication and real stateless CSRF middleware,
 * backing only User lookups with an in-memory stub so no live DB or network is required.
 *
 * Verifies:
 *   - C-01: POST /api/auth/register refuses to rebind an existing Asgardeo account (409)
 *   - C-02: POST /api/auth/keys/export returns 503 when DISABLE_KEY_EXPORT=true (logged-in)
 *   - C-02: POST /api/auth/keys/export returns 401 without a signed challenge even when flag is off
 *   - H-10: PATCH /api/transactions/:id/execute returns 503 when DISABLE_MARK_EXECUTED=true (logged-in + CSRF)
 *   - C-03: GET /api/transactions?orgId=... returns 403 for an authenticated non-member
 */

"use strict";

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const { ethers } = require("ethers");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = process.env.JWT_SECRET || "phase0-test-jwt-secret-min-32-chars-123456";
process.env.CSRF_SECRET = process.env.CSRF_SECRET || "phase0-test-csrf-secret-min-32-chars-123456";
process.env.ENCRYPTION_SECRET = process.env.ENCRYPTION_SECRET || "12345678901234567890123456789012";

const User = require("../src/models/User");
const { csrfProtection, generateCSRFToken } = require("../src/middleware/security");
const authRouter = require("../src/routes/auth");
const transactionsRouter = require("../src/routes/transactions");

describe("Phase 0 Containment Flags & Core Guards (Logged-In HTTP Suite)", () => {
  let server;
  let baseUrl;
  let origFindById;
  let origFindOne;
  const savedEnv = {};

  const loggedInUserId = new mongoose.Types.ObjectId();
  const memberOrgId = new mongoose.Types.ObjectId();
  const foreignOrgId = new mongoose.Types.ObjectId();
  const sampleTxId = new mongoose.Types.ObjectId();

  const loggedInUser = {
    _id: loggedInUserId,
    id: loggedInUserId.toString(),
    asgardeoId: "asg-sub-phase0-user",
    email: "executive@example.org",
    displayName: "Phase0 Executive",
    walletAddress: "0x1111111111111111111111111111111111111111",
    walletType: "asgardeo_generated",
    linkedWallets: [],
    isActive: true,
    isSuperAdmin: false,
    memberships: [{ organization: memberOrgId, roleLevel: 1, isActive: true }],
    getRoleInOrg(orgId) {
      const m = this.memberships.find(
        (x) => x.organization.toString() === orgId.toString() && x.isActive
      );
      return m ? m.roleLevel : null;
    },
  };

  function makeQuery(doc) {
    const p = Promise.resolve(doc);
    p.select = () => p;
    p.lean = () => p;
    p.populate = () => p;
    return p;
  }

  function makeAuthToken() {
    return jwt.sign(
      { sub: loggedInUserId.toString(), wallet: loggedInUser.walletAddress, iss: "chainbudget-api" },
      process.env.JWT_SECRET,
      { algorithm: "HS256", expiresIn: "1h" }
    );
  }

  async function request(method, path, { body, token, csrf } = {}) {
    const headers = { "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (csrf) headers["X-CSRF-Token"] = csrf;

    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json };
  }

  before(async () => {
    savedEnv.DISABLE_KEY_EXPORT = process.env.DISABLE_KEY_EXPORT;
    savedEnv.DISABLE_MARK_EXECUTED = process.env.DISABLE_MARK_EXECUTED;

    origFindById = User.findById;
    origFindOne = User.findOne;

    User.findById = (id) =>
      makeQuery(String(id) === loggedInUserId.toString() ? loggedInUser : null);

    User.findOne = (query) => {
      if (query?.walletAddress && query.walletAddress.toLowerCase() === loggedInUser.walletAddress) {
        return makeQuery(loggedInUser);
      }
      if (query?.email && query.email.toLowerCase() === loggedInUser.email) {
        return makeQuery(loggedInUser);
      }
      return makeQuery(null);
    };

    const app = express();
    app.use(express.json());
    app.use("/api/", csrfProtection);
    app.use("/api/auth", authRouter);
    app.use("/api/transactions", transactionsRouter);

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    User.findById = origFindById;
    User.findOne = origFindOne;

    if (savedEnv.DISABLE_KEY_EXPORT === undefined) delete process.env.DISABLE_KEY_EXPORT;
    else process.env.DISABLE_KEY_EXPORT = savedEnv.DISABLE_KEY_EXPORT;

    if (savedEnv.DISABLE_MARK_EXECUTED === undefined) delete process.env.DISABLE_MARK_EXECUTED;
    else process.env.DISABLE_MARK_EXECUTED = savedEnv.DISABLE_MARK_EXECUTED;

    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("C-01: POST /api/auth/register rejects rebinding an existing Asgardeo account with 409 even with a valid attacker wallet signature", async () => {
    const attackerWallet = ethers.Wallet.createRandom();
    const ts = Date.now();
    const signature = await attackerWallet.signMessage(
      `ChainBudget Register: ${attackerWallet.address.toLowerCase()}:${ts}`
    );
    const { status, json } = await request("POST", "/api/auth/register", {
      body: {
        walletAddress: attackerWallet.address,
        displayName: "Attacker",
        email: loggedInUser.email,
        registrationTimestamp: ts,
        signature,
      },
    });

    assert.equal(status, 409);
    assert.match(json.error, /linked to an existing account/i);
    assert.equal(loggedInUser.walletAddress, "0x1111111111111111111111111111111111111111");
  });

  it("C-02: POST /api/auth/keys/export returns 503 for a logged-in account when DISABLE_KEY_EXPORT=true", async () => {
    process.env.DISABLE_KEY_EXPORT = "true";
    const { status, json } = await request("POST", "/api/auth/keys/export", {
      token: makeAuthToken(),
      csrf: generateCSRFToken(),
      body: {},
    });

    assert.equal(status, 503);
    assert.match(json.error, /temporarily disabled/i);
  });

  it("C-02: POST /api/auth/keys/export returns 401 without a signed challenge even when flag is unset", async () => {
    delete process.env.DISABLE_KEY_EXPORT;
    const { status, json } = await request("POST", "/api/auth/keys/export", {
      token: makeAuthToken(),
      csrf: generateCSRFToken(),
      body: {},
    });

    assert.equal(status, 401);
    assert.match(json.error, /signature required/i);
  });

  it("H-10: PATCH /api/transactions/:id/execute returns 503 for a logged-in account when DISABLE_MARK_EXECUTED=true", async () => {
    process.env.DISABLE_MARK_EXECUTED = "true";
    const { status, json } = await request("PATCH", `/api/transactions/${sampleTxId}/execute`, {
      token: makeAuthToken(),
      csrf: generateCSRFToken(),
      body: {},
    });

    assert.equal(status, 503);
    assert.match(json.error, /temporarily disabled/i);
  });

  it("C-03: GET /api/transactions rejects an authenticated non-member with 403", async () => {
    const { status, json } = await request("GET", `/api/transactions?orgId=${foreignOrgId}`, {
      token: makeAuthToken(),
    });

    assert.equal(status, 403);
    assert.match(json.error, /not a member/i);
  });
});
