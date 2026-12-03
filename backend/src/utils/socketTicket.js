const crypto = require("crypto");

/**
 * H-05 FIX: Short-lived, single-use HMAC-signed WebSocket authentication tickets.
 *
 * Replaces exposing the long-lived Asgardeo/session JWT to browser JavaScript.
 * Browser clients call POST /api/auth/socket-ticket (authenticated via the HttpOnly
 * `cb_session` cookie through the Next.js same-origin proxy) and pass the short-lived
 * opaque ticket in `socket.handshake.auth.ticket`.
 */

const DEFAULT_TICKET_TTL_MS = 30 * 1000; // 30 seconds
const MAX_LOCAL_JTI_CACHE = 5000;

// In-memory fallback for single-use JTI replay protection when Redis is unavailable
const consumedJtisLocal = new Map(); // jti -> expMs

function getTicketSecret() {
  const secret = process.env.SOCKET_TICKET_SECRET || process.env.JWT_SECRET;
  if (!secret || typeof secret !== "string" || secret.length < 16) {
    throw new Error("SOCKET_TICKET_SECRET or JWT_SECRET (>= 16 chars) is required for WebSocket tickets");
  }
  return secret;
}

function pruneLocalConsumedJtis(nowMs) {
  if (consumedJtisLocal.size === 0) return;
  for (const [jti, expMs] of consumedJtisLocal.entries()) {
    if (expMs <= nowMs) {
      consumedJtisLocal.delete(jti);
    }
  }
  // Hard cap to prevent unbounded memory growth under burst traffic
  if (consumedJtisLocal.size > MAX_LOCAL_JTI_CACHE) {
    const excess = consumedJtisLocal.size - MAX_LOCAL_JTI_CACHE;
    const keys = consumedJtisLocal.keys();
    for (let i = 0; i < excess; i++) {
      const next = keys.next();
      if (!next.done) consumedJtisLocal.delete(next.value);
    }
  }
}

/**
 * Issue a short-lived, single-use signed WebSocket ticket bound to a MongoDB user ID.
 */
function issueSocketTicket(mongoUserId, ttlMs = DEFAULT_TICKET_TTL_MS) {
  if (!mongoUserId) {
    throw new Error("mongoUserId is required to issue a WebSocket ticket");
  }
  const secret = getTicketSecret();
  const nowMs = Date.now();
  const safeTtlMs = Math.max(5000, Math.min(Number(ttlMs) || DEFAULT_TICKET_TTL_MS, 120000));
  const payload = {
    typ: "ws_ticket",
    uid: String(mongoUserId),
    jti: crypto.randomBytes(16).toString("hex"),
    iat: nowMs,
    exp: nowMs + safeTtlMs,
  };

  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sigB64 = crypto
    .createHmac("sha256", secret)
    .update(payloadB64)
    .digest("base64url");

  return {
    ticket: `${payloadB64}.${sigB64}`,
    expiresIn: Math.ceil(safeTtlMs / 1000),
  };
}

/**
 * Verify a ticket's HMAC signature, type, expiry, and atomically mark its JTI as consumed.
 * Returns `{ userId, source: "ticket" }` on first valid use, or `null` on invalid/expired/replayed tickets.
 */
async function verifyAndConsumeSocketTicket(ticket, redisClient = null) {
  try {
    if (!ticket || typeof ticket !== "string") return null;
    const parts = ticket.split(".");
    if (parts.length !== 2) return null;

    const [payloadB64, providedSigB64] = parts;
    if (!payloadB64 || !providedSigB64) return null;

    const secret = getTicketSecret();
    const expectedSig = crypto
      .createHmac("sha256", secret)
      .update(payloadB64)
      .digest();
    const providedSig = Buffer.from(providedSigB64, "base64url");

    if (expectedSig.length !== providedSig.length) return null;
    if (!crypto.timingSafeEqual(expectedSig, providedSig)) return null;

    const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
    if (
      !payload ||
      payload.typ !== "ws_ticket" ||
      typeof payload.uid !== "string" ||
      !payload.uid ||
      typeof payload.jti !== "string" ||
      !payload.jti ||
      typeof payload.exp !== "number"
    ) {
      return null;
    }

    const nowMs = Date.now();
    if (nowMs >= payload.exp) {
      return null;
    }

    const remainingMs = Math.max(1000, payload.exp - nowMs + 5000);

    // Atomic single-use replay guard via Redis when available
    if (redisClient && typeof redisClient.set === "function") {
      try {
        const res = await redisClient.set(`ws_ticket_used:${payload.jti}`, "1", "PX", remainingMs, "NX");
        if (res !== "OK") {
          return null; // Already consumed
        }
        return { userId: payload.uid, source: "ticket" };
      } catch {
        // Fall through to local map if Redis temporarily fails
      }
    }

    pruneLocalConsumedJtis(nowMs);
    if (consumedJtisLocal.has(payload.jti)) {
      return null; // Replay rejected
    }
    consumedJtisLocal.set(payload.jti, payload.exp + 5000);

    return { userId: payload.uid, source: "ticket" };
  } catch {
    return null;
  }
}

function _resetConsumedTicketsForTest() {
  consumedJtisLocal.clear();
}

module.exports = {
  DEFAULT_TICKET_TTL_MS,
  issueSocketTicket,
  verifyAndConsumeSocketTicket,
  _resetConsumedTicketsForTest,
};
