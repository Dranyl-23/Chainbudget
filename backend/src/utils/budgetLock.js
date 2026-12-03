/**
 * budgetLock.js
 *
 * Phase 5 (M-04): Serializes budget check-and-insert operations per (orgId, category)
 * so concurrent expense requests cannot race past a budget category's allocation cap.
 *
 * Combines:
 *  1. An in-process FIFO promise mutex per `(orgId, normalizedCategory)` (guarantees
 *     strict serialization within a single Node process, including test harnesses without Redis).
 *  2. An optional distributed Redis lock (`SET NX PX` with retry backoff) when Redis
 *     is configured, serializing across multi-instance Fly deployments.
 */

const crypto = require("crypto");

const localQueues = new Map(); // key -> tail Promise

async function acquireRedisKeyLock(redisClient, lockKey, lockValue, ttlMs = 15000, maxWaitMs = 10000) {
  if (!redisClient || typeof redisClient.set !== "function") {
    return false;
  }
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    try {
      const ok = await redisClient.set(lockKey, lockValue, "PX", ttlMs, "NX");
      if (ok === "OK") return true;
    } catch {
      return false;
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("Budget category is busy processing another transaction. Please retry.");
}

async function releaseRedisKeyLock(redisClient, lockKey, lockValue) {
  if (!redisClient || typeof redisClient.eval !== "function") return;
  try {
    // Compare-and-delete Lua script so we never release another holder's lock
    await redisClient.eval(
      `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end`,
      1,
      lockKey,
      lockValue
    );
  } catch {
    // Best-effort release; TTL expires automatically
  }
}

/**
 * Execute `fn` exclusively for `(orgId, normalizedCategory)`.
 */
async function withBudgetLock(orgId, normalizedCategory, fn, redisClientOrOpts = null) {
  const redisClient =
    redisClientOrOpts && typeof redisClientOrOpts === "object" && "redisClient" in redisClientOrOpts
      ? redisClientOrOpts.redisClient
      : redisClientOrOpts;
  const key = `budget:${String(orgId)}:${String(normalizedCategory).toLowerCase().trim()}`;
  const prev = localQueues.get(key) || Promise.resolve();

  let releaseLocal;
  const current = new Promise((resolve) => {
    releaseLocal = resolve;
  });
  const chained = prev.then(() => current);
  localQueues.set(key, chained);

  await prev;

  let acquiredRedis = false;
  const lockValue = crypto.randomBytes(12).toString("hex");
  const redisLockKey = `lock:${key}`;

  try {
    if (redisClient) {
      acquiredRedis = await acquireRedisKeyLock(redisClient, redisLockKey, lockValue);
    }
    return await fn();
  } finally {
    if (acquiredRedis) {
      await releaseRedisKeyLock(redisClient, redisLockKey, lockValue);
    }
    releaseLocal();
    if (localQueues.get(key) === chained) {
      localQueues.delete(key);
    }
  }
}

module.exports = { withBudgetLock };
