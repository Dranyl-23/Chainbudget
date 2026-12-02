"use strict";

/**
 * Extracts the explicit database name from a MongoDB connection URI.
 * Supports single-host, SRV (mongodb+srv://), and multi-host replica set URIs.
 * Returns an empty string if the URI is malformed or omits a database name.
 */
function extractMongoDbName(uri) {
  if (typeof uri !== "string") return "";
  const trimmed = uri.trim();
  const schemeMatch = trimmed.match(/^mongodb(?:\+srv)?:\/\//i);
  if (!schemeMatch) return "";

  const afterScheme = trimmed.slice(schemeMatch[0].length);
  const withoutQuery = afterScheme.split("?")[0];
  const slashIdx = withoutQuery.indexOf("/");
  if (slashIdx === -1) return "";

  const dbName = withoutQuery.slice(slashIdx + 1).trim();
  if (!dbName || dbName.includes("/")) return "";
  return dbName;
}

/**
 * Validates MONGO_URI at server boot (L-52):
 *  - non-empty
 *  - no unreplaced template placeholders
 *  - explicit database name in path (prevents silent fallback to MongoDB's default "test" DB)
 *
 * @param {string|undefined} uri
 * @returns {{ ok: true, dbName: string } | { ok: false, reason: string }}
 */
function validateMongoUri(uri) {
  if (!uri || typeof uri !== "string" || !uri.trim()) {
    return {
      ok: false,
      reason:
        "FATAL: MongoDB connection URI is not configured (missing MONGO_URI or MONGODB_URI).",
    };
  }

  if (
    uri.includes("<cluster-url>") ||
    uri.includes("<db_user>") ||
    uri.includes("<db_password>")
  ) {
    return {
      ok: false,
      reason:
        "FATAL: MongoDB connection URI contains unreplaced template placeholders (<cluster-url>, <db_user>, or <db_password>).",
    };
  }

  const dbName = extractMongoDbName(uri);
  if (!dbName) {
    return {
      ok: false,
      reason:
        "FATAL: MongoDB connection URI must specify an explicit database name in its path (e.g. '.../chainbudget?retryWrites=true&w=majority').",
    };
  }

  return { ok: true, dbName };
}

module.exports = {
  extractMongoDbName,
  validateMongoUri,
};
