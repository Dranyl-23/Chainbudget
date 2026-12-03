"use strict";

/**
 * checkImageUrls.js
 *
 * Phase 5 (L-48): Audits image URLs across `users`, `organizations`, and
 * `chatmessages` (fixed from nonexistent `messages` collection) while redacting
 * all PII (`displayName`, `email`, `walletAddress`, message text, query tokens)
 * from stdout.
 */

require("dotenv").config({ path: __dirname + "/../.env" });
const crypto = require("crypto");
const mongoose = require("mongoose");

function anonymizeId(id) {
  if (!id) return "unknown";
  return crypto.createHash("sha256").update(String(id)).digest("hex").slice(0, 12);
}

function summarizeUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") {
    return { present: false, scheme: null, host: null, staleFlyUpload: false };
  }
  const trimmed = rawUrl.trim();
  if (trimmed.startsWith("/uploads/")) {
    return { present: true, scheme: "relative", host: null, staleFlyUpload: false };
  }
  if (trimmed.startsWith("data:")) {
    const mime = trimmed.slice(5, trimmed.indexOf(";") > 5 ? trimmed.indexOf(";") : 30);
    return { present: true, scheme: "data", host: mime, staleFlyUpload: false };
  }
  try {
    const parsed = new URL(trimmed);
    const staleFlyUpload =
      parsed.hostname === "chainbudget-api.fly.dev" && parsed.pathname.startsWith("/uploads/");
    return {
      present: true,
      scheme: parsed.protocol.replace(":", ""),
      host: parsed.hostname,
      staleFlyUpload,
    };
  } catch {
    return { present: true, scheme: "invalid", host: null, staleFlyUpload: false };
  }
}

async function checkUrls(options = {}) {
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
    const [users, orgs, imageMessages] = await Promise.all([
      db.collection("users").find({}, { projection: { _id: 1, avatarUrl: 1 } }).toArray(),
      db.collection("organizations").find({}, { projection: { _id: 1, logoUrl: 1 } }).toArray(),
      // L-48: Target the real `chatmessages` collection and only inspect image messages
      db
        .collection("chatmessages")
        .find({ messageType: "image" }, { projection: { _id: 1, messageType: 1, content: 1 } })
        .toArray(),
    ]);

    const report = {
      users: users.map((u) => ({
        ref: anonymizeId(u._id),
        avatar: summarizeUrl(u.avatarUrl),
      })),
      organizations: orgs.map((o) => ({
        ref: anonymizeId(o._id),
        logo: summarizeUrl(o.logoUrl),
      })),
      chatmessages: imageMessages.map((m) => ({
        ref: anonymizeId(m._id),
        image: summarizeUrl(m.content),
      })),
    };

    logger.log("USERS AVATARS (redacted):", JSON.stringify(report.users));
    logger.log("ORGS LOGOS (redacted):", JSON.stringify(report.organizations));
    logger.log("CHAT IMAGE MESSAGES (redacted):", JSON.stringify(report.chatmessages));

    return report;
  } finally {
    if (ownConnection) {
      await mongoose.disconnect();
    }
  }
}

if (require.main === module) {
  checkUrls()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("checkImageUrls failed:", err.message || err);
      process.exit(1);
    });
}

module.exports = {
  anonymizeId,
  summarizeUrl,
  checkUrls,
};
