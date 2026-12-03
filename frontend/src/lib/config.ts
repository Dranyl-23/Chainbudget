/**
 * Centralized frontend configuration (L-19).
 *
 * All environment-dependent URLs, chain IDs, RPC endpoints, and contract
 * addresses live in this single module using one canonical backend env var
 * (`NEXT_PUBLIC_BACKEND_URL`).
 */

function normalizeOrigin(raw?: string): string {
  if (!raw) return "";
  return raw
    .trim()
    .replace(/\/api\/:path\*$/i, "")
    .replace(/\/api\/?$/i, "")
    .replace(/\/+$/, "");
}

const DEFAULT_BACKEND_ORIGIN =
  process.env.NODE_ENV === "development"
    ? "http://127.0.0.1:5001"
    : "https://chainbudget-api.fly.dev";

/** Canonical public web application origin for SEO metadata, redirects, and invite links. */
export const APP_URL =
  normalizeOrigin(process.env.NEXT_PUBLIC_APP_URL) || "https://www.chainbudget.cc";

/** Canonical backend origin (no trailing `/api` or `/`) for Socket.IO, uploads, and server proxies. */
export const BACKEND_URL =
  normalizeOrigin(process.env.NEXT_PUBLIC_BACKEND_URL) || DEFAULT_BACKEND_ORIGIN;

/** Canonical backend REST API base URL (used by server-side Next.js routes & middleware). */
export const BACKEND_API_URL = `${BACKEND_URL}/api`;

/** Target EVM chain ID (decimal). Configured via `NEXT_PUBLIC_CHAIN_ID`, defaults to Polygon Amoy (80002). */
const parsedChainId = Number(process.env.NEXT_PUBLIC_CHAIN_ID);
export const TARGET_CHAIN_ID =
  Number.isSafeInteger(parsedChainId) && parsedChainId > 0 ? parsedChainId : 80002;

/** Target EVM chain ID as 0x-prefixed hex string (e.g. "0x13882"). */
export const TARGET_CHAIN_ID_HEX = `0x${TARGET_CHAIN_ID.toString(16)}`;

/** Target network metadata for wallet_addEthereumChain prompts. */
export const TARGET_CHAIN_NAME =
  TARGET_CHAIN_ID === 80002 ? "Polygon Amoy Testnet" : `Chain ${TARGET_CHAIN_ID}`;

/** Explorer base URL (configured via `NEXT_PUBLIC_EXPLORER_URL`). */
export const EXPLORER_BASE_URL = (
  process.env.NEXT_PUBLIC_EXPLORER_URL || "https://amoy.polygonscan.com"
).replace(/\/+$/, "");

/** IPFS public gateway base URL (configured via `NEXT_PUBLIC_IPFS_GATEWAY_URL`). */
export const IPFS_GATEWAY_URL = (
  process.env.NEXT_PUBLIC_IPFS_GATEWAY_URL || "https://gateway.pinata.cloud/ipfs"
).replace(/\/+$/, "");

/** Ordered list of JSON-RPC endpoints (primary from `NEXT_PUBLIC_RPC_URL` + Amoy fallbacks). */
export const RPC_ENDPOINTS: readonly string[] = [
  process.env.NEXT_PUBLIC_RPC_URL,
  "https://rpc-amoy.polygon.technology",
  "https://polygon-amoy.drpc.org",
  "https://rpc.ankr.com/polygon_amoy",
  "https://polygon-amoy-bor-rpc.publicnode.com",
  "https://1rpc.io/amoy",
  "https://polygon-amoy.gateway.tenderly.co",
].filter((u): u is string => Boolean(u && u.trim()));

export const PRIMARY_RPC_URL = RPC_ENDPOINTS[0] || "https://rpc-amoy.polygon.technology";

/** Master ChainBudget Smart Contract Address (configured via `NEXT_PUBLIC_CONTRACT_ADDRESS`). */
export const MASTER_CONTRACT_ADDRESS =
  process.env.NEXT_PUBLIC_CONTRACT_ADDRESS?.trim() || "";

/** ChainBudgetDAO Smart Contract Address (configured via `NEXT_PUBLIC_DAO_CONTRACT_ADDRESS`). */
export const DAO_CONTRACT_ADDRESS =
  process.env.NEXT_PUBLIC_DAO_CONTRACT_ADDRESS?.trim() || "";

/**
 * Generates an explorer link for any smart contract or wallet address.
 */
export function getExplorerAddressUrl(address?: string | null): string {
  const cleanAddr =
    address && address !== "0x0000000000000000000000000000000000000000"
      ? address.trim()
      : MASTER_CONTRACT_ADDRESS;
  return cleanAddr
    ? `${EXPLORER_BASE_URL}/address/${encodeURIComponent(cleanAddr)}`
    : EXPLORER_BASE_URL;
}

/**
 * Generates an explorer link for any on-chain transaction hash.
 */
export function getExplorerTxUrl(txHash?: string | null): string {
  return txHash
    ? `${EXPLORER_BASE_URL}/tx/${encodeURIComponent(txHash.trim())}`
    : EXPLORER_BASE_URL;
}

/**
 * Generates a public IPFS gateway URL for a validated CID.
 */
export function getIpfsGatewayUrl(cid?: string | null): string | null {
  if (!cid || typeof cid !== "string") return null;
  const trimmed = cid.trim();
  if (!/^[a-zA-Z0-9_-]{8,128}$/.test(trimmed)) return null;
  return `${IPFS_GATEWAY_URL}/${encodeURIComponent(trimmed)}`;
}

const SAFE_IMAGE_DATA_URL_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[a-zA-Z0-9+/=]+$/i;

/**
 * Resolves a media URL (avatar / org emblem / chat image) for `<img src>` or `<Image src>`.
 * Rejects `javascript:`, `vbscript:`, and `data:image/svg+xml`.
 */
export function resolveMediaUrl(url?: string | null): string | null {
  if (!url || typeof url !== "string") return null;
  const trimmed = url.trim();
  if (!trimmed || trimmed === "null" || trimmed === "undefined") return null;

  if (SAFE_IMAGE_DATA_URL_RE.test(trimmed)) return trimmed;
  if (trimmed.startsWith("blob:")) return trimmed;

  if (trimmed.startsWith("ipfs://")) {
    const cidPath = trimmed.slice("ipfs://".length).replace(/^\/+/, "");
    return cidPath ? `${IPFS_GATEWAY_URL}/${cidPath}` : null;
  }

  if (trimmed.includes("localhost:5001") || trimmed.includes("127.0.0.1:5001")) {
    return trimmed.replace(/https?:\/\/(localhost|127\.0\.0\.1):5001/, BACKEND_URL);
  }

  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return `${BACKEND_URL}${trimmed}`;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:") return parsed.toString();
    if (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    ) {
      return parsed.toString();
    }
  } catch {
    // Invalid URL
  }

  return null;
}

/**
 * Backward-compatible alias for safely resolving a document/receipt URL.
 * Rejects unsafe schemes (`javascript:`, `data:`, `vbscript:`).
 */
export function resolveDocumentUrl(url?: string | null): string {
  if (!url || typeof url !== "string") return "";
  const trimmed = url.trim();
  if (!trimmed) return "";

  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return `${BACKEND_URL}${trimmed}`;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:") return parsed.toString();
    if (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    ) {
      return parsed.toString();
    }
  } catch {
    // Reject non-URLs or dangerous schemes
  }

  return "";
}
