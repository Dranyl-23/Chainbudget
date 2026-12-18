"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const jwt = require("jsonwebtoken");

// Configure deterministic test secrets before requiring modules
process.env.JWT_SECRET = process.env.JWT_SECRET || "phase7-test-jwt-secret-32chars-min!!";
process.env.CSRF_SECRET = process.env.CSRF_SECRET || "phase7-test-csrf-secret-32chars-min!!";
process.env.ENCRYPTION_SECRET =
  process.env.ENCRYPTION_SECRET || "phase7-test-encryption-secret-32chars!!";

const security = require("../src/middleware/security");
const authMiddleware = require("../src/middleware/auth");
const { mongoSanitizeMiddleware } = require("../src/middleware/sanitize");
const { createSocketSession } = require("../src/utils/socketRoomManager");
const walletCrypto = require("../src/utils/crypto");
const documentVault = require("../src/utils/documentVault");
const notificationQueue = require("../src/services/notificationQueue");
const { NotificationQueue } = notificationQueue;
const sbtMinter = require("../src/utils/sbtMinter");
const uploadRoutes = require("../src/routes/upload");
const usersRoutes = require("../src/routes/users");
const orgRequirements = require("../src/config/orgVerificationRequirements");
const { RETENTION_POLICY } = require("../src/config/retention");
const Notification = require("../src/models/Notification");
const Feedback = require("../src/models/Feedback");
const ChatMessage = require("../src/models/ChatMessage");
const AuditLog = require("../src/models/AuditLog");
const Transaction = require("../src/models/Transaction");
const User = require("../src/models/User");
const { purgeExpiredAuditIps } = require("../scripts/purgeExpiredAuditIps");

describe("Phase 7: Platform, CI, and Hygiene Hardening", () => {
  // ── L-02: optionalAuthenticate ──────────────────────────────────────────────
  describe("L-02: optionalAuthenticate proceeds as guest on bad token without 401", () => {
    it("calls next() once and does not send 401 when given an invalid JWT", async () => {
      const origFetch = global.fetch;
      global.fetch = async () => ({ ok: false, status: 401, json: async () => ({}) });
      try {
        const req = {
          headers: { authorization: "Bearer not.a.validjwt" },
        };
        let statusCalled = false;
        let nextCalls = 0;
        const res = {
          status: () => {
            statusCalled = true;
            return res;
          },
          json: () => res,
        };

        await authMiddleware.optionalAuthenticate(req, res, () => {
          nextCalls++;
        });

        assert.equal(statusCalled, false, "Must NOT send 401 response");
        assert.equal(nextCalls, 1, "Must call next() exactly once");
        assert.equal(req.user, undefined, "Must leave req.user unset for guest");
      } finally {
        global.fetch = origFetch;
      }
    });

    it("attaches active user when valid internal HS256 JWT is supplied", async () => {
      const fakeUser = { _id: "u-opt-1", isActive: true };
      const origFindById = User.findById;
      User.findById = async () => fakeUser;
      try {
        const token = jwt.sign({ sub: "u-opt-1" }, process.env.JWT_SECRET, {
          algorithm: "HS256",
          expiresIn: "5m",
        });
        const req = { headers: { authorization: `Bearer ${token}` } };
        let nextCalls = 0;
        const res = { status: () => res, json: () => res };

        await authMiddleware.optionalAuthenticate(req, res, () => {
          nextCalls++;
        });

        assert.equal(nextCalls, 1);
        assert.equal(req.user, fakeUser);
      } finally {
        User.findById = origFindById;
      }
    });

    it("attaches active user when valid opaque Asgardeo token resolves via UserInfo (for Link Wallet nonce)", async () => {
      const fakeUser = { _id: "u-asg-1", asgardeoId: "asg-sub-123", isActive: true };
      const origFindOne = User.findOne;
      const origFetch = global.fetch;
      User.findOne = async (q) => (q && q.asgardeoId === "asg-sub-123" ? fakeUser : null);
      global.fetch = async (url) => {
        if (String(url).includes("/oauth2/userinfo")) {
          return { ok: true, json: async () => ({ sub: "asg-sub-123" }) };
        }
        return { ok: false, status: 404, json: async () => ({}) };
      };
      try {
        const req = { headers: { authorization: "Bearer opaque-asgardeo-uuid-token" } };
        let nextCalls = 0;
        const res = { status: () => res, json: () => res };

        await authMiddleware.optionalAuthenticate(req, res, () => {
          nextCalls++;
        });

        assert.equal(nextCalls, 1);
        assert.equal(req.user, fakeUser);
        assert.equal(req.auth._source, "asgardeo");
      } finally {
        authMiddleware.clearUserInfoCache();
        User.findOne = origFindOne;
        global.fetch = origFetch;
      }
    });

    it("caches verified Asgardeo UserInfo responses, deduplicates parallel lookups, skips 401s, and supports invalidation", async () => {
      const checkJwt = authMiddleware.authenticate[0];
      const origFetch = global.fetch;
      authMiddleware.clearUserInfoCache();

      let validFetchCalls = 0;
      let rejectedFetchCalls = 0;
      const validToken = "opaque-asgardeo-cached-token-001";
      const badToken = "opaque-asgardeo-rejected-token-401";

      global.fetch = async (url, opts) => {
        if (!String(url).includes("/oauth2/userinfo")) {
          return { ok: false, status: 404, json: async () => ({}) };
        }
        const authz = opts?.headers?.Authorization || "";
        if (authz === `Bearer ${validToken}`) {
          validFetchCalls++;
          // Simulate brief IdP latency so concurrent requests collide in-flight
          await new Promise((resolve) => setTimeout(resolve, 25));
          return {
            ok: true,
            status: 200,
            json: async () => ({ sub: "asg-sub-cached-99", email: "cached@example.com" }),
          };
        }
        rejectedFetchCalls++;
        return { ok: false, status: 401, json: async () => ({ error: "invalid_token" }) };
      };

      const runCheckJwt = (token) =>
        new Promise((resolve) => {
          const req = { headers: { authorization: `Bearer ${token}` } };
          let statusCode = 200;
          let body = null;
          let nextCalled = false;
          const res = {
            status(code) {
              statusCode = code;
              return this;
            },
            json(payload) {
              body = payload;
              resolve({ statusCode, body, nextCalled, req });
              return this;
            },
          };
          checkJwt(req, res, () => {
            nextCalled = true;
            resolve({ statusCode, body, nextCalled, req });
          });
        });

      try {
        // 1. Parallel calls must deduplicate into a single outbound UserInfo call
        const [r1, r2] = await Promise.all([runCheckJwt(validToken), runCheckJwt(validToken)]);
        assert.equal(r1.nextCalled, true);
        assert.equal(r2.nextCalled, true);
        assert.equal(r1.req.auth.sub, "asg-sub-cached-99");
        assert.equal(r2.req.auth.sub, "asg-sub-cached-99");
        assert.equal(r1.req.auth._source, "asgardeo");
        assert.equal(validFetchCalls, 1, "Concurrent calls should share one in-flight UserInfo fetch");

        // 2. Subsequent call within TTL must hit L1 cache (still 1 fetch)
        const r3 = await runCheckJwt(validToken);
        assert.equal(r3.nextCalled, true);
        assert.equal(r3.req.auth.sub, "asg-sub-cached-99");
        assert.equal(validFetchCalls, 1, "Cached UserInfo should avoid a second IdP call");

        // 3. Explicit token invalidation forces a fresh lookup
        await authMiddleware.invalidateUserInfoToken(validToken);
        const r4 = await runCheckJwt(validToken);
        assert.equal(r4.nextCalled, true);
        assert.equal(validFetchCalls, 2, "Invalidated token must re-fetch from UserInfo");

        // 4. Failed (401) lookups must never be cached
        const bad1 = await runCheckJwt(badToken);
        const bad2 = await runCheckJwt(badToken);
        assert.equal(bad1.statusCode, 401);
        assert.equal(bad2.statusCode, 401);
        assert.equal(rejectedFetchCalls, 2, "401 UserInfo responses must not be cached");
      } finally {
        authMiddleware.clearUserInfoCache();
        global.fetch = origFetch;
      }
    });
  });

  // ── L-03: verifyAsgardeoJWT audience check ──────────────────────────────────
  describe("L-03: verifyAsgardeoJWT enforces ASGARDEO_CLIENT_ID audience", () => {
    it("fails closed when ASGARDEO_CLIENT_ID is unset", async () => {
      const prevClientId = process.env.ASGARDEO_CLIENT_ID;
      delete process.env.ASGARDEO_CLIENT_ID;
      try {
        const authSrc = fs.readFileSync(
          path.resolve(__dirname, "../src/middleware/auth.js"),
          "utf8"
        );
        assert.ok(
          authSrc.includes("if (!clientId)") && authSrc.includes("audience: clientId"),
          "verifyAsgardeoJWT must reject tokens when ASGARDEO_CLIENT_ID is unset and always enforce audience"
        );
      } finally {
        if (prevClientId !== undefined) process.env.ASGARDEO_CLIENT_ID = prevClientId;
      }
    });
  });

  // ── L-04: Dedicated rate limiters ───────────────────────────────────────────
  describe("L-04: Rate limiters on AI, upload, feedback, key challenge, and mint-sbt", () => {
    it("exports all Phase 7 rate limiters and wires them into routes", () => {
      assert.equal(typeof security.aiRateLimiter, "function");
      assert.equal(typeof security.uploadRateLimiter, "function");
      assert.equal(typeof security.feedbackRateLimiter, "function");
      assert.equal(typeof security.keyChallengeRateLimiter, "function");
      assert.equal(typeof security.mintSbtRateLimiter, "function");

      const aiSrc = fs.readFileSync(path.resolve(__dirname, "../src/routes/ai.js"), "utf8");
      const uploadSrc = fs.readFileSync(path.resolve(__dirname, "../src/routes/upload.js"), "utf8");
      const feedbackSrc = fs.readFileSync(
        path.resolve(__dirname, "../src/routes/feedback.js"),
        "utf8"
      );
      const authSrc = fs.readFileSync(path.resolve(__dirname, "../src/routes/auth.js"), "utf8");

      assert.ok(aiSrc.includes("aiRateLimiter"), "ai.js must wire aiRateLimiter");
      assert.ok(uploadSrc.includes("uploadRateLimiter"), "upload.js must wire uploadRateLimiter");
      assert.ok(
        feedbackSrc.includes("feedbackRateLimiter"),
        "feedback.js must wire feedbackRateLimiter"
      );
      assert.ok(
        authSrc.includes("keyChallengeRateLimiter"),
        "auth.js must wire keyChallengeRateLimiter on /keys/challenge"
      );
      assert.ok(
        authSrc.includes("mintSbtRateLimiter"),
        "auth.js must wire mintSbtRateLimiter on /mint-sbt"
      );
    });
  });

  // ── L-08: Remove OTP logging & fail closed ──────────────────────────────────
  describe("L-08: OTP never logged and fails closed when NODE_ENV is unset", () => {
    it("removes dev OTP console logging and fails closed with 502 on SMTP failure", () => {
      const src = fs.readFileSync(
        path.resolve(__dirname, "../src/routes/orgApplications.js"),
        "utf8"
      );
      assert.ok(!src.includes("DEV ONLY — email code"), "Raw OTP log line must be removed");
      assert.ok(!src.includes("${code}"), "OTP variable must never be interpolated in logs");
      assert.ok(
        src.includes("if (!sent)") && src.includes("res.status(502)"),
        "Failed SMTP delivery must fail closed with 502 regardless of NODE_ENV"
      );
    });
  });

  // ── L-09: Avatar URL allow-list & reject SVG ────────────────────────────────
  describe("L-09: Avatar URL allow-list rejects SVG and untrusted hosts", () => {
    it("allows empty string, raster data URIs, signed /uploads/ paths, and allow-listed HTTPS hosts", () => {
      const { isAllowedAvatarUrl } = usersRoutes;
      assert.equal(isAllowedAvatarUrl(""), true);
      assert.equal(isAllowedAvatarUrl("/uploads/avatar_123.png?exp=9999999999&sig=abcd"), true);
      assert.equal(isAllowedAvatarUrl("data:image/png;base64,iVBORw0KGgo="), true);
      assert.equal(isAllowedAvatarUrl("data:image/jpeg;base64,/9j/4AAQ"), true);
      assert.equal(isAllowedAvatarUrl("data:image/webp;base64,UklGRg=="), true);
      assert.equal(isAllowedAvatarUrl("https://gateway.pinata.cloud/ipfs/QmHash123"), true);
      assert.equal(isAllowedAvatarUrl("https://lh3.googleusercontent.com/a/user-photo"), true);
      assert.equal(isAllowedAvatarUrl("https://ipfs.io/ipfs/QmHash123"), true);
    });

    it("rejects SVG data URIs, http://, arbitrary https hosts, javascript:, and path traversal", () => {
      const { isAllowedAvatarUrl } = usersRoutes;
      assert.equal(isAllowedAvatarUrl("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="), false);
      assert.equal(isAllowedAvatarUrl("data:image/svg+xml,<svg onload=alert(1)>"), false);
      assert.equal(isAllowedAvatarUrl("http://gateway.pinata.cloud/ipfs/QmHash"), false);
      assert.equal(isAllowedAvatarUrl("https://evil.attacker.example/tracker.png"), false);
      assert.equal(isAllowedAvatarUrl("javascript:alert(1)"), false);
      assert.equal(isAllowedAvatarUrl("/uploads/../../etc/passwd"), false);
      assert.equal(isAllowedAvatarUrl("https://user:pass@gateway.pinata.cloud/ipfs/Qm"), false);
    });
  });

  // ── L-10 & M-06: Legacy org creation disabled by default + logo MIME filter ─
  describe("L-10 & M-06: Legacy org create disabled by default & logo magic-byte validation", () => {
    it("disables POST /api/organizations by default unless ALLOW_LEGACY_ORG_CREATE=true", () => {
      const src = fs.readFileSync(
        path.resolve(__dirname, "../src/routes/organizations.js"),
        "utf8"
      );
      assert.ok(
        src.includes('process.env.ALLOW_LEGACY_ORG_CREATE !== "true"'),
        "Legacy org creation must be disabled by default"
      );
      assert.ok(src.includes("logoFileFilter"), "organizations.js must configure multer fileFilter");
      assert.ok(src.includes("sniffMime(req.file.buffer)"), "organizations.js must sniff logo magic bytes");
    });
  });

  // ── M-05: Signed upload URLs & per-user quota ───────────────────────────────
  describe("M-05: Private signed upload URLs and per-user upload quota", () => {
    it("signs and verifies upload filenames and rejects tampered/expired/traversal inputs", () => {
      const nowSec = 1_800_000_000;
      const signed = uploadRoutes.signUploadFilename("receipt_01.png", 300, nowSec);

      assert.equal(
        uploadRoutes.verifyUploadSignature("receipt_01.png", signed.exp, signed.sig, nowSec + 10),
        true
      );
      // Expired
      assert.equal(
        uploadRoutes.verifyUploadSignature("receipt_01.png", signed.exp, signed.sig, nowSec + 400),
        false
      );
      // Wrong filename
      assert.equal(
        uploadRoutes.verifyUploadSignature("other.png", signed.exp, signed.sig, nowSec + 10),
        false
      );
      // Path traversal
      assert.equal(
        uploadRoutes.verifyUploadSignature("../receipt_01.png", signed.exp, signed.sig, nowSec + 10),
        false
      );
    });

    it("returns 403 from signed uploads handler when signature is missing or invalid", () => {
      const handler = uploadRoutes.createSignedUploadsHandler();
      let statusCode = null;
      const res = {
        status: (code) => {
          statusCode = code;
          return res;
        },
        json: () => res,
      };
      handler({ path: "/sample.png", query: {} }, res);
      assert.equal(statusCode, 403);

      const indexSrc = fs.readFileSync(path.resolve(__dirname, "../src/index.js"), "utf8");
      assert.ok(
        indexSrc.includes("uploadRoutes.createSignedUploadsHandler()"),
        "index.js must serve /uploads via signed handler instead of public express.static"
      );
      assert.ok(
        !indexSrc.includes('app.use("/uploads", express.static'),
        "Public express.static on /uploads must be removed"
      );
    });

    it("enforces per-user rolling file count and byte quotas", () => {
      const prevFiles = process.env.UPLOAD_QUOTA_MAX_FILES;
      const prevBytes = process.env.UPLOAD_QUOTA_MAX_BYTES;
      process.env.UPLOAD_QUOTA_MAX_FILES = "2";
      process.env.UPLOAD_QUOTA_MAX_BYTES = "1000";
      uploadRoutes.resetUploadQuotaStore();

      try {
        const t0 = 1_700_000_000_000;
        const r1 = uploadRoutes.checkAndRecordUploadQuota("quota-user-1", 400, t0);
        assert.equal(r1.allowed, true);
        const r2 = uploadRoutes.checkAndRecordUploadQuota("quota-user-1", 400, t0 + 1000);
        assert.equal(r2.allowed, true);
        // 3rd file exceeds maxFiles=2
        const r3 = uploadRoutes.checkAndRecordUploadQuota("quota-user-1", 100, t0 + 2000);
        assert.equal(r3.allowed, false);

        // Byte limit test on another user
        const b1 = uploadRoutes.checkAndRecordUploadQuota("quota-user-2", 900, t0);
        assert.equal(b1.allowed, true);
        const b2 = uploadRoutes.checkAndRecordUploadQuota("quota-user-2", 200, t0 + 1000);
        assert.equal(b2.allowed, false);
      } finally {
        uploadRoutes.resetUploadQuotaStore();
        if (prevFiles !== undefined) process.env.UPLOAD_QUOTA_MAX_FILES = prevFiles;
        else delete process.env.UPLOAD_QUOTA_MAX_FILES;
        if (prevBytes !== undefined) process.env.UPLOAD_QUOTA_MAX_BYTES = prevBytes;
        else delete process.env.UPLOAD_QUOTA_MAX_BYTES;
      }
    });
  });

  // ── L-11: Express 5 req.query sanitizer ─────────────────────────────────────
  describe("L-11: Express 5 getter-backed req.query sanitizer persists sanitized query", () => {
    it("shadows prototype req.query getter so subsequent reads stay sanitized", () => {
      const proto = {
        get query() {
          // Express 5 re-parses query string on every access
          return {
            status: "approved",
            $where: "this.amount > 0",
            nested: { $gt: 0, "a.b": "evil", safe: "ok" },
          };
        },
      };
      const req = Object.create(proto);
      req.body = { $set: { isSuperAdmin: true }, "org.id": "x", amount: 500 };
      req.params = { id: "123", $ne: "bad" };

      let nextCalled = false;
      mongoSanitizeMiddleware(req, {}, () => {
        nextCalled = true;
      });

      assert.equal(nextCalled, true);
      // Read req.query TWICE to ensure getter was shadowed with sanitized value
      assert.equal(req.query.$where, undefined);
      assert.equal(req.query.nested.$gt, undefined);
      assert.equal(req.query.nested["a.b"], undefined);
      assert.equal(req.query.nested.safe, "ok");
      assert.equal(req.query.status, "approved");

      assert.equal(req.body.$set, undefined);
      assert.equal(req.body["org.id"], undefined);
      assert.equal(req.body.amount, 500);
      assert.equal(req.params.$ne, undefined);
      assert.equal(req.params.id, "123");
    });
  });

  // ── L-12: Socket room cleanup on rebind ─────────────────────────────────────
  describe("L-12: Socket re-authentication leaves previous user and org rooms", () => {
    it("vacates old user:* and org:* rooms and cleans presence on rebind", async () => {
      const joinedRooms = new Set();
      const leftEvents = [];
      const removedPresence = [];
      const broadcasted = [];

      const socket = {
        id: "sock-1",
        join: (room) => joinedRooms.add(room),
        leave: (room) => {
          joinedRooms.delete(room);
          leftEvents.push(room);
        },
        emit: () => {},
      };

      const usersDb = {
        userA: {
          _id: "mongoA",
          memberships: [
            { organization: "org-1", isActive: true },
            { organization: "org-2", isActive: true },
          ],
        },
        userB: {
          _id: "mongoB",
          memberships: [{ organization: "org-3", isActive: true }],
        },
      };

      const MockUser = {
        findById: (id) => ({
          select: () => ({ lean: async () => usersDb[id] || null }),
        }),
        findOne: ({ asgardeoId }) => ({
          select: () => ({ lean: async () => usersDb[asgardeoId] || null }),
        }),
      };

      const redisService = {
        addOrgOnlineUser: async () => {},
        removeOrgOnlineUser: async (orgId, uid) => removedPresence.push({ orgId, uid }),
      };

      const userActiveSockets = new Map();
      const session = createSocketSession({
        socket,
        User: MockUser,
        redisService,
        userActiveSockets,
        broadcastOrgOnline: async (orgId) => broadcasted.push(orgId),
      });

      // First bind as userA
      await session.bindUserToSocket("userA", "chainbudget");
      assert.ok(joinedRooms.has("user:userA"));
      assert.ok(joinedRooms.has("user:mongoA"));
      assert.ok(joinedRooms.has("org:org-1"));
      assert.ok(joinedRooms.has("org:org-2"));

      // Re-authenticate same socket as userB
      await session.bindUserToSocket("userB", "chainbudget");

      assert.equal(joinedRooms.has("user:userA"), false, "Must leave old user:userA room");
      assert.equal(joinedRooms.has("user:mongoA"), false, "Must leave old user:mongoA room");
      assert.equal(joinedRooms.has("org:org-1"), false, "Must leave old org:org-1 room");
      assert.equal(joinedRooms.has("org:org-2"), false, "Must leave old org:org-2 room");
      assert.equal(userActiveSockets.has("mongoA"), false, "Must remove old user from active sockets");
      assert.equal(removedPresence.length, 2, "Must remove old user presence from both old orgs");

      assert.ok(joinedRooms.has("user:mongoB"));
      assert.ok(joinedRooms.has("org:org-3"));
      assert.equal(session.getMongoUserId(), "mongoB");
    });
  });

  // ── L-21: Salted HKDF, 16-byte tag enforcement, retired CBC ─────────────────
  describe("L-21: Salted HKDF, 16-byte GCM tag enforcement, and documentVault hardening", () => {
    it("documentVault uses non-empty HKDF salt and rejects truncated 12-byte auth tags", () => {
      const vaultSrc = fs.readFileSync(
        path.resolve(__dirname, "../src/utils/documentVault.js"),
        "utf8"
      );
      assert.ok(!vaultSrc.includes("Buffer.alloc(0)"), "documentVault must use non-empty HKDF salt");

      const blob = documentVault.encryptBuffer(Buffer.from("sensitive-kyc-doc"), "app-777");
      assert.equal(Buffer.from(blob.authTag, "hex").length, 16);
      assert.equal(
        documentVault.decryptBuffer(blob, "app-777").toString("utf8"),
        "sensitive-kyc-doc"
      );

      // Truncated auth tag must throw
      assert.throws(
        () =>
          documentVault.decryptBuffer(
            { ...blob, authTag: blob.authTag.slice(0, 24) },
            "app-777"
          ),
        /authentication tag must be 16 bytes/i
      );
    });

    it("wallet crypto emits v3 with per-record salt and rejects retired CBC by default", () => {
      const c1 = walletCrypto.encrypt("secret-1");
      const c2 = walletCrypto.encrypt("secret-1");
      assert.ok(c1.startsWith("v3:"));
      assert.notEqual(c1.split(":")[1], c2.split(":")[1], "Each v3 ciphertext must have a unique salt");

      const legacyIv = crypto.randomBytes(16).toString("hex");
      assert.throws(
        () => walletCrypto.decrypt(`${legacyIv}:deadbeef`),
        /retired/i
      );
    });
  });

  // ── L-22: Idempotent notification queue retries ─────────────────────────────
  describe("L-22: Notification queue performs idempotent per-recipient retries", () => {
    it("retries only failed recipients without duplicating already-succeeded deliveries", async () => {
      const queue = new NotificationQueue(2, { maxRetries: 3, retryBaseMs: 5 });
      const deliveryCounts = { r1: 0, r2: 0, r3: 0 };
      let r2ShouldFail = true;

      const completed = new Promise((resolve, reject) => {
        // NotificationQueue unrefs retry timers for graceful shutdown; hold a ref'd guard timer
        // in this test so the Node event loop waits for the 10ms retry deterministically in CI.
        const guardTimer = setTimeout(
          () => reject(new Error("NotificationQueue retry timed out")),
          5000
        );
        queue.once("job_completed", (info) => {
          clearTimeout(guardTimer);
          resolve(info);
        });
        queue.once("job_failed", (info) => {
          clearTimeout(guardTimer);
          reject(new Error(info.error));
        });
      });

      queue.enqueueForRecipients(
        "batch_test",
        ["r1", "r2", "r3"],
        async (recipient) => {
          if (recipient === "r2" && r2ShouldFail) {
            r2ShouldFail = false;
            throw new Error("Transient push gateway 503");
          }
          deliveryCounts[recipient]++;
        },
        { idempotencyKey: "batch-unique-1" }
      );

      // Duplicate idempotencyKey enqueue must be ignored
      const dupPromise = new Promise((resolve) => queue.once("job_deduplicated", resolve));
      queue.enqueueForRecipients("batch_test", ["r1"], async () => {}, {
        idempotencyKey: "batch-unique-1",
      });
      await dupPromise;

      const result = await completed;
      assert.equal(result.attempts, 2);
      assert.deepEqual(deliveryCounts, { r1: 1, r2: 1, r3: 1 });
    });
  });

  // ── L-23: sbtMinter persisted failure & retry ───────────────────────────────
  describe("L-23: sbtMinter persists failed mint attempts and retries them", () => {
    it("persists sbtStatus=failed with error and retries to sbtStatus=minted", async () => {
      const storedUser = {
        _id: "user-sbt-1",
        isActive: true,
        walletAddress: "0x1111111111111111111111111111111111111111",
        memberships: [
          {
            organization: "org-sbt-1",
            isActive: true,
            hasSBT: false,
            sbtStatus: "none",
            sbtAttempts: 0,
            sbtLastError: "",
          },
        ],
      };

      const MockUserModel = {
        updateOne: async (filter, update) => {
          const m = storedUser.memberships.find(
            (entry) => String(entry.organization) === String(filter["memberships.organization"])
          );
          if (!m) return;
          if (update.$set) {
            for (const [k, v] of Object.entries(update.$set)) {
              const field = k.replace("memberships.$.", "");
              m[field] = v;
            }
          }
          if (update.$inc) {
            for (const [k, delta] of Object.entries(update.$inc)) {
              const field = k.replace("memberships.$.", "");
              m[field] = (m[field] || 0) + delta;
            }
          }
        },
        find: () => ({
          limit: async () => [storedUser],
        }),
      };

      // Attempt 1: simulate RPC failure
      const failRes = await sbtMinter.mintSBTWithPersistence({
        userId: storedUser._id,
        walletAddress: storedUser.walletAddress,
        orgId: "org-sbt-1",
        UserModel: MockUserModel,
        mintFn: async () => {
          throw new Error("RPC gas price spike");
        },
      });

      assert.equal(failRes.ok, false);
      assert.equal(storedUser.memberships[0].sbtStatus, "failed");
      assert.equal(storedUser.memberships[0].sbtAttempts, 1);
      assert.match(storedUser.memberships[0].sbtLastError, /RPC gas price spike/);
      assert.equal(storedUser.memberships[0].hasSBT, false);

      // Attempt 2: retry worker recovers it
      const retryRes = await sbtMinter.retryFailedSbtMints({
        UserModel: MockUserModel,
        mintFn: async () => "#42 (0xabc123)",
      });

      assert.deepEqual(retryRes, { scanned: 1, minted: 1, failed: 0 });
      assert.equal(storedUser.memberships[0].hasSBT, true);
      assert.equal(storedUser.memberships[0].sbtStatus, "minted");
      assert.equal(storedUser.memberships[0].sbtTokenId, "#42 (0xabc123)");
      assert.equal(storedUser.memberships[0].sbtAttempts, 2);
      assert.equal(storedUser.memberships[0].sbtLastError, "");
    });
  });

  // ── L-24, L-25, L-29: Schema enums, dead fields, unreachable kinds ─────────
  describe("L-24, L-25, L-29: Model hygiene & requirements cleanup", () => {
    it("L-24: Notification type enum includes success and error", () => {
      const enumVals = Notification.schema.path("type").enumValues;
      assert.ok(enumVals.includes("success"), "Notification type enum must include 'success'");
      assert.ok(enumVals.includes("error"), "Notification type enum must include 'error'");
    });

    it("L-25: Transaction removes dead isApproved field and unused cancelled status", () => {
      assert.equal(
        Transaction.schema.path("isApproved"),
        undefined,
        "Dead field Transaction.isApproved must be removed"
      );
      const statusEnum = Transaction.schema.path("status").enumValues;
      assert.equal(
        statusEnum.includes("cancelled"),
        false,
        "Unused status 'cancelled' must be removed from Transaction"
      );
    });

    it("L-29: Unreachable document kinds are removed from DOCUMENT_KINDS", () => {
      assert.equal(orgRequirements.DOCUMENT_KINDS.treasurer_id, undefined);
      assert.equal(orgRequirements.DOCUMENT_KINDS.coach_id, undefined);
      assert.equal(orgRequirements.DOCUMENT_KINDS.lead_organizer_second_id, undefined);
    });
  });

  // ── L-41: Blocking CI & ESLint flat config ──────────────────────────────────
  describe("L-41: CI workflows have zero || true and valid ESLint flat config", () => {
    it("verifies ci.yml and security.yml contain no || true and no legacy --ext flag", () => {
      const ciYml = fs.readFileSync(
        path.resolve(__dirname, "../../.github/workflows/ci.yml"),
        "utf8"
      );
      const secYml = fs.readFileSync(
        path.resolve(__dirname, "../../.github/workflows/security.yml"),
        "utf8"
      );

      assert.equal(ciYml.includes("|| true"), false, "ci.yml must not mask failures with || true");
      assert.equal(
        secYml.includes("|| true"),
        false,
        "security.yml must not mask failures with || true"
      );
      assert.equal(ciYml.includes("--ext .js"), false, "ci.yml must not pass invalid --ext to ESLint 9");
      assert.ok(
        fs.existsSync(path.resolve(__dirname, "../eslint.config.mjs")),
        "backend/eslint.config.mjs must exist"
      );

      const pkg = JSON.parse(
        fs.readFileSync(path.resolve(__dirname, "../package.json"), "utf8")
      );
      assert.ok(pkg.scripts && pkg.scripts.lint, "backend/package.json must define lint script");
      assert.ok(
        pkg.devDependencies && pkg.devDependencies.eslint,
        "backend/package.json must pin eslint in devDependencies"
      );
    });
  });

  // ── L-43: Retention policy & TTLs ───────────────────────────────────────────
  describe("L-43: Retention policy, TTL indexes, and AuditLog IP scrubbing", () => {
    it("declares MongoDB TTL indexes on Notification, Feedback, and ChatMessage", () => {
      const checkTtl = (schema, expectedSec, name) => {
        const idx = schema
          .indexes()
          .find(
            ([fields, opts]) =>
              fields && fields.createdAt === 1 && opts && typeof opts.expireAfterSeconds === "number"
          );
        assert.ok(idx, `${name} must declare a createdAt TTL index`);
        assert.equal(idx[1].expireAfterSeconds, expectedSec);
      };

      checkTtl(Notification.schema, RETENTION_POLICY.NOTIFICATION_TTL_SECONDS, "Notification");
      checkTtl(Feedback.schema, RETENTION_POLICY.FEEDBACK_TTL_SECONDS, "Feedback");
      checkTtl(ChatMessage.schema, RETENTION_POLICY.CHAT_MESSAGE_TTL_SECONDS, "ChatMessage");
    });

    it("AuditLog.purgeExpiredIpAddresses supports dry-run and redacts expired IP PII", async () => {
      let updateFilter = null;
      let updateOp = null;

      const MockAudit = {
        countDocuments: async () => 4,
        updateMany: async (filter, op) => {
          updateFilter = filter;
          updateOp = op;
          return { matchedCount: 4, modifiedCount: 4 };
        },
        purgeExpiredIpAddresses: AuditLog.purgeExpiredIpAddresses,
      };

      const dry = await purgeExpiredAuditIps({
        AuditLogModel: MockAudit,
        dryRun: true,
        logger: { log: () => {} },
      });
      assert.equal(dry.dryRun, true);
      assert.equal(dry.matched, 4);
      assert.equal(dry.modified, 0);

      const exec = await purgeExpiredAuditIps({
        AuditLogModel: MockAudit,
        dryRun: false,
        logger: { log: () => {} },
      });
      assert.equal(exec.dryRun, false);
      assert.equal(exec.modified, 4);
      assert.ok(updateFilter.createdAt.$lt instanceof Date);
      assert.equal(updateOp.$unset.ipAddress, 1);
      assert.ok(updateOp.$set.ipRedactedAt instanceof Date);
    });
  });

  // ── Push Notification Reliability (Chat, Org Activities, Android Channels) ──
  describe("Push notification end-to-end delivery reliability", () => {
    it("dispatches chat pushes without stale global onlineSet exclusion and covers requested/approved transactions", () => {
      const chatSrc = fs.readFileSync(path.resolve(__dirname, "../src/routes/chat.js"), "utf8");
      assert.ok(
        !chatSrc.includes("!onlineSet.has(id)"),
        "chat.js must not drop push notifications based on global 24h chat:presence onlineSet"
      );
      assert.ok(
        chatSrc.includes("NotificationService.notifyChatMessage"),
        "chat.js must dispatch chat push notifications via NotificationService"
      );

      const txSrc = fs.readFileSync(path.resolve(__dirname, "../src/routes/transactions.js"), "utf8");
      assert.ok(
        txSrc.includes('txn.status === "pending_approval" || txn.status === "requested"'),
        "transactions.js must send push notifications for both pending_approval and Level 3 requested fund requests"
      );
      assert.ok(
        txSrc.includes('else if (txn.status === "approved")'),
        "transactions.js must notify org members on auto-approved transactions"
      );

      const mobileNotifSrc = fs.readFileSync(
        path.resolve(__dirname, "../../mobile/src/lib/notifications.ts"),
        "utf8"
      );
      for (const ch of [
        "default",
        "chainbudget-default",
        "chainbudget-approvals",
        "chainbudget-dao",
        "chainbudget-chat",
        "chainbudget-system",
      ]) {
        assert.ok(
          mobileNotifSrc.includes(`'${ch}'`),
          `mobile notifications.ts must register Android channel '${ch}'`
        );
      }
      assert.ok(mobileNotifSrc.includes("setActiveChatOrgId"));
    });

    it("NotificationService.sendPush dispatches high-priority payloads, prunes DeviceNotRegistered, and handles non-ok tickets", async () => {
      const NotificationService = require("../src/services/notificationService");
      const origFind = User.find;
      const origUpdateMany = User.updateMany;
      const origFetch = global.fetch;

      const pruned = [];
      let sentBody = null;

      User.find = () => ({
        select: () => ({
          lean: async () => [
            {
              _id: "u-push-1",
              notificationPreferences: { push: true, chatMentions: true },
              pushTokens: [
                { token: "ExponentPushToken[valid-token-1]", platform: "android" },
                { token: "ExponentPushToken[dead-token-2]", platform: "android" },
              ],
            },
          ],
        }),
      });
      User.updateMany = async (filter) => {
        pruned.push(filter?.["pushTokens.token"]);
        return { modifiedCount: 1 };
      };
      global.fetch = async (url, opts) => {
        if (String(url).includes("exp.host")) {
          sentBody = JSON.parse(opts.body);
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                data: [
                  { status: "ok", id: "ticket-1" },
                  { status: "error", message: "not registered", details: { error: "DeviceNotRegistered" } },
                ],
              }),
          };
        }
        return { ok: false, status: 404, text: async () => "{}" };
      };

      try {
        await NotificationService.sendPush(["u-push-1"], {
          title: "CCIS",
          body: "Alex: Hello team",
          category: "chatMentions",
          channelId: "chainbudget-chat",
          data: { orgId: "org-1", screen: "OrgChat" },
        });
        assert.equal(Array.isArray(sentBody), true);
        assert.equal(sentBody.length, 2);
        assert.equal(sentBody[0].priority, "high");
        assert.equal(sentBody[0].channelId, "chainbudget-chat");
        assert.deepEqual(pruned, ["ExponentPushToken[dead-token-2]"]);
      } finally {
        User.find = origFind;
        User.updateMany = origUpdateMany;
        global.fetch = origFetch;
      }
    });
  });
});
