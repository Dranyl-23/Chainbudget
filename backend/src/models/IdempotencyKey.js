/**
 * IdempotencyKey.js
 *
 * L-01 & Phase 5 FIX: Prevents double-spend and duplicate submissions under concurrency.
 * - Scopes keys by (key, user, method, path) so reusing a key on a different route
 *   cannot collide or replay an unrelated response.
 * - Supports `status: "in_progress" | "completed"` so keys are reserved atomically
 *   BEFORE executing the route handler (eliminating parallel-request races).
 */

const mongoose = require("mongoose");

const IdempotencyKeySchema = new mongoose.Schema({
  key: {
    type: String,
    required: true,
    trim: true,
    maxlength: 256,
  },
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true,
  },
  method: {
    type: String,
    required: true,
    uppercase: true,
    trim: true,
  },
  path: {
    type: String,
    required: true,
    trim: true,
  },
  status: {
    type: String,
    enum: ["in_progress", "completed"],
    default: "in_progress",
  },
  responseStatus: {
    type: Number,
    default: null,
  },
  responseBody: {
    type: mongoose.Schema.Types.Mixed,
    default: null,
  },
  createdAt: {
    type: Date,
    default: Date.now,
    expires: 120, // Automatically purged from MongoDB after 2 minutes (120 seconds)
  },
});

// L-01: Scoped unique index across (key, user, method, path)
IdempotencyKeySchema.index({ key: 1, user: 1, method: 1, path: 1 }, { unique: true });

module.exports = mongoose.model("IdempotencyKey", IdempotencyKeySchema);
