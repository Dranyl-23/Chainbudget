const crypto = require("crypto");
const User = require("../models/User");
const jwt = require("jsonwebtoken");
const jwksClient = require("jwks-rsa");
const { securityEvent } = require("./securityLogger");

// ── Short-TTL Asgardeo UserInfo Cache (L1 in-memory + L2 Redis + single-flight) ─
// Opaque Asgardeo tokens require a network call to /oauth2/userinfo. Caching verified
// responses by SHA-256(token) for 60s and deduplicating parallel in-flight lookups
// eliminates 400-800ms of repeated IdP latency on every API request without storing raw tokens.
const DEFAULT_USERINFO_TTL_MS = 60 * 1000;
const MAX_USERINFO_CACHE_ENTRIES = 1000;
const userInfoL1Cache = new Map(); // tokenHash -> { data, expiresAt }
const inFlightUserInfo = new Map(); // tokenHash -> Promise<object | null>

function getUserInfoCacheTtlMs() {
  const raw = Number(process.env.ASGARDEO_USERINFO_CACHE_TTL_MS);
  if (Number.isFinite(raw) && raw >= 5000 && raw <= 300000) return raw;
  return DEFAULT_USERINFO_TTL_MS;
}

function hashOpaqueToken(token) {
  return crypto.createHash("sha256").update(String(token)).digest("hex");
}

function getRedisClientSafe() {
  if (process.env.NODE_ENV === "test") return null;
  try {
    const redisService = require("../services/redis");
    return typeof redisService.getClient === "function" ? redisService.getClient() : null;
  } catch {
    return null;
  }
}

function setL1UserInfo(tokenHash, data, ttlMs) {
  if (userInfoL1Cache.size >= MAX_USERINFO_CACHE_ENTRIES) {
    const oldestKey = userInfoL1Cache.keys().next().value;
    if (oldestKey !== undefined) userInfoL1Cache.delete(oldestKey);
  }
  userInfoL1Cache.set(tokenHash, { data, expiresAt: Date.now() + ttlMs });
}

function clearUserInfoCache() {
  userInfoL1Cache.clear();
  inFlightUserInfo.clear();
}

async function invalidateUserInfoToken(token) {
  if (!token || typeof token !== "string") return;
  const tokenHash = hashOpaqueToken(token);
  userInfoL1Cache.delete(tokenHash);
  const redis = getRedisClientSafe();
  if (redis) {
    await redis.del(`auth:userinfo:${tokenHash}`).catch(() => {});
  }
}

async function fetchAsgardeoUserInfo(token, logPrefix = "[auth]") {
  const tokenHash = hashOpaqueToken(token);
  const now = Date.now();

  // 1. L1 in-memory hit
  const cached = userInfoL1Cache.get(tokenHash);
  if (cached) {
    if (cached.expiresAt > now) {
      return cached.data;
    }
    userInfoL1Cache.delete(tokenHash);
  }

  // 2. Single-flight deduplication for parallel dashboard requests
  if (inFlightUserInfo.has(tokenHash)) {
    return inFlightUserInfo.get(tokenHash);
  }

  const lookupPromise = (async () => {
    const ttlMs = getUserInfoCacheTtlMs();
    const redis = getRedisClientSafe();

    // 3. L2 Redis hit (shared across Fly.io machines)
    if (redis) {
      try {
        const raw = await redis.get(`auth:userinfo:${tokenHash}`);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.sub) {
            setL1UserInfo(tokenHash, parsed, ttlMs);
            return parsed;
          }
        }
      } catch {
        // Fail open to live Asgardeo UserInfo lookup
      }
    }

    // 4. Authoritative Asgardeo UserInfo lookup
    const asgardeoBase =
      process.env.ASGARDEO_BASE_URL || "https://api.asgardeo.io/t/orgs3xfu";
    try {
      const response = await fetch(`${asgardeoBase}/oauth2/userinfo`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout
          ? AbortSignal.timeout(8000)
          : undefined,
      });
      if (response.ok) {
        const data = await response.json();
        if (data && data.sub) {
          setL1UserInfo(tokenHash, data, ttlMs);
          if (redis) {
            const ttlSec = Math.max(5, Math.floor(ttlMs / 1000));
            redis
              .set(`auth:userinfo:${tokenHash}`, JSON.stringify(data), "EX", ttlSec)
              .catch(() => {});
          }
          return data;
        }
      } else {
        console.warn(`${logPrefix} Asgardeo UserInfo rejected token, status:`, response.status);
      }
    } catch (fetchErr) {
      console.warn(`${logPrefix} UserInfo endpoint unreachable:`, fetchErr.message);
    }
    return null;
  })();

  inFlightUserInfo.set(tokenHash, lookupPromise);
  try {
    return await lookupPromise;
  } finally {
    if (inFlightUserInfo.get(tokenHash) === lookupPromise) {
      inFlightUserInfo.delete(tokenHash);
    }
  }
}

// ── JWKS Client (RS256 signature verification) ────────────────────────────────
// Initialised lazily so the module can still be loaded even if ASGARDEO_BASE_URL
// is not yet set (e.g. during unit-test bootstrapping without a full .env).
let _jwksClient = null;

function getJwksClient() {
  if (_jwksClient) return _jwksClient;

  const asgardeoBase =
    process.env.ASGARDEO_BASE_URL || "https://api.asgardeo.io/t/orgs3xfu";

  _jwksClient = jwksClient({
    // Asgardeo publishes signing keys at this well-known endpoint
    jwksUri: `${asgardeoBase}/oauth2/jwks`,
    // Cache keys for 10 minutes; re-fetch when a new kid is seen
    cache: true,
    cacheMaxAge: 10 * 60 * 1000, // 10 minutes
    cacheMaxEntries: 10,
    // Rate-limit JWKS refetch attempts so a flood of bad tokens cannot DDoS the IdP
    rateLimit: true,
    jwksRequestsPerMinute: 10,
    // Connection timeout — fail fast rather than hanging
    timeout: 10000,
  });

  return _jwksClient;
}

/**
 * Retrieve the RSA public key that matches the JWT `kid` header.
 * Returns null if the key cannot be found (unknown kid, network error, etc.).
 */
async function getSigningKey(kid) {
  try {
    const client = getJwksClient();
    const key = await client.getSigningKey(kid);
    return key.getPublicKey();
  } catch (err) {
    // Log at warn level — this fires on every bad token or JWKS outage, so we
    // deliberately avoid console.error to prevent alert fatigue.
    console.warn("[auth] JWKS key retrieval failed:", err.message);
    return null;
  }
}

/**
 * Cryptographically verify a JWT issued by Asgardeo.
 */
async function verifyAsgardeoJWT(token) {
  const decoded = jwt.decode(token, { complete: true });
  if (!decoded || !decoded.header) {
    return null;
  }

  const { kid, alg } = decoded.header;

  if (alg !== "RS256") {
    console.warn("[auth] JWT rejected: unexpected algorithm:", alg);
    return null;
  }

  const publicKey = await getSigningKey(kid);
  if (!publicKey) {
    return null;
  }

  const asgardeoBase =
    process.env.ASGARDEO_BASE_URL || "https://api.asgardeo.io/t/orgs3xfu";
  const expectedIssuer = `${asgardeoBase}/oauth2/token`;
  const clientId = typeof process.env.ASGARDEO_CLIENT_ID === "string" ? process.env.ASGARDEO_CLIENT_ID.trim() : "";

  // L-03: Always enforce audience verification; fail closed if ASGARDEO_CLIENT_ID is unset.
  if (!clientId) {
    console.warn("[auth] JWT rejected: ASGARDEO_CLIENT_ID is not configured for audience validation");
    return null;
  }

  const verifyOptions = {
    algorithms: ["RS256"],
    issuer: expectedIssuer,
    audience: clientId,
  };

  try {
    const payload = jwt.verify(token, publicKey, verifyOptions);
    return payload;
  } catch (err) {
    console.warn("[auth] JWT verification failed:", err.message);
    return null;
  }
}

/**
 * Verify internal ChainBudget JWTs (used for mobile).
 */
function verifyInternalJWT(token) {
  try {
    const secret = process.env.JWT_SECRET;
    if (!secret || !token || typeof token !== "string") return null;
    if (token === "undefined" || token === "null") return null;

    // Fast check: A JWT must have exactly 3 dot-delimited sections (header.payload.signature)
    const parts = token.split(".");
    if (parts.length !== 3) {
      return null; // Not a JWT (e.g. Asgardeo opaque UUID token or plain string)
    }

    return jwt.verify(token, secret, { algorithms: ["HS256"] });
  } catch (err) {
    console.warn("[auth] Internal JWT verification failed:", err.message);
    return null;
  }
}

// Helper to extract JWT token from Authorization header or HttpOnly session cookie
function extractToken(req) {
  const authHeader = req.headers?.authorization;
  if (authHeader && typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    const t = authHeader.split(" ")[1]?.trim();
    if (t && t !== "undefined" && t !== "null") return t;
  }

  if (req.cookies && (req.cookies.cb_session || req.cookies.jwt)) {
    const t = (req.cookies.cb_session || req.cookies.jwt)?.trim();
    if (t && t !== "undefined" && t !== "null") return t;
  }

  if (req.headers?.cookie) {
    const match = req.headers.cookie.match(/(?:^|;\s*)(?:cb_session|jwt)=([^;]+)/);
    if (match) {
      const t = decodeURIComponent(match[1])?.trim();
      if (t && t !== "undefined" && t !== "null") return t;
    }
  }

  return null;
}

// ── Middleware: verify token (ChainBudget mobile JWT OR Asgardeo browser JWT) ──
const checkJwt = async (req, res, next) => {
  try {
    const token = extractToken(req);
    if (!token) {
      return res
        .status(401)
        .json({ code: "AUTH_MISSING_TOKEN", error: "Missing or invalid authorization header or session cookie" });
    }

    // ── Strategy 1: ChainBudget mobile JWT (HS256) ──────────────────────────
    // Issued after wallet challenge-response. Fast — no network call.
    const cbPayload = verifyInternalJWT(token);
    if (cbPayload) {
      req.auth = { ...cbPayload, _source: "chainbudget" };
      return next();
    }

    // ── Strategy 2: Asgardeo RS256 JWT (browser OIDC) ────────────────────────
    if (token.includes(".")) {
      const asgardeoPayload = await verifyAsgardeoJWT(token);
      if (asgardeoPayload) {
        req.auth = { ...asgardeoPayload, _source: "asgardeo" };
        return next();
      }
    }

    // ── Strategy 3: Asgardeo UserInfo endpoint (opaque tokens, 60s cached + deduplicated) ──
    const userInfoData = await fetchAsgardeoUserInfo(token, "[auth]");
    if (userInfoData) {
      req.auth = { ...userInfoData, _source: "asgardeo" };
      return next();
    }

    console.warn("[auth] All token strategies failed — rejecting");
    securityEvent("AUTH_FAILURE", req, { reason: "all_strategies_failed" });
    return res.status(401).json({ code: "AUTH_TOKEN_INVALID", error: "Invalid or unverifiable token" });
  } catch (err) {
    console.error("[auth] Unexpected token validation error:", err.message);
    securityEvent("AUTH_FAILURE", req, { reason: "unexpected_error" });
    return res.status(401).json({ code: "AUTH_TOKEN_INVALID", error: "Token validation error" });
  }
};

// ── Middleware: attach our User model ─────────────────────────────────────────
const attachUser = async (req, res, next) => {
  try {
    if (!req.auth || !req.auth.sub) {
      return res.status(401).json({ code: "AUTH_TOKEN_INVALID", error: "Invalid token structure" });
    }

    // ── Path A: ChainBudget mobile JWT — look up by MongoDB _id ─────────────
    if (req.auth._source === "chainbudget") {
      const user = await User.findById(req.auth.sub);
      if (!user) return res.status(401).json({ code: "AUTH_USER_NOT_FOUND", error: "User not found" });
      if (!user.isActive) return res.status(401).json({ code: "AUTH_USER_INACTIVE", error: "User is inactive" });
      req.user = user;
      return next();
    }

    // ── Path B: Asgardeo JWT — look up or provision by asgardeoId ───────────
    const asgardeoId = req.auth.sub;

    let rawEmail =
      req.auth.email ||
      req.auth.email_address ||
      req.auth.emailAddress ||
      req.auth["http://wso2.org/claims/emailaddress"] ||
      "";
    if (!rawEmail && req.auth.username && req.auth.username.includes("@")) {
      rawEmail = req.auth.username;
    }
    const email = rawEmail.toLowerCase().trim();

    let nameFromToken = req.auth.name || "New User";
    if (nameFromToken === "New User") {
      const givenName = req.auth.given_name || req.auth.firstName || "";
      const familyName =
        req.auth.family_name || req.auth.lastName || req.auth.last_name || "";
      if (givenName || familyName) {
        nameFromToken = `${givenName} ${familyName}`.trim();
      } else if (req.auth.preferred_username) {
        nameFromToken = req.auth.preferred_username;
      }
    }
    const pictureFromToken =
      req.auth.picture ||
      req.auth.profileUrl ||
      req.auth.profile_url ||
      req.auth["http://wso2.org/claims/profileurl"] ||
      req.auth["http://wso2.org/claims/picture"] ||
      "";

    let user = await User.findOne({ asgardeoId });

    // H-13: Only allow email-based auto-linking when the IdP asserts email_verified === true
    const rawEmailVerified =
      req.auth.email_verified ??
      req.auth["http://wso2.org/claims/identity/emailVerified"];
    const isEmailVerified = rawEmailVerified === true || rawEmailVerified === "true";

    if (!user && email) {
      const existingByEmail = await User.findOne({ email });
      if (existingByEmail) {
        if (existingByEmail.asgardeoId && existingByEmail.asgardeoId !== asgardeoId) {
          securityEvent("AUTH_FAILURE", req, {
            reason: "asgardeo_email_collision",
          });
          return res.status(409).json({
            error: "An account with this email is already linked to another identity.",
          });
        }
        if (!isEmailVerified) {
          securityEvent("AUTH_FAILURE", req, {
            reason: "unverified_email_link_blocked",
          });
          return res.status(403).json({
            error: "Email verification is required before linking to an existing account.",
          });
        }

        user = existingByEmail;
        user.asgardeoId = asgardeoId;
        if (user.displayName === "New User" && nameFromToken !== "New User") {
          user.displayName = nameFromToken;
        }
        if (pictureFromToken && !user.avatarUrl) {
          user.avatarUrl = pictureFromToken;
        }

        // C-04 (D-1 Non-Custodial): Never generate or store custodial private keys or mnemonics
        // on the server. Users link their own non-custodial wallet via POST /api/auth/link-wallet.
        await user.save();
      }
    }

    if (!user) {
      // C-04 (D-1 Non-Custodial): Provision account without custodial server-generated wallet keys.
      user = new User({
        asgardeoId,
        ...(email ? { email } : {}),
        displayName: nameFromToken,
        avatarUrl: pictureFromToken,
      });
      try {
        await user.save();
      } catch (saveErr) {
        if (saveErr.code === 11000) {
          user = await User.findOne({ asgardeoId });
          if (!user) {
            return res.status(409).json({ error: "Account provisioning conflict. Please retry sign-in." });
          }
        } else {
          throw saveErr;
        }
      }
    } else {
      let updated = false;
      if (!user.email && email) {
        user.email = email;
        updated = true;
      }
      if (nameFromToken !== "New User" && user.displayName !== nameFromToken) {
        user.displayName = nameFromToken;
        updated = true;
      }
      if (pictureFromToken && user.avatarUrl !== pictureFromToken) {
        if (!user.avatarUrl || user.avatarUrl.includes("googleusercontent")) {
          user.avatarUrl = pictureFromToken;
          updated = true;
        }
      }
      if (updated) {
        await user.save();
      }
    }

    if (!user.isActive) {
      return res.status(401).json({ code: "AUTH_USER_INACTIVE", error: "User is inactive" });
    }

    req.user = user;
    next();
  } catch (err) {
    console.error("Attach user error:", err);
    return res.status(500).json({ error: "Failed to load user profile" });
  }
};

const authenticate = [checkJwt, attachUser];

/**
 * L-02: Optional authentication — attaches req.user if a valid token is provided,
 * otherwise silently proceeds as guest and calls next() exactly once without sending 401.
 */
const optionalAuthenticate = async (req, res, next) => {
  try {
    const token = extractToken(req);
    if (!token) {
      return next();
    }

    // Strategy 1: ChainBudget mobile JWT (HS256)
    const cbPayload = verifyInternalJWT(token);
    if (cbPayload && cbPayload.sub) {
      const user = await User.findById(cbPayload.sub);
      if (user && user.isActive) {
        req.auth = { ...cbPayload, _source: "chainbudget" };
        req.user = user;
      }
      return next();
    }

    // Strategy 2: Asgardeo RS256 JWT
    if (token.includes(".")) {
      const asgardeoPayload = await verifyAsgardeoJWT(token);
      if (asgardeoPayload && asgardeoPayload.sub) {
        const user = await User.findOne({ asgardeoId: asgardeoPayload.sub });
        if (user && user.isActive) {
          req.auth = { ...asgardeoPayload, _source: "asgardeo" };
          req.user = user;
        }
        return next();
      }
    }

    // Strategy 3: Asgardeo UserInfo endpoint (opaque access tokens — cached + deduplicated)
    const userInfoData = await fetchAsgardeoUserInfo(token, "[auth] optionalAuthenticate");
    if (userInfoData && userInfoData.sub) {
      const user = await User.findOne({ asgardeoId: userInfoData.sub });
      if (user && user.isActive) {
        req.auth = { ...userInfoData, _source: "asgardeo" };
        req.user = user;
      }
    }
  } catch (err) {
    console.warn("[auth] optionalAuthenticate ignored token error:", err.message);
  }
  return next();
};

const requireRole = (maxLevel) => async (req, res, next) => {
  if (req.user.isSuperAdmin) return next();

  const orgId =
    req.params.orgId || req.body?.organizationId || req.query.orgId;
  if (!orgId) {
    return res.status(400).json({ error: "Organization ID is required" });
  }

  const roleLevel = req.user.getRoleInOrg(orgId);
  if (roleLevel === null) {
    return res
      .status(403)
      .json({ error: "Not a member of this organization" });
  }

  if (roleLevel > maxLevel) {
    securityEvent("PRIVILEGE_ESCALATION", req, {
      requiredLevel: maxLevel,
      actualLevel: roleLevel,
      orgId,
    });
    return res.status(403).json({
      error: `Access denied. Requires role level ${maxLevel} or above.`,
    });
  }

  req.roleLevel = roleLevel;
  next();
};

const requireSuperAdmin = (req, res, next) => {
  if (!req.user.isSuperAdmin) {
    return res.status(403).json({ error: "Super Admin access required" });
  }
  next();
};

module.exports = {
  authenticate,
  optionalAuthenticate,
  requireRole,
  requireSuperAdmin,
  verifyChainBudgetJWT: verifyInternalJWT,
  verifyInternalJWT,
  verifyAsgardeoJWT,
  clearUserInfoCache,
  invalidateUserInfoToken,
};
