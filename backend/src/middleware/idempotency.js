/**
 * idempotency.js
 *
 * L-01 & Phase 5 FIX: Atomic reserve-before-execute idempotency middleware.
 *
 * 1. Scopes every key by `(key, user, method, normalizedPath)` so a key on one
 *    endpoint never collides with or replays a different endpoint.
 * 2. Reserves the key atomically (`IdempotencyKey.create({ status: "in_progress" })`)
 *    BEFORE calling `next()`, blocking concurrent parallel duplicates with `409 Conflict`
 *    (`IDEMPOTENCY_IN_PROGRESS`) and replaying completed 2xx responses with `X-Cache-Lookup: HIT`.
 * 3. Releases the reservation if the handler responds with non-2xx or aborts before finishing
 *    so transient errors remain safely retryable.
 */

const IdempotencyKey = require("../models/IdempotencyKey");

function normalizeRequestPath(req) {
  const raw = req.originalUrl || `${req.baseUrl || ""}${req.path || ""}` || "/";
  return String(raw).split("?")[0].replace(/\/+$/, "") || "/";
}

const requireIdempotency = async (req, res, next) => {
  const rawKey =
    req.headers["x-idempotency-key"] ||
    req.headers["idempotency-key"] ||
    (req.body && req.body.idempotencyKey);

  // If no idempotency key provided by client, proceed normally
  if (!rawKey || !req.user || !req.user._id) {
    return next();
  }

  const key = String(rawKey).trim();
  if (!key) {
    return next();
  }

  const method = String(req.method || "POST").toUpperCase();
  const normalizedPath = normalizeRequestPath(req);
  const scopeFilter = {
    key,
    user: req.user._id,
    method,
    path: normalizedPath,
  };

  let reservation = null;
  let finalized = false;

  try {
    // Atomic reservation BEFORE executing handler
    reservation = await IdempotencyKey.create({
      ...scopeFilter,
      status: "in_progress",
    });
  } catch (err) {
    if (err && err.code === 11000) {
      // Duplicate key: either already completed (replay) or still in flight (409)
      try {
        const existing = await IdempotencyKey.findOne(scopeFilter);
        if (existing && existing.status === "completed") {
          res.set("X-Cache-Lookup", "HIT - Idempotency Cache");
          return res.status(existing.responseStatus || 200).json(existing.responseBody);
        }
        return res.status(409).json({
          code: "IDEMPOTENCY_IN_PROGRESS",
          error: "A request with this idempotency key is already in progress. Please wait and retry.",
        });
      } catch (lookupErr) {
        console.error("[Idempotency] Duplicate lookup error:", lookupErr.message);
        return res.status(409).json({
          code: "IDEMPOTENCY_IN_PROGRESS",
          error: "Duplicate request with this idempotency key is already being processed.",
        });
      }
    }

    // Non-duplicate DB error (e.g. disconnected unit test harness): log & pass through
    console.error("[Idempotency] Reservation error:", err.message);
    return next();
  }

  const releaseReservation = () => {
    if (finalized || !reservation) return;
    finalized = true;
    IdempotencyKey.deleteOne({
      _id: reservation._id,
      status: "in_progress",
    }).catch(() => {});
  };

  // Intercept res.json to finalize successful 2xx responses or release on non-2xx
  const originalJson = res.json.bind(res);
  res.json = function (body) {
    if (!finalized && reservation) {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        finalized = true;
        IdempotencyKey.updateOne(
          { _id: reservation._id },
          {
            $set: {
              status: "completed",
              responseStatus: res.statusCode,
              responseBody: body,
            },
          }
        ).catch(() => {});
      } else {
        releaseReservation();
      }
    }
    return originalJson(body);
  };

  // Release reservation if request closes/finishes without a 2xx JSON response
  res.on("finish", releaseReservation);
  res.on("close", releaseReservation);

  return next();
};

module.exports = { requireIdempotency, normalizeRequestPath };
