const mongoose = require("mongoose");
const { RETENTION_POLICY } = require("../config/retention");

// L-26: Cap unbounded readBy array growth
const MAX_READ_BY = 500;

const notificationSchema = new mongoose.Schema(
  {
    organization: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Organization",
      required: true,
    },
    title: {
      type: String,
      required: true,
    },
    message: {
      type: String,
      required: true,
    },
    // L-24: Include "success" and "error" to match approval workflow notifications
    type: {
      type: String,
      enum: ["urgent", "blockchain", "system", "info", "success", "error"],
      default: "info",
    },
    recipientUser: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null, // null = all org members, non-null = targeted to specific user
    },
    readBy: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
      default: [],
      validate: {
        validator: (arr) => !Array.isArray(arr) || arr.length <= MAX_READ_BY,
        message: `readBy cannot exceed ${MAX_READ_BY} entries`,
      },
    },
  },
  { timestamps: true }
);

// Indexes for fast per-org notification retrieval and unread filtering
notificationSchema.index({ organization: 1, createdAt: -1 });
notificationSchema.index({ organization: 1, recipientUser: 1, createdAt: -1 });
notificationSchema.index({ recipientUser: 1, createdAt: -1 });
notificationSchema.index({ organization: 1, readBy: 1 });
notificationSchema.index({ organization: 1, type: 1, createdAt: -1 });
// L-43: Data retention TTL index (default 90 days)
notificationSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: RETENTION_POLICY.NOTIFICATION_TTL_SECONDS }
);

notificationSchema.statics.MAX_READ_BY = MAX_READ_BY;

module.exports = mongoose.model("Notification", notificationSchema);
