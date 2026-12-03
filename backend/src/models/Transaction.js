const mongoose = require("mongoose");
const { computeAmountWei } = require("../utils/eip712");

const DEFAULT_APPROVAL_TTL_SECONDS = 7 * 24 * 3600;

const TransactionSchema = new mongoose.Schema(
  {
    organization: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Organization",
      required: true,
    },
    submittedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    type: { type: String, enum: ["income", "expense"], required: true },
    isHighValue: { type: Boolean, default: false },
    isApproved: { type: Boolean, default: false }, // Level 1/2 DAO approvals
    approvalCount: { type: Number, default: 0 },
    executed: { type: Boolean, default: false },   // Transferred on-chain
    isEscrow: { type: Boolean, default: false },   // Is it a smart contract escrow?
    escrowStatus: { type: String, enum: ["none", "locked", "released"], default: "none" },
    payerApproved: { type: Boolean, default: false },
    payeeApproved: { type: Boolean, default: false },
    approvals: [{ type: mongoose.Schema.Types.ObjectId, ref: "Approval" }],
    // M-14: Integer minor-unit amount (rejects decimals that break uint256 & EIP-712 encoding)
    amount: {
      type: Number,
      required: true,
      min: 0,
      validate: {
        validator: (v) => Number.isSafeInteger(v),
        message: "amount must be an integer (minor units)",
      },
    },
    amountWei: {
      type: String,
      validate: {
        validator: (v) => v === undefined || v === null || /^\d+$/.test(String(v)),
        message: "amountWei must be a non-negative integer string",
      },
    },
    currency: { type: String, default: "PHP", maxlength: 10 },
    description: { type: String, required: true, trim: true, maxlength: 2000 },
    category: { type: String, trim: true, maxlength: 200 },
    referenceNumber: { type: String, trim: true, maxlength: 200 },
    // Document / receipt metadata
    documentUrl: { type: String },
    documentHash: { type: String }, // Hash of uploaded document

    // Approval state
    status: {
      type: String,
      enum: ["requested", "pending_approval", "approved", "rejected", "cancelled"],
      default: "pending_approval",
    },
    approvalDeadline: { type: Number }, // Unix timestamp (seconds) after which EIP-712 approvals expire
    urgency: {
      type: String,
      enum: ["normal", "urgent"],
      default: "normal",
    },

    // Blockchain references (populated before/after on-chain recording)
    onChainTxId: { type: Number },          // Smart contract transaction ID
    blockchainTxHash: { type: String },     // Confirmed Ethereum transaction hash
    blockchainPendingTxHash: { type: String }, // H-17: Persisted immediately on broadcast before tx.wait()
    isBlockchainPending: { type: Boolean, default: false },
    dataHash: { type: String },             // keccak256 of canonical payload sent to contract
    isRecordedOnChain: { type: Boolean, default: false },

    // H-16: Sync worker retry & poison-pill quarantine tracking
    syncAttempts: { type: Number, default: 0 },
    syncLastError: { type: String, maxlength: 500 },
    syncFailedPermanently: { type: Boolean, default: false },
    lastSyncAttemptAt: { type: Date },

    // Budget period / allocation link
    budgetCategory: { type: String, trim: true, maxlength: 200 },
    notes: { type: String, trim: true, maxlength: 2000 },
  },
  { timestamps: true }
);

// H-02 & M-14: Always populate approvalDeadline and canonical amountWei before validation/save
TransactionSchema.pre("validate", function () {
  if (!this.approvalDeadline || !Number.isSafeInteger(this.approvalDeadline) || this.approvalDeadline <= 0) {
    this.approvalDeadline = Math.floor(Date.now() / 1000) + DEFAULT_APPROVAL_TTL_SECONDS;
  }
  if (!this.amountWei && Number.isSafeInteger(this.amount) && this.amount > 0) {
    this.amountWei = computeAmountWei(this.amount);
  }
});

// High-performance compound indexes for queries and aggregations
TransactionSchema.index({ organization: 1, status: 1, createdAt: -1 });
TransactionSchema.index({ organization: 1, type: 1, status: 1 });
TransactionSchema.index({ organization: 1, isRecordedOnChain: 1, status: 1 });
// Phase 5: Missing query indexes for submitter history and referenceNumber lookups
TransactionSchema.index({ submittedBy: 1, createdAt: -1 });
TransactionSchema.index({ organization: 1, referenceNumber: 1 }, { sparse: true });
TransactionSchema.index({ blockchainTxHash: 1 }, { sparse: true });
TransactionSchema.index({ blockchainPendingTxHash: 1 }, { sparse: true });
TransactionSchema.index({ onChainTxId: 1 }, { sparse: true });

module.exports = mongoose.model("Transaction", TransactionSchema);
