/**
 * contracts.ts
 *
 * Centralized, Build-Pinned Blockchain Protocol & Smart Contract Configuration.
 * Single Source of Truth (SSOT) across the Mobile Application (H-21, L-36).
 *
 * Contract addresses and chainId are pinned at build time (EXPO_PUBLIC_* with
 * verified Polygon Amoy defaults) and validated at module load so empty or
 * zero-address defaults fail loudly instead of silently signing against 0x0.
 */

import { ethers } from 'ethers';
import api from '../lib/api';

export interface ProtocolNetworkInfo {
  name: string;
  chainId: number;
  hexChainId: string;
  currency: string;
  rpcUrl: string;
  fallbackRpcUrls?: string[];
  explorerUrl: string;
  consensus: string;
}

export interface ProtocolContractsInfo {
  masterTreasury: string;
  daoGovernance: string;
  sbtMembership: string;
  orgRegistry: string;
}

export interface ProtocolRelayerInfo {
  status: string;
  type: string;
}

export interface LiveProtocolResponse {
  success: boolean;
  network: ProtocolNetworkInfo;
  contracts: ProtocolContractsInfo;
  relayer: ProtocolRelayerInfo;
}

const DEFAULT_PINNED_CONTRACTS = {
  masterTreasury: '0x74c97789DE735acb597C06141614687ece109F69',
  daoGovernance: '0x103415f1784522D4F5AA4b67B713d8A6C13826C5',
  sbtMembership: '0x19c7a1CdE4d9f8b9805BA0578241c67a4c114882',
  orgRegistry: '0x84521591E17a046513829fC4bdCCD54Ad7b6E11C',
} as const;

export const PINNED_CHAIN_ID = (() => {
  const parsed = Number(process.env.EXPO_PUBLIC_CHAIN_ID || 80002);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error('[Contracts] Invalid pinned chainId configuration.');
  }
  return parsed;
})();

export function requirePinnedContractAddress(raw: string | undefined, label: string): string {
  const candidate = (raw || '').trim();
  if (!candidate || !ethers.isAddress(candidate) || ethers.getAddress(candidate) === ethers.ZeroAddress) {
    throw new Error(`[Contracts] Missing or invalid pinned contract address for ${label}.`);
  }
  return ethers.getAddress(candidate);
}

export const PINNED_PHP_TO_WEI_RATE = (() => {
  const raw = (process.env.EXPO_PUBLIC_PHP_TO_WEI_RATE || '1000000000000').trim();
  if (!/^\d+$/.test(raw) || BigInt(raw) <= BigInt(0)) {
    throw new Error('[Contracts] Invalid EXPO_PUBLIC_PHP_TO_WEI_RATE configuration.');
  }
  return raw;
})();

// ── Pinned Single Source of Truth Configuration ───────────────────────────────
export const PROTOCOL_CONFIG: LiveProtocolResponse = {
  success: true,
  network: {
    name: 'Polygon Amoy (POS Testnet)',
    chainId: PINNED_CHAIN_ID,
    hexChainId: `0x${PINNED_CHAIN_ID.toString(16)}`,
    currency: 'POL (Polygon Ecosystem Token)',
    rpcUrl: process.env.EXPO_PUBLIC_AMOY_RPC || 'https://polygon-amoy-bor-rpc.publicnode.com',
    fallbackRpcUrls: ['https://polygon-amoy.drpc.org', 'https://rpc-amoy.polygon.technology'],
    explorerUrl: process.env.EXPO_PUBLIC_EXPLORER_URL || 'https://amoy.polygonscan.com',
    consensus: 'Bor + Heimdall (Proof-of-Stake)',
  },
  contracts: {
    masterTreasury: requirePinnedContractAddress(
      process.env.EXPO_PUBLIC_CONTRACT_ADDRESS || DEFAULT_PINNED_CONTRACTS.masterTreasury,
      'masterTreasury'
    ),
    daoGovernance: requirePinnedContractAddress(
      process.env.EXPO_PUBLIC_DAO_CONTRACT_ADDRESS || DEFAULT_PINNED_CONTRACTS.daoGovernance,
      'daoGovernance'
    ),
    sbtMembership: requirePinnedContractAddress(
      process.env.EXPO_PUBLIC_SBT_CONTRACT_ADDRESS || DEFAULT_PINNED_CONTRACTS.sbtMembership,
      'sbtMembership'
    ),
    orgRegistry: requirePinnedContractAddress(
      process.env.EXPO_PUBLIC_ORG_REGISTRY_ADDRESS || DEFAULT_PINNED_CONTRACTS.orgRegistry,
      'orgRegistry'
    ),
  },
  relayer: {
    status: 'Active',
    type: 'Sponsored Gasless Meta-Tx',
  },
};

/**
 * Generates an explorer link for any smart contract or wallet address.
 */
export function getExplorerAddressUrl(address: string, baseUrl = PROTOCOL_CONFIG.network.explorerUrl): string {
  const cleanAddr =
    address && ethers.isAddress(address) && ethers.getAddress(address) !== ethers.ZeroAddress
      ? ethers.getAddress(address)
      : PROTOCOL_CONFIG.contracts.masterTreasury;
  return `${baseUrl}/address/${encodeURIComponent(cleanAddr)}`;
}

/**
 * Generates an explorer link for any on-chain transaction hash.
 */
export function getExplorerTxUrl(txHash: string, baseUrl = PROTOCOL_CONFIG.network.explorerUrl): string {
  const cleanHash = (txHash || '').trim();
  return `${baseUrl}/tx/${encodeURIComponent(cleanHash)}`;
}

/**
 * Fetches live protocol status from the backend for telemetry display, while keeping
 * signing-critical contract addresses and chainId strictly pinned to build constants (H-21).
 */
export async function fetchLiveProtocolConfig(): Promise<LiveProtocolResponse> {
  try {
    const res = await api.get('/public/protocol');
    if (res.data && res.data.success) {
      return {
        ...PROTOCOL_CONFIG,
        relayer: res.data.relayer || PROTOCOL_CONFIG.relayer,
      };
    }
  } catch {
    // Graceful offline fallback
  }

  return PROTOCOL_CONFIG;
}
