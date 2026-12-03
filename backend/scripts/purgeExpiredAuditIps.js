"use strict";

/**
 * L-43: Retention job to redact expired raw IP addresses from AuditLog records
 * while preserving the immutable financial audit trail.
 *
 * Defaults to dry-run; pass `--execute` to apply updates.
 */

require("dotenv").config({ path: __dirname + "/../.env" });
const mongoose = require("mongoose");
const AuditLog = require("../src/models/AuditLog");
const { RETENTION_POLICY } = require("../src/config/retention");

async function purgeExpiredAuditIps({
  AuditLogModel = AuditLog,
  retentionDays = RETENTION_POLICY.AUDIT_IP_RETENTION_DAYS,
  dryRun = true,
  now = new Date(),
  logger = console,
} = {}) {
  const result = await AuditLogModel.purgeExpiredIpAddresses({
    retentionDays,
    now,
    dryRun,
  });

  if (dryRun) {
    logger.log(
      `[DRY RUN] Found ${result.matched} AuditLog record(s) with IP addresses older than ${retentionDays} days (cutoff ${result.cutoff.toISOString()}). Pass --execute to redact.`
    );
  } else {
    logger.log(
      `Redacted IP addresses on ${result.modified}/${result.matched} AuditLog record(s) older than ${retentionDays} days.`
    );
  }
  return result;
}

if (require.main === module) {
  (async () => {
    const dryRun = !process.argv.includes("--execute");
    const mongoUri = process.env.MONGO_URI || process.env.MONGODB_URI;
    if (!mongoUri) {
      console.error("FATAL: MONGO_URI is not set.");
      process.exit(1);
    }
    await mongoose.connect(mongoUri);
    try {
      await purgeExpiredAuditIps({ dryRun });
    } finally {
      await mongoose.disconnect();
    }
  })().catch((err) => {
    console.error("[purgeExpiredAuditIps] Fatal error:", err);
    process.exit(1);
  });
}

module.exports = { purgeExpiredAuditIps };
