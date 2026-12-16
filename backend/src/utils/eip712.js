"use strict";

/**
 * eip712.js — Canonical EIP-712 Approval Domain, Types & Integer Amount Helpers
 *
 * Shared source of truth for backend signature verification and relayer execution.
 * Mirrors frontend/src/lib/eip712.ts and mobile/src/lib/eip712.ts, and matches
 * contracts/contracts/ChainBudgetTreasury.sol:
 *   EIP712("ChainBudget", "1")
 *   Approval(string action,string txId,string amount,string description,address to,uint256 amountWei,uint256 deadline)
 */

const path = require("path");
let ethers;
try {
  ({ ethers } = require("ethers"));
} catch {
  // Support cross-package imports (e.g. contracts Hardhat CI job where only contracts/node_modules is installed)
  ({ ethers } = require(require.resolve("ethers", {
    paths: [process.cwd(), path.resolve(__dirname, "../../../contracts/node_modules")],
  })));
}

const EIP712_DOMAIN_NAME = "ChainBudget";
const EIP712_DOMAIN_VERSION = "1";
const DEFAULT_CHAIN_ID = 80002; // Polygon Amoy

const APPROVAL_TYPES = Object.freeze({
  Approval: [
    { name: "action", type: "string" },
    { name: "txId", type: "string" },
    { name: "amount", type: "string" },
    { name: "description", type: "string" },
    { name: "to", type: "address" },
    { name: "amountWei", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
});

function getConfiguredChainId() {
  const raw = process.env.CHAIN_ID || process.env.POLYGON_CHAIN_ID || DEFAULT_CHAIN_ID;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : DEFAULT_CHAIN_ID;
}

function isValidNonZeroAddress(addr) {
  if (!addr || typeof addr !== "string") return false;
  if (!ethers.isAddress(addr)) return false;
  return ethers.getAddress(addr) !== ethers.ZeroAddress;
}

function normalizeChecksumAddress(addr, fieldName = "address") {
  if (!isValidNonZeroAddress(addr)) {
    throw new Error(`Valid non-zero Ethereum address is required for ${fieldName}.`);
  }
  return ethers.getAddress(addr);
}

/**
 * Resolves the verifyingContract address for EIP-712 domain separation.
 * Prefers the organization's dedicated Treasury contractAddress, falling back
 * to the configured platform contract address only when the org has none.
 */
function resolveVerifyingContract(orgContractAddress, fallbackContractAddress = process.env.CONTRACT_ADDRESS) {
  if (isValidNonZeroAddress(orgContractAddress)) {
    return ethers.getAddress(orgContractAddress);
  }
  if (isValidNonZeroAddress(fallbackContractAddress)) {
    return ethers.getAddress(fallbackContractAddress);
  }
  throw new Error("Valid non-zero verifyingContract address is required for EIP-712 domain.");
}

/**
 * Validates and normalizes an integer minor-unit / wei amount to a canonical decimal string.
 * Rejects floats/decimals, NaN, Infinity, negative numbers, and zero (M-14).
 */
function parsePositiveIntegerAmount(value, fieldName = "amount") {
  if (typeof value === "bigint") {
    if (value <= 0n) {
      throw new Error(`${fieldName} must be a positive integer.`);
    }
    return value.toString();
  }
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new Error(`${fieldName} must be a positive whole-number integer.`);
    }
    return String(value);
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new Error(`${fieldName} must be a positive integer string without decimals.`);
    }
    const asBigInt = BigInt(trimmed);
    if (asBigInt <= 0n) {
      throw new Error(`${fieldName} must be greater than zero.`);
    }
    return asBigInt.toString();
  }
  throw new Error(`${fieldName} must be a positive integer.`);
}

/**
 * Computes canonical integer wei amount from a validated integer amount and optional PHP_TO_WEI_RATE.
 */
function computeAmountWei(integerAmount, rateRaw = process.env.PHP_TO_WEI_RATE) {
  const base = BigInt(parsePositiveIntegerAmount(integerAmount, "amount"));
  if (rateRaw !== undefined && rateRaw !== null && String(rateRaw).trim() !== "") {
    const rate = BigInt(parsePositiveIntegerAmount(String(rateRaw).trim(), "PHP_TO_WEI_RATE"));
    return (base * rate).toString();
  }
  return base.toString();
}

/**
 * Builds the canonical EIP-712 domain matching ChainBudgetTreasury.sol's eip712Domain().
 */
function buildApprovalDomain({ chainId, verifyingContract } = {}) {
  const parsedChainId = chainId !== undefined && chainId !== null
    ? Number(chainId)
    : getConfiguredChainId();

  if (!Number.isSafeInteger(parsedChainId) || parsedChainId <= 0) {
    throw new Error("Valid positive integer chainId is required for EIP-712 domain.");
  }

  return {
    name: EIP712_DOMAIN_NAME,
    version: EIP712_DOMAIN_VERSION,
    chainId: parsedChainId,
    verifyingContract: normalizeChecksumAddress(verifyingContract, "verifyingContract"),
  };
}

/**
 * Builds the canonical EIP-712 Approval message matching APPROVAL_TYPEHASH in ChainBudgetTreasury.sol.
 * Always requires a positive integer deadline (H-02), non-zero checksummed `to` (M-15),
 * and integer minor-unit / wei amounts (M-14).
 */
function buildApprovalMessage({ action, txId, amount, amountWei, description, to, deadline }) {
  if (!action || typeof action !== "string") {
    throw new Error("action is required for EIP-712 approval message.");
  }
  if (!txId || typeof txId !== "string") {
    throw new Error("txId is required for EIP-712 approval message.");
  }

  const parsedDeadline = Number(deadline);
  if (!Number.isSafeInteger(parsedDeadline) || parsedDeadline <= 0) {
    throw new Error("Valid positive integer deadline is required for EIP-712 approval message.");
  }

  const normalizedAmount = parsePositiveIntegerAmount(amount, "amount");
  const normalizedAmountWei = parsePositiveIntegerAmount(
    amountWei !== undefined && amountWei !== null && String(amountWei).trim() !== ""
      ? amountWei
      : normalizedAmount,
    "amountWei"
  );
  const checksumTo = normalizeChecksumAddress(to, "to");

  return {
    action,
    txId,
    amount: normalizedAmount,
    description: typeof description === "string" ? description : "",
    to: checksumTo,
    amountWei: normalizedAmountWei,
    deadline: parsedDeadline,
  };
}

function buildApprovalTypedData(params) {
  const domain = buildApprovalDomain({
    chainId: params.chainId,
    verifyingContract: params.verifyingContract,
  });
  const message = buildApprovalMessage(params);
  return {
    domain,
    types: APPROVAL_TYPES,
    message,
  };
}

module.exports = {
  EIP712_DOMAIN_NAME,
  EIP712_DOMAIN_VERSION,
  DEFAULT_CHAIN_ID,
  APPROVAL_TYPES,
  getConfiguredChainId,
  isValidNonZeroAddress,
  normalizeChecksumAddress,
  resolveVerifyingContract,
  parsePositiveIntegerAmount,
  computeAmountWei,
  buildApprovalDomain,
  buildApprovalMessage,
  buildApprovalTypedData,
};
