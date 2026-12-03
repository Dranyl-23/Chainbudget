"use strict";

const { ethers } = require("ethers");
const ChainBudgetABI = require("../lib/ChainBudget.json");
const {
  getProvider,
  getRelayerContract,
  getRelayerWallet,
  getReceiptByHash,
  getTransactionByHash,
  sendManagedTransaction,
} = require("./signer");
const {
  parsePositiveIntegerAmount,
  normalizeChecksumAddress,
} = require("../utils/eip712");

// ── CRIT-5 / M-14: Integer unit convention ────────────────────────────────────
// The ChainBudget.sol `recordTransaction` function stores an integer `amount`
// field for audit/display purposes only. It does NOT transfer ETH — it records
// a keccak256 hash + metadata. Non-integer amounts are rejected at the API and
// blockchain boundary so uint256 encoding never truncates or throws.
// ─────────────────────────────────────────────────────────────────────────────

const PENDING_TX_STALE_MS = Number(process.env.PENDING_TX_STALE_MS || 5 * 60 * 1000);
const chainBudgetInterface = new ethers.Interface(ChainBudgetABI.abi);

function parseRecordedTxIdFromReceipt(receipt) {
  if (!receipt || !Array.isArray(receipt.logs)) return null;
  for (const log of receipt.logs) {
    try {
      const parsed = chainBudgetInterface.parseLog(log);
      if (parsed && parsed.name === "TransactionRecorded") {
        return Number(parsed.args.txId);
      }
    } catch {
      // Ignore logs from unrelated contracts
    }
  }
  return null;
}

/**
 * Deterministic canonical payload for off-chain -> on-chain dataHash anchoring (H-17).
 * Using persisted transaction fields ensures retries hash to the exact same bytes32 digest.
 */
function buildTransactionPayload(txn, recipientWallet) {
  const orgId = txn.organization?._id?.toString() || txn.organization?.toString() || "";
  const createdIso = txn.createdAt
    ? new Date(txn.createdAt).toISOString()
    : "1970-01-01T00:00:00.000Z";
  return JSON.stringify({
    txId: txn._id ? txn._id.toString() : null,
    orgId,
    amount: txn.amount,
    type: txn.type,
    description: txn.description,
    submittedBy: recipientWallet,
    timestamp: createdIso,
    documentHash: txn.documentHash || null,
  });
}

function computePayloadHash(payload) {
  return ethers.keccak256(ethers.toUtf8Bytes(payload));
}

/**
 * H-17: Before retrying a previously broadcast transaction, inspect its on-chain receipt
 * and mempool status by hash to prevent duplicate on-chain anchoring.
 */
async function reconcilePendingTxReceipt(txHash, pendingSince = null) {
  if (!txHash || !/^0x[0-9a-fA-F]{64}$/.test(String(txHash))) {
    return { state: "none" };
  }

  const receipt = await getReceiptByHash(txHash);
  if (receipt) {
    if (Number(receipt.status) === 1) {
      return {
        state: "confirmed",
        blockchainTxHash: receipt.hash,
        onChainTxId: parseRecordedTxIdFromReceipt(receipt),
      };
    }
    return { state: "reverted", blockchainTxHash: receipt.hash };
  }

  // Receipt not mined yet — check mempool before deciding whether it was dropped
  const pendingTx = await getTransactionByHash(txHash);
  if (pendingTx) {
    return { state: "pending", blockchainTxHash: txHash };
  }

  const ageMs = pendingSince ? Date.now() - new Date(pendingSince).getTime() : Infinity;
  if (ageMs < PENDING_TX_STALE_MS) {
    return { state: "pending", blockchainTxHash: txHash };
  }

  return { state: "dropped", blockchainTxHash: txHash };
}

function getConfiguredContractAddress() {
  return process.env.CONTRACT_ADDRESS || "";
}

function isBlockchainConfigured() {
  const addr = getConfiguredContractAddress();
  return Boolean(addr && ethers.isAddress(addr) && getRelayerWallet());
}

/**
 * Record a transaction reference on-chain via the centralized nonce-queued signer (M-13, H-17, L-20).
 *
 * @param {string} payload - Deterministic JSON string of off-chain transaction data
 * @param {number|string|bigint} amount - Positive integer amount
 * @param {string} toAddress - Valid non-zero checksummed recipient address
 * @param {boolean} isHighValue
 * @param {boolean} isEscrow
 * @param {object} [options]
 * @param {Function} [options.onBroadcast] - async ({ txHash, dataHash }) => void
 */
const recordTransactionOnChain = async (
  payload,
  amount,
  toAddress,
  isHighValue,
  isEscrow,
  options = {}
) => {
  const contractAddress = getConfiguredContractAddress();
  if (!contractAddress || !ethers.isAddress(contractAddress) || !getRelayerWallet()) {
    return { skipped: true, reason: "Blockchain not configured" };
  }

  const integerAmount = BigInt(parsePositiveIntegerAmount(amount, "amount"));
  const checksumTo = normalizeChecksumAddress(toAddress, "toAddress");
  const dataHash = computePayloadHash(payload);

  const { receipt } = await sendManagedTransaction(
    async ({ wallet, nonce }) => {
      const contract = new ethers.Contract(
        ethers.getAddress(contractAddress),
        ChainBudgetABI.abi,
        wallet
      );
      return contract.recordTransaction(
        dataHash,
        integerAmount,
        checksumTo,
        Boolean(isHighValue),
        Boolean(isEscrow),
        { nonce }
      );
    },
    {
      waitForReceipt: true,
      timeoutMs: 60000,
      timeoutLabel: "Blockchain transaction timeout (60s)",
      onBroadcast: options.onBroadcast
        ? async (txResponse) => options.onBroadcast({ txHash: txResponse.hash, dataHash })
        : null,
    }
  );

  const onChainTxId = parseRecordedTxIdFromReceipt(receipt);

  return {
    onChainTxId,
    blockchainTxHash: receipt.hash,
    dataHash,
  };
};

/**
 * Submit an approval on-chain via the centralized nonce-queued signer (M-13, L-20).
 */
const submitApprovalOnChain = async (onChainTxId) => {
  const contractAddress = getConfiguredContractAddress();
  if (!contractAddress || !ethers.isAddress(contractAddress) || !getRelayerWallet()) {
    return { skipped: true, reason: "Blockchain not configured" };
  }

  const { receipt } = await sendManagedTransaction(
    async ({ wallet, nonce }) => {
      const contract = new ethers.Contract(
        ethers.getAddress(contractAddress),
        ChainBudgetABI.abi,
        wallet
      );
      return contract.submitApproval(onChainTxId, { nonce });
    },
    {
      waitForReceipt: true,
      timeoutMs: 60000,
      timeoutLabel: "Blockchain transaction timeout (60s)",
    }
  );

  return { blockchainTxHash: receipt.hash };
};

/**
 * Fetch on-chain transaction record (read-only).
 */
const getOnChainTransaction = async (onChainTxId) => {
  const contractAddress = getConfiguredContractAddress();
  if (!contractAddress || !ethers.isAddress(contractAddress)) return null;
  const contract = getRelayerContract(contractAddress, ChainBudgetABI.abi)
    || new ethers.Contract(ethers.getAddress(contractAddress), ChainBudgetABI.abi, getProvider());
  return contract.getTransaction(onChainTxId);
};

/**
 * Release escrow funds (payer approval or cryptographic payee signature) via centralized signer (M-13, L-20, M-20).
 */
const releaseEscrowOnChain = async (onChainTxId, { mode = "payer", payeeSig = null } = {}) => {
  const contractAddress = getConfiguredContractAddress();
  if (!contractAddress || !ethers.isAddress(contractAddress) || !getRelayerWallet()) {
    return { skipped: true, reason: "Blockchain not configured" };
  }

  if (mode === "payee_evidence") {
    throw new Error(
      "recordOffchainPayeeConfirmation has been removed (M-20). On-chain payee release requires a cryptographic payeeSig; disputes must use Multisig Safe resolveEscrowDispute."
    );
  }
  if (mode === "payee_signature" && !payeeSig) {
    throw new Error("payeeSig is required for on-chain payee escrow release.");
  }

  const { receipt } = await sendManagedTransaction(
    async ({ wallet, nonce }) => {
      const contract = new ethers.Contract(
        ethers.getAddress(contractAddress),
        ChainBudgetABI.abi,
        wallet
      );
      if (mode === "payee_signature") {
        return contract.releaseEscrowWithPayeeSignature(onChainTxId, payeeSig, { nonce });
      }
      return contract.releaseEscrow(onChainTxId, { nonce });
    },
    {
      waitForReceipt: true,
      timeoutMs: 60000,
      timeoutLabel: "Blockchain transaction timeout (60s)",
    }
  );

  return { blockchainTxHash: receipt.hash };
};

module.exports = {
  PENDING_TX_STALE_MS,
  buildTransactionPayload,
  computePayloadHash,
  parseRecordedTxIdFromReceipt,
  reconcilePendingTxReceipt,
  isBlockchainConfigured,
  recordTransactionOnChain,
  submitApprovalOnChain,
  getOnChainTransaction,
  releaseEscrowOnChain,
};
