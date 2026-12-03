"use strict";

/**
 * resetDatabase.js
 *
 * Phase 5 (L-45): Destructive database reset script for local/test environments.
 * - Defaults to dry-run; requires BOTH `--execute` and `--confirm-wipe` to mutate.
 * - Enforces an explicit target host allow-list (loopback hosts only by default,
 *   or exact hostnames in `RESET_ALLOWED_HOSTS`) in addition to blocking NODE_ENV=production.
 * - Aborts immediately with exit code 1 on the first error (never swallows errors).
 */

require("dotenv").config({ path: __dirname + "/../.env" });
const mongoose = require("mongoose");

const DEFAULT_ALLOWED_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

function extractMongoHosts(uri) {
  if (!uri || typeof uri !== "string") return [];
  const trimmed = uri.trim();
  const stripped = trimmed.replace(/^mongodb(\+srv)?:\/\//i, "");
  const withoutAuth = stripped.includes("@") ? stripped.slice(stripped.indexOf("@") + 1) : stripped;
  const hostSection = withoutAuth.split(/[/?]/)[0] || "";
  return hostSection
    .split(",")
    .map((entry) => entry.trim().replace(/^\[([^\]]+)\](:\d+)?$/, "$1").split(":")[0].toLowerCase())
    .filter(Boolean);
}

function validateResetTarget(uri, env = process.env) {
  if (env.NODE_ENV === "production") {
    throw new Error("Refusing to run database reset in production (NODE_ENV=production).");
  }
  if (!uri || typeof uri !== "string") {
    throw new Error("MONGO_URI is not set.");
  }

  const hosts = extractMongoHosts(uri);
  if (hosts.length === 0) {
    throw new Error("Could not parse MongoDB host from MONGO_URI.");
  }

  const extraAllowed = String(env.RESET_ALLOWED_HOSTS || "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  const allowedHosts = new Set([...DEFAULT_ALLOWED_HOSTS, ...extraAllowed]);

  for (const host of hosts) {
    if (!allowedHosts.has(host)) {
      throw new Error(
        `Target host '${host}' is not in the reset allow-list (${Array.from(allowedHosts).join(", ")}). ` +
          `Refusing to wipe remote/production clusters.`
      );
    }
  }

  return { hosts };
}

function parseResetFlags(argv = process.argv.slice(2)) {
  const execute = argv.includes("--execute");
  const confirmWipe = argv.includes("--confirm-wipe");
  if (execute && !confirmWipe) {
    throw new Error(
      "Destructive database reset with --execute also requires the --confirm-wipe flag."
    );
  }
  const dryRun = !(execute && confirmWipe);
  return { execute, confirmWipe, dryRun };
}

async function resetDatabase(options = {}) {
  const env = options.env || process.env;
  const mongoUri = options.mongoUri || env.MONGO_URI || env.MONGODB_URI;
  const argv = options.argv || process.argv.slice(2);
  const flags = options.dryRun !== undefined
    ? { dryRun: Boolean(options.dryRun), execute: !options.dryRun, confirmWipe: !options.dryRun }
    : parseResetFlags(argv);
  const createConnection = options.createConnection || ((uri) => mongoose.createConnection(uri).asPromise());
  const dbNames = options.dbNames || ["chainbudget"];
  const logger = options.logger || console;

  validateResetTarget(mongoUri, env);

  const summary = {
    dryRun: flags.dryRun,
    databases: [],
  };

  for (const dbName of dbNames) {
    const uriWithDb = mongoUri.replace(/\/[^/?]*(\?|$)/, `/${dbName}$1`);
    const conn = await createConnection(uriWithDb);
    try {
      const collections = await conn.db.collections();
      const dbReport = { name: conn.name || dbName, collections: [] };

      for (const collection of collections) {
        const countBefore = await collection.countDocuments();
        if (flags.dryRun) {
          logger.log(
            `[DRY RUN] Would delete ${countBefore} document(s) from '${dbReport.name}.${collection.collectionName}'.`
          );
          dbReport.collections.push({
            name: collection.collectionName,
            countBefore,
            deletedCount: 0,
          });
        } else {
          logger.log(
            `Clearing collection '${dbReport.name}.${collection.collectionName}' (${countBefore} documents)...`
          );
          const delRes = await collection.deleteMany({});
          const deletedCount = delRes?.deletedCount ?? countBefore;
          dbReport.collections.push({
            name: collection.collectionName,
            countBefore,
            deletedCount,
          });
        }
      }
      summary.databases.push(dbReport);
    } finally {
      if (typeof conn.close === "function") {
        await conn.close();
      }
    }
  }

  if (flags.dryRun) {
    logger.log(
      "\n[DRY RUN] No data was modified. Pass both --execute and --confirm-wipe to actually wipe."
    );
  }
  return summary;
}

if (require.main === module) {
  resetDatabase()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("FATAL resetDatabase error:", err.message || err);
      process.exit(1);
    });
}

module.exports = {
  extractMongoHosts,
  validateResetTarget,
  parseResetFlags,
  resetDatabase,
};
