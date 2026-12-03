const mongoose = require("mongoose");
const { RETENTION_POLICY, SECONDS_PER_DAY } = require("../config/retention");

const AuditLogSchema = new mongoose.Schema(
  {
    organization: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Organization",
    },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    actorWallet: { type: String, lowercase: true },
    action: {
      type: String,
      required: true,
      // Examples: "transaction.created", "transaction.approved", "user.invited"
    },
    targetType: { type: String }, // "Transaction", "User", "Organization"
    targetId: { type: mongoose.Schema.Types.ObjectId },
    details: { type: mongoose.Schema.Types.Mixed }, // Extra context
    // L-43: Raw IP address PII is redacted after AUDIT_IP_RETENTION_DAYS while keeping the audit entry
    ipAddress: { type: String },
    ipRedactedAt: { type: Date, default: null },
    // Blockchain reference if this action triggered an on-chain write
    blockchainTxHash: { type: String },
    onChainTxId: { type: Number },
  },
  { timestamps: true }
);

AuditLogSchema.index({ organization: 1, createdAt: -1 });
AuditLogSchema.index({ actor: 1, createdAt: -1 });
AuditLogSchema.index({ createdAt: 1, ipAddress: 1 }, { sparse: true });

/**
 * L-43: Scrub expired IP addresses from historical AuditLog entries without deleting audit history.
 */
AuditLogSchema.statics.purgeExpiredIpAddresses = async function ({
  retentionDays = RETENTION_POLICY.AUDIT_IP_RETENTION_DAYS,
  now = new Date(),
  dryRun = false,
} = {}) {
  const cutoff = new Date(now.getTime() - retentionDays * SECONDS_PER_DAY * 1000);
  const filter = {
    createdAt: { $lt: cutoff },
    ipAddress: { $exists: true, $nin: [null, ""] },
  };
  if (dryRun) {
    const matched = await this.countDocuments(filter);
    return { dryRun: true, cutoff, matched, modified: 0 };
  }
  const result = await this.updateMany(filter, {
    $unset: { ipAddress: 1 },
    $set: { ipRedactedAt: now },
  });
  return {
    dryRun: false,
    cutoff,
    matched: result.matchedCount ?? 0,
    modified: result.modifiedCount ?? 0,
  };
};

module.exports = mongoose.model("AuditLog", AuditLogSchema);
