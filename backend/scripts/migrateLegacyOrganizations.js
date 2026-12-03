"use strict";

/**
 * migrateLegacyOrganizations.js
 *
 * Phase 5 (L-49): Backfills `verification.status = "legacy_unverified"` on
 * pre-existing MongoDB organization documents created prior to the legitimacy
 * verification system.
 * - Isolates per-document errors via try/catch and reports failed IDs without
 *   aborting the remaining documents.
 * - CLI defaults to dry-run; pass `--execute` to persist changes.
 */

async function migrateLegacyOrganizations(OrganizationModel, options = {}) {
  const Organization = OrganizationModel || require("../src/models/Organization");
  const dryRun = options.dryRun === true;
  const logger = options.logger || console;

  const filter = {
    $or: [
      { verification: { $exists: false } },
      { "verification.status": { $exists: false } },
      { "verification.status": null },
    ],
  };

  const toUpdate = await Organization.find(filter);
  let updatedCount = 0;
  const failed = [];

  for (const org of toUpdate) {
    if (dryRun) {
      continue;
    }
    try {
      org.verification = {
        ...(org.verification ? org.verification.toObject?.() || org.verification : {}),
        status: "legacy_unverified",
      };
      await org.save();
      updatedCount++;
    } catch (err) {
      failed.push({
        id: String(org._id),
        error: err.message || String(err),
      });
      logger.error(
        `[migrateLegacyOrganizations] Failed to migrate organization ${org._id}: ${err.message}`
      );
    }
  }

  return {
    dryRun,
    scanned: toUpdate.length,
    updated: updatedCount,
    failed,
  };
}

if (require.main === module) {
  const mongoose = require("mongoose");
  require("dotenv").config({ path: __dirname + "/../.env" });

  const execute = process.argv.includes("--execute");
  const dryRun = !execute;
  const uri = process.env.MONGO_URI || process.env.MONGODB_URI;

  if (!uri) {
    console.error("[migrateLegacyOrganizations] FATAL: MONGO_URI is not set.");
    process.exit(1);
  }

  mongoose
    .connect(uri)
    .then(async () => {
      console.log(
        `[migrateLegacyOrganizations] Connected. Starting migration (${dryRun ? "DRY RUN" : "EXECUTE"})...`
      );
      const res = await migrateLegacyOrganizations(null, { dryRun });
      if (dryRun) {
        console.log(
          `[migrateLegacyOrganizations] DRY RUN: ${res.scanned} organization(s) would be migrated. Pass --execute to apply.`
        );
      } else {
        console.log(
          `[migrateLegacyOrganizations] Complete: ${res.updated}/${res.scanned} migrated, ${res.failed.length} failed.`
        );
      }
      await mongoose.disconnect();
      if (res.failed.length > 0) process.exit(1);
    })
    .catch((err) => {
      console.error("[migrateLegacyOrganizations] Error:", err.message);
      process.exit(1);
    });
}

module.exports = {
  migrateLegacyOrganizations,
};
