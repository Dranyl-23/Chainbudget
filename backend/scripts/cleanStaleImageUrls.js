"use strict";

/**
 * cleanStaleImageUrls.js
 *
 * Phase 5 (L-46): Cleans stale Fly.io local upload URLs from users and organizations.
 * Defaults to dry-run (counts matches without writing).
 * Pass BOTH `--execute` and `--confirm` to apply updates.
 */

require("dotenv").config({ path: __dirname + "/../.env" });
const mongoose = require("mongoose");

const STALE_AVATAR_FILTER = {
  avatarUrl: { $regex: "^https://chainbudget-api\\.fly\\.dev/uploads/" },
};
const STALE_LOGO_FILTER = {
  logoUrl: { $regex: "^https://chainbudget-api\\.fly\\.dev/uploads/" },
};

function parseCleanFlags(argv = process.argv.slice(2)) {
  const execute = argv.includes("--execute");
  const confirm = argv.includes("--confirm");
  return {
    execute,
    confirm,
    dryRun: !(execute && confirm),
  };
}

async function cleanStaleUrls(options = {}) {
  const argv = options.argv || process.argv.slice(2);
  const dryRun =
    options.dryRun !== undefined ? Boolean(options.dryRun) : parseCleanFlags(argv).dryRun;
  const logger = options.logger || console;

  let ownConnection = false;
  let db = options.db || null;

  if (!db) {
    const uri = options.mongoUri || process.env.MONGO_URI || process.env.MONGODB_URI;
    if (!uri) {
      throw new Error("MONGO_URI is not set.");
    }
    await mongoose.connect(uri);
    ownConnection = true;
    db = mongoose.connection.db;
  }

  try {
    const usersCol = db.collection("users");
    const orgsCol = db.collection("organizations");

    if (dryRun) {
      const matchedUsers = await usersCol.countDocuments(STALE_AVATAR_FILTER);
      const matchedOrgs = await orgsCol.countDocuments(STALE_LOGO_FILTER);
      logger.log(
        `[DRY RUN] Would clean ${matchedUsers} stale user avatar URL(s) and ${matchedOrgs} stale organization logo URL(s).`
      );
      logger.log("[DRY RUN] Pass both --execute and --confirm to apply changes.");
      return {
        dryRun: true,
        matchedUsers,
        matchedOrgs,
        modifiedUsers: 0,
        modifiedOrgs: 0,
      };
    }

    const userResult = await usersCol.updateMany(STALE_AVATAR_FILTER, {
      $set: { avatarUrl: "" },
    });
    const orgResult = await orgsCol.updateMany(STALE_LOGO_FILTER, {
      $set: { logoUrl: "" },
    });

    const modifiedUsers = userResult.modifiedCount || 0;
    const modifiedOrgs = orgResult.modifiedCount || 0;
    logger.log(`Cleaned ${modifiedUsers} stale user avatar URL(s).`);
    logger.log(`Cleaned ${modifiedOrgs} stale organization logo URL(s).`);

    return {
      dryRun: false,
      matchedUsers: userResult.matchedCount ?? modifiedUsers,
      matchedOrgs: orgResult.matchedCount ?? modifiedOrgs,
      modifiedUsers,
      modifiedOrgs,
    };
  } finally {
    if (ownConnection) {
      await mongoose.disconnect();
    }
  }
}

if (require.main === module) {
  cleanStaleUrls()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("Error cleaning database:", err.message || err);
      process.exit(1);
    });
}

module.exports = {
  STALE_AVATAR_FILTER,
  STALE_LOGO_FILTER,
  parseCleanFlags,
  cleanStaleUrls,
};
