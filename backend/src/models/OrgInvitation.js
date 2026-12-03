const mongoose = require("mongoose");

/**
 * OrgInvitation (L-28)
 *
 * Replaces silent auto-attachment of existing users as organization officers
 * during admin application approval. Invited officers receive a one-time consent
 * link/notification and must explicitly accept before membership is attached.
 */
const OrgInvitationSchema = new mongoose.Schema(
  {
    organization: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Organization",
      required: true,
    },
    application: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "OrgApplication",
      default: null,
    },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    name: {
      type: String,
      trim: true,
      maxlength: 120,
    },
    roleLevel: {
      type: Number,
      required: true,
      min: 1,
      max: 4,
      default: 2,
    },
    roleLabel: {
      type: String,
      trim: true,
      maxlength: 80,
      default: "Officer",
    },
    invitedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    // SHA-256 hash of one-time consent token sent via email (never returned in queries)
    tokenHash: {
      type: String,
      required: true,
      select: false,
    },
    status: {
      type: String,
      enum: ["pending", "accepted", "declined", "expired"],
      default: "pending",
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    respondedAt: {
      type: Date,
      default: null,
    },
    acceptedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { timestamps: true }
);

OrgInvitationSchema.index({ email: 1, status: 1, createdAt: -1 });
OrgInvitationSchema.index({ organization: 1, email: 1, status: 1 });
OrgInvitationSchema.index({ tokenHash: 1 }, { unique: true, sparse: true });

module.exports = mongoose.model("OrgInvitation", OrgInvitationSchema);
