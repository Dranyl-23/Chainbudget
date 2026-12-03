const mongoose = require("mongoose");

const proposalSchema = new mongoose.Schema({
  title: {
    type: String,
    required: true,
    trim: true,
    maxlength: 500,
  },
  description: {
    type: String,
    required: true,
    trim: true,
    maxlength: 5000,
  },
  amount: {
    type: Number,
    required: true,
  },
  organization: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Organization",
    required: true,
  },
  creator: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true,
  },
  // M-11: Aligned lifecycle enum matching ChainBudgetDAO.sol (including cancelled)
  status: {
    type: String,
    enum: ["active", "passed", "rejected", "executed", "cancelled"],
    default: "active",
  },
  blockchainProposalId: {
    type: Number, // Maps to the Proposal ID in ChainBudgetDAO.sol
  },
  dataHash: {
    type: String,
  },
  durationSeconds: {
    type: Number,
    default: 604800, // 7 days by default
  },
  endTime: {
    type: Date,
  },
  // D-3 / M-19 / M-10: Per-proposal locked quorum and 24h post-vote execution delay
  quorumSnapshot: {
    type: Number,
    default: 2,
    min: 1,
  },
  executionDelaySeconds: {
    type: Number,
    default: 86400, // 24 hours post-vote veto delay
    min: 3600,
  },
  executableAfter: {
    type: Date,
  },
  // D-3: Optional constrained on-chain executor parameters
  executionTarget: {
    type: String,
    trim: true,
    default: null,
  },
  executionValueWei: {
    type: String,
    default: "0",
  },
  executionCallData: {
    type: String,
    default: "0x",
  },
  executionTxHash: {
    type: String,
    trim: true,
    default: null,
  },
  cancelledAt: {
    type: Date,
    default: null,
  },
  createdAt: {
    type: Date,
    default: Date.now,
  },
});

// Phase 5: Missing organization indexes for DAO proposal listings & status filters
proposalSchema.index({ organization: 1, createdAt: -1 });
proposalSchema.index({ organization: 1, status: 1, createdAt: -1 });

module.exports = mongoose.model("Proposal", proposalSchema);
