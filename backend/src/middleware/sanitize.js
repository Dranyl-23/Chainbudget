"use strict";

/**
 * L-11: Express 5-compatible MongoDB operator ($ / .) & prototype-pollution sanitizer.
 *
 * In Express 5, `req.query` is a getter on the request prototype that re-parses
 * the URL query string on every read. Mutating `req.query` in-place is therefore
 * a silent no-op because subsequent `req.query` reads return a fresh unsanitized
 * object. This middleware sanitizes `req.query` into a clean object and shadows
 * the getter on `req` via `Object.defineProperty`.
 */

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function isDangerousKey(key) {
  return (
    FORBIDDEN_KEYS.has(key) ||
    key.startsWith("$") ||
    key.includes(".")
  );
}

/**
 * Returns a deeply sanitized copy of `value`, stripping keys that start with `$`,
 * contain `.`, or attempt prototype pollution.
 */
function sanitizeMongoValue(value) {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeMongoValue(item));
  }
  if (value && typeof value === "object" && Object.getPrototypeOf(value) !== Date.prototype && !Buffer.isBuffer(value)) {
    const clean = {};
    for (const key of Object.keys(value)) {
      if (isDangerousKey(key)) continue;
      clean[key] = sanitizeMongoValue(value[key]);
    }
    return clean;
  }
  return value;
}

/**
 * Mutates plain objects/arrays in-place for req.body / req.params.
 */
function sanitizeMongoObject(obj) {
  if (!obj || typeof obj !== "object") return obj;
  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) {
      if (obj[i] && typeof obj[i] === "object") {
        sanitizeMongoObject(obj[i]);
      }
    }
    return obj;
  }
  for (const key of Object.keys(obj)) {
    if (isDangerousKey(key)) {
      delete obj[key];
    } else if (obj[key] && typeof obj[key] === "object") {
      sanitizeMongoObject(obj[key]);
    }
  }
  return obj;
}

function mongoSanitizeMiddleware(req, res, next) {
  if (req.body && typeof req.body === "object") {
    sanitizeMongoObject(req.body);
  }
  if (req.params && typeof req.params === "object") {
    sanitizeMongoObject(req.params);
  }
  if (req.query && typeof req.query === "object") {
    const sanitizedQuery = sanitizeMongoValue(req.query);
    Object.defineProperty(req, "query", {
      value: sanitizedQuery,
      writable: true,
      configurable: true,
      enumerable: true,
    });
  }
  next();
}

module.exports = {
  sanitizeMongoObject,
  sanitizeMongoValue,
  mongoSanitizeMiddleware,
};
