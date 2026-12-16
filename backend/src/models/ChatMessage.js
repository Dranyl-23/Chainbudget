const mongoose = require("mongoose");
const { RETENTION_POLICY } = require("../config/retention");

// L-26: Bounded array limits to prevent unbounded document growth
const MAX_REACTION_GROUPS = 25;
const MAX_REACTION_USERS = 200;
const MAX_SEEN_BY = 500;
const MAX_DELIVERED_TO = 500;

const chatMessageSchema = new mongoose.Schema(
  {
    organization: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Organization",
      required: true,
      index: true,
    },
    sender: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    content: {
      type: String,
      required: true,
      trim: true,
      maxlength: 2000,
    },
    messageType: {
      type: String,
      enum: ["text", "image", "system"],
      default: "text",
    },
    roleLevel: {
      type: Number,
      default: 4,
    },
    roleLabel: {
      type: String,
      default: "Member",
    },
    isPinned: {
      type: Boolean,
      default: false,
      index: true,
    },
    pinnedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    pinnedAt: {
      type: Date,
      default: null,
    },
    reactions: {
      type: [
        {
          emoji: { type: String, required: true, maxlength: 32 },
          users: {
            type: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
            default: [],
            validate: {
              validator: (arr) => !Array.isArray(arr) || arr.length <= MAX_REACTION_USERS,
              message: `reactions.users cannot exceed ${MAX_REACTION_USERS} entries`,
            },
          },
        },
      ],
      default: [],
      validate: {
        validator: (arr) => !Array.isArray(arr) || arr.length <= MAX_REACTION_GROUPS,
        message: `reactions cannot exceed ${MAX_REACTION_GROUPS} distinct emojis`,
      },
    },
    seenBy: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
      default: [],
      validate: {
        validator: (arr) => !Array.isArray(arr) || arr.length <= MAX_SEEN_BY,
        message: `seenBy cannot exceed ${MAX_SEEN_BY} entries`,
      },
    },
    deliveredTo: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
      default: [],
      validate: {
        validator: (arr) => !Array.isArray(arr) || arr.length <= MAX_DELIVERED_TO,
        message: `deliveredTo cannot exceed ${MAX_DELIVERED_TO} entries`,
      },
    },
    replyTo: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ChatMessage",
      default: null,
    },
    clientMessageId: {
      type: String,
      trim: true,
      index: true,
    },
  },
  {
    timestamps: true,
  }
);

// Compound index for fast chronological pagination by organization
chatMessageSchema.index({ organization: 1, createdAt: -1 });
chatMessageSchema.index({ organization: 1, isPinned: 1, pinnedAt: -1 });
// Compound partial unique index for idempotency duplicate prevention (only when clientMessageId is a string)
chatMessageSchema.index(
  { organization: 1, clientMessageId: 1 },
  { unique: true, partialFilterExpression: { clientMessageId: { $type: "string" } } }
);
// L-43: Data retention TTL index (default 365 days)
chatMessageSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: RETENTION_POLICY.CHAT_MESSAGE_TTL_SECONDS }
);

chatMessageSchema.statics.MAX_REACTION_GROUPS = MAX_REACTION_GROUPS;
chatMessageSchema.statics.MAX_REACTION_USERS = MAX_REACTION_USERS;
chatMessageSchema.statics.MAX_SEEN_BY = MAX_SEEN_BY;
chatMessageSchema.statics.MAX_DELIVERED_TO = MAX_DELIVERED_TO;

module.exports = mongoose.model("ChatMessage", chatMessageSchema);
