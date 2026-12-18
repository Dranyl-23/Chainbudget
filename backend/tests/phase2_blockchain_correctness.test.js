/**
 * Tests: Phase 2 — Blockchain Correctness Verification Suite
 *
 * Covers every Phase 2 finding:
 *   - H-01: Canonical EIP-712 domain (chainId + verifyingContract) + surfaced relayer errors (502)
 *   - H-02: Mandatory approvalDeadline at creation & matching verified/relayed deadline
 *   - M-14: Integer minor-unit amounts end to end; rejects fractional/decimal amounts at API & schema
 *   - M-15: Linked non-zero wallet required for submitter & approver; checksum normalization; no 0x...dEaD
 *   - M-13: Single centralized signer module with serialized monotonic nonce queue
 *   - H-17: Persist pending hash + dataHash before tx.wait(); check receipt by hash before retry
 *   - H-16: Sync worker poison-pill quarantine (syncAttempts, syncLastError, syncFailedPermanently)
 *   - H-18: Fail-closed Redis acquireLock + atomic Lua renewLock & releaseLock
 *   - L-20: Timer-safe withTimeout clears timers on settle; zero raw setTimeout Promise.race leaks
 */

"use strict";

const { describe, it, before, after, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const express = require("express");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const { ethers } = require("ethers");

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = process.env.JWT_SECRET || "phase2-test-jwt-secret-min-32-chars-123456";
process.env.CSRF_SECRET = process.env.CSRF_SECRET || "phase2-test-csrf-secret-min-32-chars-123456";
process.env.ENCRYPTION_SECRET = process.env.ENCRYPTION_SECRET || "12345678901234567890123456789012";

const {
  buildApprovalDomain,
  buildApprovalMessage,
  buildApprovalTypedData,
  parsePositiveIntegerAmount,
  computeAmountWei,
  resolveVerifyingContract,
} = require("../src/utils/eip712");
const signerService = require("../src/services/signer");
const blockchainService = require("../src/services/blockchain");
const redisService = require("../src/services/redis");
const syncWorker = require("../src/services/blockchainSyncWorker");

const Transaction = require("../src/models/Transaction");
const Organization = require("../src/models/Organization");
const User = require("../src/models/User");
const Approval = require("../src/models/Approval");
const AuditLog = require("../src/models/AuditLog");
const Notification = require("../src/models/Notification");

const { csrfProtection, generateCSRFToken } = require("../src/middleware/security");
const transactionsRouter = require("../src/routes/transactions");
const approvalsRouter = require("../src/routes/approvals");

const ROOT = path.join(__dirname, "..");

describe("Phase 2: Blockchain Correctness Suite", () => {
  afterEach(() => {
    signerService.resetSignerState();
    redisService._setRedisClientForTest(null, false);
    approvalsRouter._setRelayerExecutor(null);
    approvalsRouter._setTxVerifier(null);
  });

  // ── H-01, H-02, M-14, M-15: EIP-712 & Integer Amount Helpers ───────────────
  describe("EIP-712 Domain, Deadline, Integer Amounts & Address Normalization (H-01, H-02, M-14, M-15)", () => {
    it("builds canonical domain with chainId and checksummed verifyingContract and rejects zero/invalid contract", () => {
      const treasuryLower = "0x1111111111111111111111111111111111111111";
      const domain = buildApprovalDomain({ chainId: 80002, verifyingContract: treasuryLower });
      assert.deepEqual(domain, {
        name: "ChainBudget",
        version: "1",
        chainId: 80002,
        verifyingContract: ethers.getAddress(treasuryLower),
      });

      assert.throws(
        () => buildApprovalDomain({ chainId: 80002, verifyingContract: ethers.ZeroAddress }),
        /verifyingContract/i
      );
      assert.throws(
        () => buildApprovalDomain({ chainId: 0, verifyingContract: treasuryLower }),
        /chainId/i
      );
      assert.equal(
        resolveVerifyingContract(treasuryLower, "0x2222222222222222222222222222222222222222"),
        ethers.getAddress(treasuryLower)
      );
    });

    it("rejects decimal/fractional amounts, zero, negative, and NaN (M-14)", () => {
      assert.equal(parsePositiveIntegerAmount(5000), "5000");
      assert.equal(parsePositiveIntegerAmount("25000"), "25000");
      assert.equal(parsePositiveIntegerAmount(1000n), "1000");
      assert.equal(computeAmountWei(500, "1000000000000000"), "500000000000000000");

      for (const bad of [100.5, "100.50", 0, -10, NaN, Infinity, "abc", ""]) {
        assert.throws(() => parsePositiveIntegerAmount(bad, "amount"));
      }
    });

    it("requires positive integer deadline (H-02) and non-zero checksummed recipient (M-15)", () => {
      const validTo = "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd";
      const msg = buildApprovalMessage({
        action: "approved",
        txId: "tx-1",
        amount: 10000,
        description: "Test",
        to: validTo,
        deadline: 1900000000,
      });
      assert.equal(msg.to, ethers.getAddress(validTo));
      assert.equal(msg.deadline, 1900000000);
      assert.equal(msg.amountWei, "10000");

      assert.throws(
        () =>
          buildApprovalMessage({
            action: "approved",
            txId: "tx-1",
            amount: 10000,
            description: "Test",
            to: validTo,
            deadline: undefined,
          }),
        /deadline/i
      );
      assert.throws(
        () =>
          buildApprovalMessage({
            action: "approved",
            txId: "tx-1",
            amount: 10000,
            description: "Test",
            to: ethers.ZeroAddress,
            deadline: 1900000000,
          }),
        /to/i
      );
    });

    it("Transaction Mongoose schema rejects non-integer amount and auto-populates approvalDeadline & amountWei", async () => {
      const decimalTxn = new Transaction({
        organization: new mongoose.Types.ObjectId(),
        submittedBy: new mongoose.Types.ObjectId(),
        type: "expense",
        amount: 123.45,
        description: "Decimal test",
      });
      await assert.rejects(() => decimalTxn.validate(), /amount must be an integer/i);

      const validTxn = new Transaction({
        organization: new mongoose.Types.ObjectId(),
        submittedBy: new mongoose.Types.ObjectId(),
        type: "expense",
        amount: 15000,
        description: "Integer test",
      });
      await validTxn.validate();
      assert.ok(Number.isSafeInteger(validTxn.approvalDeadline) && validTxn.approvalDeadline > 0);
      assert.equal(validTxn.amountWei, "15000");
    });
  });

  // ── M-13 & L-20: Single Signer Module, Nonce Queue & Timer Cleanup ─────────
  describe("Centralized Signer, Monotonic Nonce Queue & Timer Cleanup (M-13, L-20)", () => {
    it("only backend/src/services/signer.js constructs new ethers.Wallet across backend/src/", () => {
      const srcDir = path.join(ROOT, "src");
      const offenders = [];

      function walk(dir) {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (entry.name.endsWith(".js")) {
            const content = fs.readFileSync(full, "utf8");
            if (/new\s+ethers\.Wallet\s*\(/.test(content)) {
              offenders.push(path.relative(ROOT, full).replace(/\\/g, "/"));
            }
          }
        }
      }
      walk(srcDir);

      assert.deepEqual(offenders, ["src/services/signer.js"]);
    });

    it("blockchain.js, orgAttestation.js, approvals.js, and transactions.js have no raw setTimeout Promise.race leaks (L-20)", () => {
      for (const rel of [
        "src/services/blockchain.js",
        "src/services/orgAttestation.js",
        "src/routes/approvals.js",
        "src/routes/transactions.js",
      ]) {
        const content = fs.readFileSync(path.join(ROOT, rel), "utf8");
        assert.doesNotMatch(content, /Promise\.race\s*\(/, `${rel} should use withTimeout instead of raw Promise.race`);
      }
    });

    it("withTimeout clears timeout handle on early settle and rejects on actual timeout (L-20)", async () => {
      const origClearTimeout = global.clearTimeout;
      let clearedCount = 0;
      global.clearTimeout = (id) => {
        clearedCount++;
        return origClearTimeout(id);
      };
      try {
        const val = await signerService.withTimeout(Promise.resolve("ok"), 5000, "timeout");
        assert.equal(val, "ok");
        assert.equal(clearedCount, 1);

        const keepAlive = setTimeout(() => {}, 250);
        try {
          await assert.rejects(
            () => signerService.withTimeout(new Promise(() => {}), 20, "custom-timeout"),
            /custom-timeout/
          );
        } finally {
          origClearTimeout(keepAlive);
        }
        assert.equal(clearedCount, 2);
      } finally {
        global.clearTimeout = origClearTimeout;
      }
    });

    it("allocates strictly monotonic nonces across concurrent broadcasts and resets on broadcast failure (M-13)", async () => {
      let pendingNonce = 7;
      const allocated = [];
      const mockProvider = {
        async getTransactionCount() {
          // Simulate slow RPC returning stale pending nonce 7 for all 3 concurrent callers
          await new Promise((r) => setTimeout(r, 5));
          return pendingNonce;
        },
      };
      const mockWallet = {
        address: "0xF757C958c77d3143808ad5b4be7584ad8Bf68f83",
        provider: mockProvider,
      };
      signerService._setTestOverrides({ provider: mockProvider, wallet: mockWallet });

      const results = await Promise.all([
        signerService.sendManagedTransaction(
          async ({ nonce }) => {
            allocated.push(nonce);
            await new Promise((r) => setTimeout(r, 15));
            return {
              hash: "0x" + "1".repeat(64),
              async wait() {
                return { hash: "0x" + "1".repeat(64), status: 1 };
              },
            };
          },
          { timeoutMs: 2000 }
        ),
        signerService.sendManagedTransaction(
          async ({ nonce }) => {
            allocated.push(nonce);
            return {
              hash: "0x" + "2".repeat(64),
              async wait() {
                return { hash: "0x" + "2".repeat(64), status: 1 };
              },
            };
          },
          { timeoutMs: 2000 }
        ),
        signerService.sendManagedTransaction(
          async ({ nonce }) => {
            allocated.push(nonce);
            return {
              hash: "0x" + "3".repeat(64),
              async wait() {
                return { hash: "0x" + "3".repeat(64), status: 1 };
              },
            };
          },
          { timeoutMs: 2000 }
        ),
      ]);

      assert.deepEqual(allocated, [7, 8, 9]);
      assert.deepEqual(
        results.map((r) => r.nonce),
        [7, 8, 9]
      );

      // Broadcast error resets local tracked nonce so next call re-reads chain pending nonce
      await assert.rejects(
        () =>
          signerService.sendManagedTransaction(async () => {
            throw new Error("execution reverted");
          }),
        /execution reverted/
      );
      pendingNonce = 10;
      const afterReset = await signerService.sendManagedTransaction(async ({ nonce }) => ({
        hash: "0x" + "4".repeat(64),
        async wait() {
          return { hash: "0x" + "4".repeat(64), status: 1 };
        },
      }));
      assert.equal(afterReset.nonce, 10);
    });
  });

  // ── H-18: Fail-Closed Redis Lock & Atomic Lua Renewal ──────────────────────
  describe("Fail-Closed Distributed Lock & Renewal (H-18)", () => {
    it("fails closed (returns null) when Redis is configured and set() throws or client is disconnected", async () => {
      const failingClient = {
        status: "ready",
        async set() {
          throw new Error("ECONNRESET");
        },
      };
      redisService._setRedisClientForTest(failingClient, true);
      const tokenOnErr = await redisService.acquireLock("blockchain_sync_worker", 90);
      assert.equal(tokenOnErr, null, "acquireLock must fail closed on Redis error");

      // Disconnected client when configured -> fail closed
      redisService._setRedisClientForTest({ status: "reconnecting" }, false);
      const tokenDisconnected = await redisService.acquireLock("blockchain_sync_worker", 90);
      assert.equal(tokenDisconnected, null, "acquireLock must fail closed when Redis is disconnected");
    });

    it("renews and releases lock via atomic Lua scripts and fails closed on ownership loss", async () => {
      let storedKey = null;
      let storedToken = null;
      const mockRedis = {
        status: "ready",
        async set(key, val, ex, ttl, nx) {
          if (nx === "NX" && storedKey === key && storedToken) return null;
          storedKey = key;
          storedToken = val;
          return "OK";
        },
        async eval(script, numKeys, key, token) {
          if (script.includes("expire")) {
            return storedKey === key && storedToken === token ? 1 : 0;
          }
          if (script.includes("del")) {
            if (storedKey === key && storedToken === token) {
              storedKey = null;
              storedToken = null;
              return 1;
            }
            return 0;
          }
          return 0;
        },
      };

      redisService._setRedisClientForTest(mockRedis, true);
      const token = await redisService.acquireLock("blockchain_sync_worker", 90);
      assert.ok(token);

      // Renew succeeds with matching owner token
      assert.equal(await redisService.renewLock("blockchain_sync_worker", token, 90), true);
      // Renew fails with wrong token
      assert.equal(await redisService.renewLock("blockchain_sync_worker", "wrong-token", 90), false);

      await redisService.releaseLock("blockchain_sync_worker", token);
      assert.equal(storedToken, null);
    });
  });

  // ── H-17 & H-16: Pending Receipt Reconciliation & Poison-Pill Quarantine ───
  describe("Idempotent Anchoring & Sync Worker Poison-Pill Protection (H-16, H-17)", () => {
    it("reconcilePendingTxReceipt detects confirmed, pending (mempool), reverted, and dropped hashes (H-17)", async () => {
      const txHash = "0x" + "a".repeat(64);

      // 1. Mined and confirmed (status 1)
      signerService._setTestOverrides({
        provider: {
          async getTransactionReceipt() {
            return { hash: txHash, status: 1, logs: [] };
          },
          async getTransaction() {
            return null;
          },
        },
      });
      const confirmed = await blockchainService.reconcilePendingTxReceipt(txHash);
      assert.equal(confirmed.state, "confirmed");
      assert.equal(confirmed.blockchainTxHash, txHash);

      // 2. Still in mempool -> pending (must NOT re-broadcast)
      signerService._setTestOverrides({
        provider: {
          async getTransactionReceipt() {
            return null;
          },
          async getTransaction() {
            return { hash: txHash };
          },
        },
      });
      const pending = await blockchainService.reconcilePendingTxReceipt(txHash);
      assert.equal(pending.state, "pending");

      // 3. Reverted (status 0) -> reverted (safe to retry)
      signerService._setTestOverrides({
        provider: {
          async getTransactionReceipt() {
            return { hash: txHash, status: 0, logs: [] };
          },
          async getTransaction() {
            return null;
          },
        },
      });
      const reverted = await blockchainService.reconcilePendingTxReceipt(txHash);
      assert.equal(reverted.state, "reverted");

      // 4. Missing receipt & mempool but very recent -> still pending (avoid double-send on RPC lag)
      signerService._setTestOverrides({
        provider: {
          async getTransactionReceipt() {
            return null;
          },
          async getTransaction() {
            return null;
          },
        },
      });
      const freshMissing = await blockchainService.reconcilePendingTxReceipt(txHash, new Date());
      assert.equal(freshMissing.state, "pending");

      // 5. Missing receipt & mempool and older than stale threshold -> dropped
      const oldMissing = await blockchainService.reconcilePendingTxReceipt(
        txHash,
        new Date(Date.now() - 60 * 60 * 1000)
      );
      assert.equal(oldMissing.state, "dropped");
    });

    it("syncPendingTransactions reconciles mined pending hash without duplicate send and quarantines poison pills (H-16, H-17)", async () => {
      const prevContract = process.env.CONTRACT_ADDRESS;
      process.env.CONTRACT_ADDRESS = "0x74c9000000000000000000000000000000009f69";

      let lockAcquired = false;
      let lockReleased = false;
      redisService._setRedisClientForTest(
        {
          status: "ready",
          async set() {
            lockAcquired = true;
            return "OK";
          },
          async eval(script) {
            if (script.includes("del")) lockReleased = true;
            return 1;
          },
        },
        true
      );

      const minedHash = "0x" + "c".repeat(64);
      let broadcastCalled = false;
      signerService._setTestOverrides({
        provider: {
          async getBalance() {
            return ethers.parseEther("1.0");
          },
          async getTransactionReceipt(h) {
            if (h === minedHash) return { hash: minedHash, status: 1, logs: [] };
            return null;
          },
          async getTransaction() {
            return null;
          },
          async getTransactionCount() {
            broadcastCalled = true;
            return 1;
          },
        },
        wallet: {
          address: "0xF757C958c77d3143808ad5b4be7584ad8Bf68f83",
        },
      });

      const pendingAlreadyMinedTxn = {
        _id: new mongoose.Types.ObjectId(),
        organization: new mongoose.Types.ObjectId(),
        amount: 5000,
        status: "approved",
        blockchainPendingTxHash: minedHash,
        isBlockchainPending: true,
        isRecordedOnChain: false,
        submittedBy: { walletAddress: "0x1111111111111111111111111111111111111111" },
        saved: false,
        async save() {
          this.saved = true;
          return this;
        },
      };

      const poisonPillTxn = {
        _id: new mongoose.Types.ObjectId(),
        organization: new mongoose.Types.ObjectId(),
        amount: 5000,
        status: "approved",
        syncAttempts: syncWorker.MAX_SYNC_ATTEMPTS - 1,
        isRecordedOnChain: false,
        submittedBy: { walletAddress: null }, // Invalid/missing wallet -> poison pill
        saved: false,
        async save() {
          this.saved = true;
          return this;
        },
      };

      const origFind = Transaction.find;
      const OrgApplication = require("../src/models/OrgApplication");
      const origOrgAppFind = OrgApplication.find;
      OrgApplication.find = () => ({
        sort() {
          return this;
        },
        limit() {
          return Promise.resolve([]);
        },
      });
      let capturedQuery = null;
      Transaction.find = (q) => {
        capturedQuery = q;
        return {
          populate() {
            return this;
          },
          limit() {
            return this;
          },
          sort() {
            return Promise.resolve([pendingAlreadyMinedTxn, poisonPillTxn]);
          },
        };
      };

      try {
        const res = await syncWorker.syncPendingTransactions(null);
        assert.equal(lockAcquired, true);
        assert.equal(lockReleased, true);
        assert.equal(res.status, "completed");
        assert.equal(res.synced, 1);
        assert.equal(res.errors, 1);

        // H-16: Query excludes syncFailedPermanently and amount <= 0
        assert.deepEqual(capturedQuery.syncFailedPermanently, { $ne: true });
        assert.deepEqual(capturedQuery.amount, { $gt: 0 });

        // H-17: Pending hash reconciled without broadcasting a duplicate tx
        assert.equal(broadcastCalled, false);
        assert.equal(pendingAlreadyMinedTxn.isRecordedOnChain, true);
        assert.equal(pendingAlreadyMinedTxn.blockchainTxHash, minedHash);
        assert.equal(pendingAlreadyMinedTxn.isBlockchainPending, false);
        assert.equal(pendingAlreadyMinedTxn.blockchainPendingTxHash, undefined);

        // H-16: Poison pill reached MAX_SYNC_ATTEMPTS and is now quarantined
        assert.equal(poisonPillTxn.syncAttempts, syncWorker.MAX_SYNC_ATTEMPTS);
        assert.equal(poisonPillTxn.syncFailedPermanently, true);
        assert.match(poisonPillTxn.syncLastError, /valid linked wallet/i);
      } finally {
        Transaction.find = origFind;
        OrgApplication.find = origOrgAppFind;
        if (prevContract === undefined) delete process.env.CONTRACT_ADDRESS;
        else process.env.CONTRACT_ADDRESS = prevContract;
      }
    });
  });

  // ── HTTP Integration: M-14, M-15, M-12, H-01 (Approvals & Transactions) ───
  describe("HTTP Routes: Integer Boundary, Post-Commit Relay & Surfaced Errors (H-01, M-12, M-14, M-15)", () => {
    let server;
    let baseUrl;
    const originals = {};

    const orgId = new mongoose.Types.ObjectId();
    const treasuryAddr = "0x3333333333333333333333333333333333333333";
    const submitterWallet = ethers.Wallet.createRandom();
    const approverWallet = ethers.Wallet.createRandom();
    const submitterId = new mongoose.Types.ObjectId();
    const approverId = new mongoose.Types.ObjectId();
    const txId = new mongoose.Types.ObjectId();

    const makeUser = (u) => ({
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
    });

    const approverUser = makeUser({
      _id: approverId,
      email: "approver@org.ph",
      displayName: "Approver One",
      walletAddress: approverWallet.address.toLowerCase(),
      linkedWallets: [],
      isActive: true,
      isSuperAdmin: false,
      memberships: [{ organization: orgId, roleLevel: 1, isActive: true }],
    });

    const submitterUser = makeUser({
      _id: submitterId,
      email: "submitter@org.ph",
      displayName: "Submitter One",
      walletAddress: submitterWallet.address.toLowerCase(),
      linkedWallets: [],
      isActive: true,
      isSuperAdmin: false,
      memberships: [{ organization: orgId, roleLevel: 2, isActive: true }],
    });

    const mockOrg = {
      _id: orgId,
      name: "Treasury Org",
      isActive: true,
      highValueThreshold: 10000,
      requiredApprovals: 1,
      contractAddress: treasuryAddr,
      verification: { status: "verified" },
    };

    let activeTxn;
    let callOrder = [];
    let updatedFields = [];

    function resetTxn(overrides = {}) {
      callOrder = [];
      updatedFields = [];
      activeTxn = {
        _id: txId,
        organization: mockOrg,
        submittedBy: submitterId,
        type: "expense",
        amount: 25000,
        amountWei: "25000",
        description: "Server rack purchase",
        status: "pending_approval",
        approvalDeadline: Math.floor(Date.now() / 1000) + 3600,
        approvalCount: 0,
        approvals: [],
        executed: false,
        async save() {
          return this;
        },
        ...overrides,
      };
    }

    function tokenFor(u) {
      return jwt.sign(
        { sub: u._id.toString(), wallet: u.walletAddress, iss: "chainbudget-api" },
        process.env.JWT_SECRET,
        { algorithm: "HS256", expiresIn: "1h" }
      );
    }

    async function reqHttp(method, urlPath, { token, csrf, body } = {}) {
      return new Promise((resolve, reject) => {
        const u = new URL(urlPath, baseUrl);
        const payload = body !== undefined ? JSON.stringify(body) : null;
        const headers = {};
        if (token) headers.Authorization = `Bearer ${token}`;
        if (csrf) headers["X-CSRF-Token"] = csrf;
        if (payload !== null) {
          headers["Content-Type"] = "application/json";
          headers["Content-Length"] = Buffer.byteLength(payload);
        }
        const req = http.request(
          { hostname: u.hostname, port: u.port, path: u.pathname + u.search, method, headers },
          (res) => {
            let data = "";
            res.on("data", (c) => (data += c));
            res.on("end", () => {
              let json = null;
              try {
                json = JSON.parse(data);
              } catch {}
              resolve({ status: res.statusCode, json, raw: data });
            });
          }
        );
        req.on("error", reject);
        if (payload !== null) req.write(payload);
        req.end();
      });
    }

    before(async () => {
      originals.UserFindById = User.findById;
      originals.UserFind = User.find;
      originals.OrgFindById = Organization.findById;
      originals.TxFindById = Transaction.findById;
      originals.TxFindByIdAndUpdate = Transaction.findByIdAndUpdate;
      originals.ApprovalFindOne = Approval.findOne;
      originals.ApprovalCreate = Approval.create;
      originals.ApprovalCount = Approval.countDocuments;
      originals.ApprovalFind = Approval.find;
      originals.AuditCreate = AuditLog.create;
      originals.AuditUpdate = AuditLog.findByIdAndUpdate;
      originals.NotifCreate = Notification.create;
      originals.StartSession = mongoose.startSession;

      const userMap = new Map([
        [approverId.toString(), approverUser],
        [submitterId.toString(), submitterUser],
      ]);

      User.findById = (id) => {
        const u = userMap.get(String(id)) || null;
        const q = Promise.resolve(u);
        q.select = () => q;
        q.lean = () => Promise.resolve(u);
        return q;
      };
      User.find = () => {
        const q = Promise.resolve([]);
        q.select = () => q;
        q.lean = () => Promise.resolve([]);
        return q;
      };
      Organization.findById = (id) => {
        const o = String(id) === orgId.toString() ? mockOrg : null;
        const q = Promise.resolve(o);
        q.select = () => q;
        q.lean = () => Promise.resolve(o);
        return q;
      };
      Transaction.findById = () => {
        const q = Promise.resolve(activeTxn);
        q.populate = () => q;
        q.session = () => q;
        return q;
      };
      Transaction.findByIdAndUpdate = async (id, patch) => {
        updatedFields.push({ id: String(id), patch });
        return activeTxn;
      };
      Approval.findOne = () => ({
        session: () => Promise.resolve(null),
      });
      let createdSig = null;
      Approval.create = async (docs) => {
        createdSig = docs[0].digitalSignature;
        return [{ _id: new mongoose.Types.ObjectId(), ...docs[0] }];
      };
      Approval.countDocuments = () => ({
        session: () => Promise.resolve(1),
      });
      Approval.find = () => ({
        session: () => Promise.resolve([{ digitalSignature: createdSig }]),
      });
      AuditLog.create = async (docs) => {
        const arr = Array.isArray(docs) ? docs : [docs];
        return arr.map((d) => ({ _id: new mongoose.Types.ObjectId(), ...d }));
      };
      AuditLog.findByIdAndUpdate = async () => ({});
      Notification.create = async (doc) => ({ _id: new mongoose.Types.ObjectId(), createdAt: new Date(), ...doc });
      mongoose.startSession = async () => ({
        startTransaction() {},
        async commitTransaction() {
          callOrder.push("commitTransaction");
        },
        async abortTransaction() {
          callOrder.push("abortTransaction");
        },
        endSession() {},
      });

      const app = express();
      app.use(express.json());
      app.use("/api", csrfProtection);
      app.use("/api/transactions", transactionsRouter);
      app.use("/api/approvals", approvalsRouter);

      await new Promise((resolve) => {
        server = app.listen(0, "127.0.0.1", () => {
          baseUrl = `http://127.0.0.1:${server.address().port}`;
          resolve();
        });
      });
    });

    after(async () => {
      User.findById = originals.UserFindById;
      User.find = originals.UserFind;
      Organization.findById = originals.OrgFindById;
      Transaction.findById = originals.TxFindById;
      Transaction.findByIdAndUpdate = originals.TxFindByIdAndUpdate;
      Approval.findOne = originals.ApprovalFindOne;
      Approval.create = originals.ApprovalCreate;
      Approval.countDocuments = originals.ApprovalCount;
      Approval.find = originals.ApprovalFind;
      AuditLog.create = originals.AuditCreate;
      AuditLog.findByIdAndUpdate = originals.AuditUpdate;
      Notification.create = originals.NotifCreate;
      mongoose.startSession = originals.StartSession;
      if (server) await new Promise((resolve) => server.close(resolve));
    });

    it("M-14: POST /api/transactions rejects fractional decimal amounts with 400", async () => {
      const res = await reqHttp("POST", "/api/transactions", {
        token: tokenFor(approverUser),
        csrf: generateCSRFToken(),
        body: {
          organizationId: orgId.toString(),
          type: "expense",
          amount: 123.45,
          description: "Fractional amount should be rejected",
        },
      });
      assert.equal(res.status, 400);
      assert.match(res.json.error, /integer/i);
    });

    it("M-15: POST /api/approvals/:txId rejects when submitter has no linked wallet (400)", async () => {
      resetTxn();
      const prevWallet = submitterUser.walletAddress;
      submitterUser.walletAddress = null;
      try {
        const res = await reqHttp("POST", `/api/approvals/${txId}`, {
          token: tokenFor(approverUser),
          csrf: generateCSRFToken(),
          body: {
            action: "approved",
            organizationId: orgId.toString(),
            signature: "0xdeadbeef",
          },
        });
        assert.equal(res.status, 400);
        assert.match(res.json.error, /submitter must have a valid linked wallet/i);
      } finally {
        submitterUser.walletAddress = prevWallet;
      }
    });

    it("M-12 & H-01: commits MongoDB BEFORE relaying on-chain and returns 502 with relayerError when relayer fails", async () => {
      resetTxn();
      const { domain, types, message } = buildApprovalTypedData({
        chainId: signerService.getChainId(),
        verifyingContract: treasuryAddr,
        action: "approved",
        txId: txId.toString(),
        amount: activeTxn.amount,
        amountWei: activeTxn.amountWei,
        description: activeTxn.description,
        to: submitterWallet.address,
        deadline: activeTxn.approvalDeadline,
      });
      const sig = await approverWallet.signTypedData(domain, types, message);

      approvalsRouter._setRelayerExecutor(async (payload) => {
        callOrder.push("relayTreasuryExecution");
        assert.equal(payload.deadline, activeTxn.approvalDeadline);
        assert.equal(payload.toAddress, ethers.getAddress(submitterWallet.address));
        throw new Error("Treasury: Insufficient vault balance");
      });

      const res = await reqHttp("POST", `/api/approvals/${txId}`, {
        token: tokenFor(approverUser),
        csrf: generateCSRFToken(),
        body: {
          action: "approved",
          organizationId: orgId.toString(),
          signature: sig,
        },
      });

      assert.deepEqual(callOrder, ["commitTransaction", "relayTreasuryExecution"]);
      assert.equal(res.status, 502);
      assert.equal(res.json.relayerStatus, "failed");
      assert.match(res.json.relayerError, /Insufficient vault balance/i);
      assert.ok(updatedFields.some((u) => u.patch.syncLastError));
    });

    it("M-12 & H-01: executes post-commit relayer cleanly and persists pending hash + final hash on success", async () => {
      resetTxn();
      const { domain, types, message } = buildApprovalTypedData({
        chainId: signerService.getChainId(),
        verifyingContract: treasuryAddr,
        action: "approved",
        txId: txId.toString(),
        amount: activeTxn.amount,
        amountWei: activeTxn.amountWei,
        description: activeTxn.description,
        to: submitterWallet.address,
        deadline: activeTxn.approvalDeadline,
      });
      const sig = await approverWallet.signTypedData(domain, types, message);

      const relayedHash = "0x" + "f".repeat(64);
      approvalsRouter._setRelayerExecutor(async ({ onBroadcast }) => {
        callOrder.push("relayTreasuryExecution");
        if (onBroadcast) await onBroadcast({ hash: relayedHash });
        return { blockchainTxHash: relayedHash };
      });

      const res = await reqHttp("POST", `/api/approvals/${txId}`, {
        token: tokenFor(approverUser),
        csrf: generateCSRFToken(),
        body: {
          action: "approved",
          organizationId: orgId.toString(),
          signature: sig,
        },
      });

      assert.deepEqual(callOrder, ["commitTransaction", "relayTreasuryExecution"]);
      assert.equal(res.status, 200);
      assert.equal(res.json.relayerStatus, "executed");
      assert.equal(res.json.blockchainTxHash, relayedHash);
      assert.equal(res.json.transaction.executed, true);
      assert.ok(
        updatedFields.some((u) => u.patch.blockchainPendingTxHash === relayedHash),
        "Pending tx hash must be persisted via onBroadcast before final confirmation"
      );
    });

    it("H-02: blocks expired 'approved' votes with 400 while allowing signed 'rejected' dismissal of expired items", async () => {
      resetTxn();
      activeTxn.approvalDeadline = Math.floor(Date.now() / 1000) - 3600; // expired 1 hour ago

      const expiredApproveTyped = buildApprovalTypedData({
        chainId: signerService.getChainId(),
        verifyingContract: treasuryAddr,
        action: "approved",
        txId: txId.toString(),
        amount: activeTxn.amount,
        amountWei: activeTxn.amountWei,
        description: activeTxn.description,
        to: submitterWallet.address,
        deadline: activeTxn.approvalDeadline,
      });
      const approveSig = await approverWallet.signTypedData(
        expiredApproveTyped.domain,
        expiredApproveTyped.types,
        expiredApproveTyped.message
      );

      const resApprove = await reqHttp("POST", `/api/approvals/${txId}`, {
        token: tokenFor(approverUser),
        csrf: generateCSRFToken(),
        body: {
          action: "approved",
          organizationId: orgId.toString(),
          signature: approveSig,
        },
      });
      assert.equal(resApprove.status, 400);
      assert.match(resApprove.json.error, /expired/i);

      const expiredRejectTyped = buildApprovalTypedData({
        chainId: signerService.getChainId(),
        verifyingContract: treasuryAddr,
        action: "rejected",
        txId: txId.toString(),
        amount: activeTxn.amount,
        amountWei: activeTxn.amountWei,
        description: activeTxn.description,
        to: submitterWallet.address,
        deadline: activeTxn.approvalDeadline,
      });
      const rejectSig = await approverWallet.signTypedData(
        expiredRejectTyped.domain,
        expiredRejectTyped.types,
        expiredRejectTyped.message
      );

      const resReject = await reqHttp("POST", `/api/approvals/${txId}`, {
        token: tokenFor(approverUser),
        csrf: generateCSRFToken(),
        body: {
          action: "rejected",
          organizationId: orgId.toString(),
          signature: rejectSig,
        },
      });
      assert.equal(resReject.status, 200);
      assert.equal(resReject.json.expiredDismissal, true);
      assert.equal(resReject.json.transaction.status, "rejected");
      assert.equal(resReject.json.relayerStatus, "not_applicable");
    });
  });
});
