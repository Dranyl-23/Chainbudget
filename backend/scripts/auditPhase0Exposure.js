"use strict";

/**
 * auditPhase0Exposure.js
 *
 * Read-only report for SYSTEM_REVIEW.md Phase 0 (C-01, C-02).
 * Lists:
 *   1. Wallet key export events recorded in the audit log.
 *   2. Browser (Asgardeo) accounts whose wallet was set by the register route
 *      (Case A rebind: asgardeoId present, walletType embedded_bip44, walletVersion 1).
 *      Some of these may be legitimate mobile links, so review each one.
 *
 * Does not write to the database. Emails are not printed.
 *
 * Usage: node scripts/auditPhase0Exposure.js
 */

const dns = require("dns");
try {
  dns.setServers(["8.8.8.8", "8.8.4.4", "1.1.1.1"]);
} catch {}
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env") });
const mongoose = require("mongoose");

async function run() {
  const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!uri) {
    console.error("[auditPhase0Exposure] MONGO_URI or MONGODB_URI is not set.");
    process.exit(1);
  }

  await mongoose.connect(uri);
  const db = mongoose.connection.db;

  const exportEvents = await db
    .collection("auditlogs")
    .find({ action: "RECOVERY_KEYS_EXPORTED" })
    .sort({ createdAt: 1 })
    .project({ actor: 1, actorWallet: 1, ipAddress: 1, createdAt: 1 })
    .toArray();

  console.log(`\n=== Key export events (RECOVERY_KEYS_EXPORTED): ${exportEvents.length} ===`);
  for (const ev of exportEvents) {
    console.log(
      [
        ev.createdAt ? new Date(ev.createdAt).toISOString() : "unknown-time",
        `user=${ev.actor}`,
        `wallet=${ev.actorWallet || "unknown"}`,
        `ip=${ev.ipAddress || "unknown"}`,
      ].join(" | ")
    );
  }

  const rebindCandidates = await db
    .collection("users")
    .find({
      asgardeoId: { $exists: true, $ne: null },
      walletType: "embedded_bip44",
      walletVersion: 1,
    })
    .project({ _id: 1, walletAddress: 1, createdAt: 1 })
    .toArray();

  console.log(`\n=== Rebind candidates (Asgardeo accounts with register-set wallet): ${rebindCandidates.length} ===`);
  for (const u of rebindCandidates) {
    console.log(
      [
        `user=${u._id}`,
        `wallet=${u.walletAddress || "none"}`,
        `created=${u.createdAt ? new Date(u.createdAt).toISOString() : "unknown"}`,
      ].join(" | ")
    );
  }

  console.log(
    "\nNext steps: for each rebind candidate, confirm with the account holder that the wallet is theirs. " +
      "Treat unexpected wallets as compromised, rotate, and record the outcome in docs/SYSTEM_REVIEW.md §6."
  );

  await mongoose.disconnect();
}

run().catch(async (err) => {
  const safeMsg = String(err.message || err).replace(/mongodb(?:\+srv)?:\/\/[^\s"']+/gi, "mongodb://***REDACTED***");
  console.error("[auditPhase0Exposure] Error:", safeMsg);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
