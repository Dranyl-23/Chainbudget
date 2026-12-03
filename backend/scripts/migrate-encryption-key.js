"use strict";

/**
 * Database Migration Script: Re-encrypt User Custodial Keys
 *
 * Phase 5 (L-47):
 * - Rejects secrets passed via command-line positional argv (use env vars
 *   `OLD_ENCRYPTION_SECRET` / `NEW_ENCRYPTION_SECRET` or `--stdin-json`).
 * - Defaults to dry-run; requires `--execute` AND either `--backup-confirmed`
 *   or `--backup-file=<path>` to mutate the database.
 * - Runs all writes inside a MongoDB transaction when supported.
 * - Fails fast on ANY decrypt error or empty/null decrypt result (never silently skips).
 */

require("dotenv").config({ path: __dirname + "/../.env" });
const fs = require("fs");
const mongoose = require("mongoose");
const { encrypt, decrypt } = require("../src/utils/crypto");

function parseMigrationArgs(argv = process.argv.slice(2)) {
  const positional = argv.filter((arg) => !arg.startsWith("--"));
  if (positional.length > 0) {
    throw new Error(
      "Refusing to read encryption secrets from CLI arguments (process.argv leaks secrets in process lists and shell history). " +
        "Provide OLD_ENCRYPTION_SECRET and NEW_ENCRYPTION_SECRET via environment variables or --stdin-json."
    );
  }

  const execute = argv.includes("--execute");
  const backupConfirmed = argv.includes("--backup-confirmed");
  const stdinJson = argv.includes("--stdin-json");
  const backupFileArg = argv.find((a) => a.startsWith("--backup-file="));
  const backupFile = backupFileArg ? backupFileArg.slice("--backup-file=".length).trim() : null;

  if (execute && !backupConfirmed && !backupFile) {
    throw new Error(
      "Refusing to execute key migration without a verified backup. " +
        "Pass --backup-file=<path> to write a 0600 snapshot first, or --backup-confirmed after taking an external backup."
    );
  }

  return {
    dryRun: !execute,
    execute,
    backupConfirmed,
    backupFile,
    stdinJson,
  };
}

async function readSecretsFromStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  const parsed = JSON.parse(raw);
  return {
    oldSecret: parsed.oldSecret || parsed.OLD_ENCRYPTION_SECRET || "",
    newSecret: parsed.newSecret || parsed.NEW_ENCRYPTION_SECRET || "",
  };
}

async function migrateKeys(options = {}) {
  const argv = options.argv || process.argv.slice(2);
  const env = options.env || process.env;
  const logger = options.logger || console;
  const cryptoApi = options.crypto || { encrypt, decrypt };

  const parsedArgs = parseMigrationArgs(argv);
  const dryRun = options.dryRun !== undefined ? Boolean(options.dryRun) : parsedArgs.dryRun;

  let oldSecret = options.oldSecret ?? env.OLD_ENCRYPTION_SECRET ?? "";
  let newSecret =
    options.newSecret ?? env.NEW_ENCRYPTION_SECRET ?? env.ENCRYPTION_SECRET ?? "";

  if (parsedArgs.stdinJson && (!oldSecret || !newSecret)) {
    const stdinSecrets = await readSecretsFromStdin();
    oldSecret = oldSecret || stdinSecrets.oldSecret;
    newSecret = newSecret || stdinSecrets.newSecret;
  }

  if (!oldSecret || !newSecret) {
    throw new Error(
      "Both OLD_ENCRYPTION_SECRET and NEW_ENCRYPTION_SECRET must be supplied via environment variables or --stdin-json."
    );
  }

  if (oldSecret === newSecret) {
    logger.log("Old and new secrets are identical. No migration needed.");
    return { dryRun, scanned: 0, migrated: 0, skippedNoOp: true };
  }

  const User = options.UserModel || require("../src/models/User");
  let ownConnection = false;

  if (!options.UserModel) {
    const mongoUri = options.mongoUri || env.MONGO_URI || env.MONGODB_URI;
    if (!mongoUri) {
      throw new Error("MONGO_URI is not set in environment.");
    }
    await mongoose.connect(mongoUri);
    ownConnection = true;
  }

  try {
    const query = User.find({
      $or: [
        { encryptedPrivateKey: { $exists: true, $ne: null } },
        { encryptedMnemonic: { $exists: true, $ne: null } },
      ],
    });
    const users = typeof query.select === "function"
      ? await query.select("+encryptedPrivateKey +encryptedMnemonic")
      : await query;

    logger.log(
      `[${dryRun ? "DRY RUN" : "EXECUTE"}] Found ${users.length} user(s) with stored encrypted credentials.`
    );

    // Phase 1: Validate & prepare EVERY re-encrypted record first (fail-fast!).
    // If ANY decrypt fails or returns empty, throw immediately before mutating any row.
    const plannedUpdates = [];
    const backupSnapshot = [];

    for (const user of users) {
      const update = {};
      const backupEntry = { userId: String(user._id) };

      if (user.encryptedPrivateKey) {
        backupEntry.encryptedPrivateKey = user.encryptedPrivateKey;
        let decryptedPrivKey;
        try {
          decryptedPrivKey = cryptoApi.decrypt(user.encryptedPrivateKey, oldSecret, {
            allowLegacyCbc: env.ALLOW_LEGACY_CBC_DECRYPT === "true",
          });
        } catch (err) {
          throw new Error(
            `Fail-fast abort: could not decrypt encryptedPrivateKey for user ${user._id}: ${err.message}`
          );
        }
        if (!decryptedPrivKey || typeof decryptedPrivKey !== "string") {
          throw new Error(
            `Fail-fast abort: empty/invalid decrypt result for encryptedPrivateKey on user ${user._id}`
          );
        }
        update.encryptedPrivateKey = cryptoApi.encrypt(decryptedPrivKey, newSecret);
      }

      if (user.encryptedMnemonic) {
        backupEntry.encryptedMnemonic = user.encryptedMnemonic;
        let decryptedMnemonic;
        try {
          decryptedMnemonic = cryptoApi.decrypt(user.encryptedMnemonic, oldSecret, {
            allowLegacyCbc: env.ALLOW_LEGACY_CBC_DECRYPT === "true",
          });
        } catch (err) {
          throw new Error(
            `Fail-fast abort: could not decrypt encryptedMnemonic for user ${user._id}: ${err.message}`
          );
        }
        if (!decryptedMnemonic || typeof decryptedMnemonic !== "string") {
          throw new Error(
            `Fail-fast abort: empty/invalid decrypt result for encryptedMnemonic on user ${user._id}`
          );
        }
        update.encryptedMnemonic = cryptoApi.encrypt(decryptedMnemonic, newSecret);
      }

      if (Object.keys(update).length > 0) {
        plannedUpdates.push({ user, update });
        backupSnapshot.push(backupEntry);
      }
    }

    if (dryRun) {
      logger.log(
        `[DRY RUN] Verified decryption for ${plannedUpdates.length}/${users.length} user(s). No writes performed. Pass --execute and --backup-file=<path> (or --backup-confirmed) to apply.`
      );
      return {
        dryRun: true,
        scanned: users.length,
        verified: plannedUpdates.length,
        migrated: 0,
      };
    }

    if (parsedArgs.backupFile) {
      fs.writeFileSync(
        parsedArgs.backupFile,
        JSON.stringify({ createdAt: new Date().toISOString(), records: backupSnapshot }, null, 2),
        { mode: 0o600 }
      );
      logger.log(`Backup snapshot written to ${parsedArgs.backupFile} (${backupSnapshot.length} record(s)).`);
    }

    const startSessionFn =
      options.startSession ||
      (User.db && typeof User.db.startSession === "function"
        ? () => User.db.startSession()
        : null);

    const applyAll = async (session = null) => {
      for (const { user, update } of plannedUpdates) {
        if (update.encryptedPrivateKey !== undefined) {
          user.encryptedPrivateKey = update.encryptedPrivateKey;
        }
        if (update.encryptedMnemonic !== undefined) {
          user.encryptedMnemonic = update.encryptedMnemonic;
        }
        await user.save(session ? { session } : undefined);
      }
    };

    let transactional = false;
    if (startSessionFn) {
      const session = await startSessionFn();
      try {
        await session.withTransaction(async () => {
          await applyAll(session);
        });
        transactional = true;
      } finally {
        if (typeof session.endSession === "function") {
          await session.endSession();
        }
      }
    } else {
      await applyAll(null);
    }

    logger.log(
      `Migration completed: ${plannedUpdates.length} user(s) re-encrypted (transactional=${transactional}).`
    );
    return {
      dryRun: false,
      scanned: users.length,
      migrated: plannedUpdates.length,
      transactional,
    };
  } finally {
    if (ownConnection) {
      await mongoose.disconnect();
    }
  }
}

if (require.main === module) {
  migrateKeys()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("FATAL migration error:", err.message || err);
      process.exit(1);
    });
}

module.exports = {
  parseMigrationArgs,
  migrateKeys,
};
