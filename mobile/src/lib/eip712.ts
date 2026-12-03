/**
 * eip712.ts — Canonical EIP-712 Approval Domain & Typed Data Builder (Mobile)
 *
 * Mirrors backend/src/utils/eip712.js, frontend/src/lib/eip712.ts, and
 * contracts/contracts/ChainBudgetTreasury.sol:
 *   EIP712("ChainBudget", "1")
 *   Approval(string action,string txId,string amount,string description,address to,uint256 amountWei,uint256 deadline)
 */

import { ethers } from 'ethers';
import { PINNED_CHAIN_ID, PINNED_PHP_TO_WEI_RATE, PROTOCOL_CONFIG } from '../config/contracts';

export const EIP712_DOMAIN_NAME = 'ChainBudget';
export const EIP712_DOMAIN_VERSION = '1';
export const DEFAULT_CHAIN_ID = 80002;

export const APPROVAL_TYPES = {
  Approval: [
    { name: 'action', type: 'string' },
    { name: 'txId', type: 'string' },
    { name: 'amount', type: 'string' },
    { name: 'description', type: 'string' },
    { name: 'to', type: 'address' },
    { name: 'amountWei', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
};

export interface ApprovalDomain {
  name: string;
  version: string;
  chainId: number;
  verifyingContract: string;
}

export interface ApprovalMessage {
  action: string;
  txId: string;
  amount: string;
  description: string;
  to: string;
  amountWei: string;
  deadline: number;
}

export function getConfiguredChainId(): number {
  return PINNED_CHAIN_ID;
}

/**
 * H-20: Converts integer PHP amount to real uint256 wei using server-persisted `amountWei`
 * or the pinned `PINNED_PHP_TO_WEI_RATE` (never passes raw PHP integers directly as wei).
 */
export function resolveApprovalAmountWei(
  amount: number | string | bigint,
  serverAmountWei?: number | string | bigint | null
): string {
  if (serverAmountWei !== undefined && serverAmountWei !== null && String(serverAmountWei).trim() !== '') {
    const normalized = parsePositiveIntegerAmount(serverAmountWei, 'amountWei');
    return normalized;
  }
  const base = BigInt(parsePositiveIntegerAmount(amount, 'amount'));
  return (base * BigInt(PINNED_PHP_TO_WEI_RATE)).toString();
}

export function isValidNonZeroAddress(addr?: string | null): addr is string {
  if (!addr || typeof addr !== 'string') return false;
  if (!ethers.isAddress(addr)) return false;
  return ethers.getAddress(addr) !== ethers.ZeroAddress;
}

export function normalizeChecksumAddress(addr: string | null | undefined, fieldName = 'address'): string {
  if (!isValidNonZeroAddress(addr)) {
    throw new Error(`Valid non-zero Ethereum address is required for ${fieldName}.`);
  }
  return ethers.getAddress(addr);
}

export function resolveVerifyingContract(
  orgContractAddress?: string | null,
  fallbackContractAddress: string = PROTOCOL_CONFIG.contracts.masterTreasury
): string {
  if (isValidNonZeroAddress(orgContractAddress)) {
    return ethers.getAddress(orgContractAddress);
  }
  if (isValidNonZeroAddress(fallbackContractAddress)) {
    return ethers.getAddress(fallbackContractAddress);
  }
  throw new Error('Organization treasury or master contract address is not configured for EIP-712 signing.');
}

export function parsePositiveIntegerAmount(value: number | string | bigint, fieldName = 'amount'): string {
  if (typeof value === 'bigint') {
    if (value <= BigInt(0)) throw new Error(`${fieldName} must be a positive integer.`);
    return value.toString();
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new Error(`${fieldName} must be a positive whole-number integer.`);
    }
    return String(value);
  }
  const trimmed = String(value).trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`${fieldName} must be a positive integer without decimals.`);
  }
  const asBigInt = BigInt(trimmed);
  if (asBigInt <= BigInt(0)) throw new Error(`${fieldName} must be greater than zero.`);
  return asBigInt.toString();
}

export function buildApprovalDomain(params: {
  chainId?: number;
  verifyingContract: string;
}): ApprovalDomain {
  const parsedChainId = params.chainId ?? getConfiguredChainId();
  if (!Number.isSafeInteger(parsedChainId) || parsedChainId <= 0) {
    throw new Error('Valid positive integer chainId is required for EIP-712 domain.');
  }
  return {
    name: EIP712_DOMAIN_NAME,
    version: EIP712_DOMAIN_VERSION,
    chainId: parsedChainId,
    verifyingContract: normalizeChecksumAddress(params.verifyingContract, 'verifyingContract'),
  };
}

export function buildApprovalMessage(params: {
  action: string;
  txId: string;
  amount: number | string | bigint;
  amountWei?: number | string | bigint;
  description?: string;
  to: string;
  deadline: number;
}): ApprovalMessage {
  if (!params.action) throw new Error('action is required for EIP-712 approval.');
  if (!params.txId) throw new Error('txId is required for EIP-712 approval.');
  if (!Number.isSafeInteger(params.deadline) || params.deadline <= 0) {
    throw new Error('Transaction is missing a valid approvalDeadline and cannot be signed.');
  }

  const normalizedAmount = parsePositiveIntegerAmount(params.amount, 'amount');
  const normalizedAmountWei = parsePositiveIntegerAmount(
    params.amountWei !== undefined && String(params.amountWei).trim() !== ''
      ? params.amountWei
      : normalizedAmount,
    'amountWei'
  );

  return {
    action: params.action,
    txId: String(params.txId),
    amount: normalizedAmount,
    description: params.description || '',
    to: normalizeChecksumAddress(params.to, 'recipient wallet (to)'),
    amountWei: normalizedAmountWei,
    deadline: params.deadline,
  };
}

export function buildApprovalTypedData(params: {
  chainId?: number;
  verifyingContract: string;
  action: string;
  txId: string;
  amount: number | string | bigint;
  amountWei?: number | string | bigint;
  description?: string;
  to: string;
  deadline: number;
}) {
  return {
    domain: buildApprovalDomain({
      chainId: params.chainId,
      verifyingContract: params.verifyingContract,
    }),
    types: APPROVAL_TYPES,
    message: buildApprovalMessage(params),
  };
}
