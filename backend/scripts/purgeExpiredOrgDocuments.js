"use strict";

/**
 * purgeExpiredOrgDocuments.js
 *
 * Phase 5 (L-44): Operational retention worker that purges private encrypted
 * OrgDocument records whose retention window (`purgeAt`) has expired (e.g.
 * 90 days after an application was rejected or revoked).
 *
 * Pulls the matching `documents.document` reference from the parent
 * `OrgApplication` and deletes the `OrgDocument` within the same MongoDB
 * transaction when sessions are supported so no dangling refs remain.
 *
 * CLI defaults to --dry-run; pass --execute to perform deletions.
 */

async function purgeExpiredOrgDocuments(models = {}, options = {}) {
  const OrgDocument = models.OrgDocument || require("../src/models/OrgDocument");
  const OrgApplication = models.OrgApplication || require("../src/models/OrgApplication");
  const dryRun = options.dryRun === true;
  const now = options.now instanceof Date ? options.now : new Date();

  const startSessionFn =
    models.startSession ||
    (OrgDocument.db && typeof OrgDocument.db.startSession === "function"
      ? () => OrgDocument.db.startSession()
      : null);

  // L-44: Match the schema field `purgeAt` (not legacy `purgeAfter`).
  const filter = {
    purgeAt: { $ne: null, $lte: now },
  };

  const expiredDocs = await OrgDocument.find(filter);
  let purgedCount = 0;
  let transactionalCount = 0;
  const failed = [];

  if (dryRun) {
    return {
      dryRun: true,
      scanned: expiredDocs.length,
      purged: 0,
      wouldPurge: expiredDocs.length,
      failed: [],
    };
  }

  for (const doc of expiredDocs) {
    const docId = doc._id;
    const appId = doc.application;

    const executePurge = async (session = null) => {
      const sessionOpts = session ? { session } : undefined;
      if (appId) {
        // L-44: OrgApplication.documents[] references OrgDocument via `document` field.
        await OrgApplication.updateOne(
          { _id: appId },
          { $pull: { documents: { document: docId } } },
          sessionOpts
        );
      }

      if (typeof doc.deleteOne === "function" && !session) {
        await doc.deleteOne();
      } else if (typeof OrgDocument.deleteOne === "function") {
        await OrgDocument.deleteOne({ _id: docId }, sessionOpts);
      } else if (typeof doc.deleteOne === "function") {
        await doc.deleteOne(sessionOpts);
      }
    };

    try {
      if (startSessionFn) {
        const session = await startSessionFn();
        try {
          await session.withTransaction(async () => {
            await executePurge(session);
          });
          transactionalCount++;
        } finally {
          if (typeof session.endSession === "function") {
            await session.endSession();
          }
        }
      } else {
        await executePurge(null);
      }
      purgedCount++;
    } catch (err) {
      failed.push({ id: String(docId), error: err.message || String(err) });
    }
  }

  return {
    dryRun: false,
    scanned: expiredDocs.length,
    purged: purgedCount,
    transactional: transactionalCount,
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
    console.error("[purgeExpiredOrgDocuments] FATAL: MONGO_URI is not set.");
    process.exit(1);
  }

  mongoose
    .connect(uri)
    .then(async () => {
      console.log(
        `[purgeExpiredOrgDocuments] Running retention purge (${dryRun ? "DRY RUN" : "EXECUTE"})...`
      );
      const res = await purgeExpiredOrgDocuments({}, { dryRun });
      if (dryRun) {
        console.log(
          `[purgeExpiredOrgDocuments] DRY RUN: ${res.scanned} expired document(s) would be purged. Pass --execute to apply.`
        );
      } else {
        console.log(
          `[purgeExpiredOrgDocuments] Purged ${res.purged}/${res.scanned} expired document(s) (${res.failed.length} failed).`
        );
      }
      await mongoose.disconnect();
      if (res.failed.length > 0) process.exit(1);
    })
    .catch((err) => {
      console.error("[purgeExpiredOrgDocuments] Error:", err.message);
      process.exit(1);
    });
}

module.exports = {
  purgeExpiredOrgDocuments,
};
