import { ethers } from "ethers";
import { RPC_ENDPOINTS, TARGET_CHAIN_ID, TARGET_CHAIN_ID_HEX } from "./config";

/**
 * Resilient JSON-RPC provider for the configured ChainBudget EVM network (L-18 / L-19).
 *
 * - Uses centralized `TARGET_CHAIN_ID` and `RPC_ENDPOINTS` from `config.ts`.
 * - Rotates RPC endpoints ONLY on transient network, timeout, CORS, or 429/5xx errors.
 * - Treats "Transaction not found" and deterministic RPC/application errors as terminal
 *   without needlessly rotating through healthy nodes.
 */

export const AMOY_RPC_ENDPOINTS = RPC_ENDPOINTS;

export class RpcNotFoundError extends Error {
  readonly isTerminal = true;
  readonly code = "RPC_NOT_FOUND";
  constructor(message = "Transaction not found on the blockchain network.") {
    super(message);
    this.name = "RpcNotFoundError";
  }
}

const TRANSIENT_ERROR_CODES = new Set([
  "NETWORK_ERROR",
  "TIMEOUT",
  "SERVER_ERROR",
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ABORT_ERR",
]);

const TRANSIENT_MESSAGE_RE =
  /timeout|timed out|failed to fetch|networkerror|network error|load failed|cors|econnreset|econnrefused|etimedout|socket hang up|429|too many requests|rate limit|502|503|504|bad gateway|service unavailable|gateway timeout|aborted/i;

/**
 * Returns `true` ONLY for transient transport/timeout/rate-limit/5xx errors where
 * rotating to another RPC node is appropriate. Deterministic errors (invalid args,
 * revert, or terminal "not found") return `false`.
 */
export function isRpcNetworkOrTimeoutError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof RpcNotFoundError) return false;

  if (typeof err === "object" && err !== null) {
    const obj = err as {
      isTerminal?: boolean;
      code?: string | number;
      name?: string;
      message?: string;
      status?: number;
      info?: { responseStatus?: string };
    };
    if (obj.isTerminal) return false;
    if (obj.name === "AbortError") return true;
    if (typeof obj.code === "string" && TRANSIENT_ERROR_CODES.has(obj.code.toUpperCase())) {
      return true;
    }
    if (typeof obj.status === "number" && (obj.status === 429 || obj.status >= 500)) {
      return true;
    }
    const statusText = obj.info?.responseStatus || "";
    if (/\b(429|500|502|503|504)\b/.test(statusText)) {
      return true;
    }
    if (typeof obj.message === "string" && TRANSIENT_MESSAGE_RE.test(obj.message)) {
      return true;
    }
  } else if (typeof err === "string" && TRANSIENT_MESSAGE_RE.test(err)) {
    return true;
  }

  return false;
}

let _currentRpcIndex = 0;
let _provider: ethers.JsonRpcProvider | null = null;

function createProviderForUrl(url: string): ethers.JsonRpcProvider {
  const req = new ethers.FetchRequest(url);
  req.timeout = 7000; // 7-second timeout per RPC attempt
  return new ethers.JsonRpcProvider(req, TARGET_CHAIN_ID, { staticNetwork: true });
}

export function getAmoyProvider(): ethers.JsonRpcProvider {
  if (!_provider) {
    const url = AMOY_RPC_ENDPOINTS[_currentRpcIndex % AMOY_RPC_ENDPOINTS.length];
    _provider = createProviderForUrl(url);
  }
  return _provider;
}

/** Rotates to the next available RPC endpoint if the current one fails with a network/timeout error. */
export function rotateAmoyProvider(): ethers.JsonRpcProvider {
  _currentRpcIndex = (_currentRpcIndex + 1) % AMOY_RPC_ENDPOINTS.length;
  const nextUrl = AMOY_RPC_ENDPOINTS[_currentRpcIndex];
  _provider = createProviderForUrl(nextUrl);
  return _provider;
}

/**
 * Executes an async RPC operation with automatic rotation across candidate endpoints
 * ONLY on network/timeout/5xx/rate-limit errors. Terminal / non-network errors are
 * rethrown immediately without rotating.
 */
export async function executeWithRpcFallback<T>(
  operation: (provider: ethers.JsonRpcProvider) => Promise<T>
): Promise<T> {
  let lastError: unknown = null;
  const total = AMOY_RPC_ENDPOINTS.length;

  for (let attempt = 0; attempt < total; attempt++) {
    const provider = getAmoyProvider();
    try {
      return await operation(provider);
    } catch (err: unknown) {
      if (!isRpcNetworkOrTimeoutError(err)) {
        throw err;
      }
      lastError = err;
      rotateAmoyProvider();
    }
  }

  throw lastError || new Error("All RPC endpoints failed due to network or timeout errors");
}

/**
 * Fetches native balance on the configured network with multi-RPC fallback.
 */
export async function fetchAmoyBalance(address: string): Promise<bigint> {
  return executeWithRpcFallback(async (provider) => {
    return await provider.getBalance(address);
  });
}

export interface TxDetails {
  status: "success" | "failed" | "pending";
  blockNumber?: number;
  timestamp?: string;
  from?: string;
  to?: string;
  gasFee?: string;
}

/**
 * Resilient transaction fetcher:
 * 1. Tries `window.ethereum` if connected to `TARGET_CHAIN_ID` (0 CORS).
 * 2. Tries public RPC rotation ONLY on transient network/timeout errors; treats
 *    a healthy node's "not found" response as terminal (`RpcNotFoundError`).
 * 3. Falls back to the Next.js server-side proxy (`/api/rpc/tx?hash=...`) ONLY
 *    when client-side RPC attempts fail due to network/CORS/ad-blocker errors.
 */
export async function fetchTxWithFallback(txHash: string): Promise<TxDetails> {
  // Strategy 1: If browser has window.ethereum on TARGET_CHAIN_ID, try directly
  if (typeof window !== "undefined") {
    try {
      const eth = (
        window as unknown as {
          ethereum?: { request: (args: { method: string }) => Promise<string> };
        }
      ).ethereum;
      if (eth && typeof eth.request === "function") {
        const chainId = await eth.request({ method: "eth_chainId" }).catch(() => null);
        const matchesConfiguredChain =
          chainId !== null &&
          (chainId.toLowerCase() === TARGET_CHAIN_ID_HEX.toLowerCase() ||
            Number(chainId) === TARGET_CHAIN_ID);

        if (matchesConfiguredChain) {
          const walletProvider = new ethers.BrowserProvider(
            eth as unknown as ethers.Eip1193Provider
          );
          const [tx, receipt] = await Promise.all([
            walletProvider.getTransaction(txHash),
            walletProvider.getTransactionReceipt(txHash),
          ]);
          if (tx || receipt) {
            return await formatTxDetails(tx, receipt, walletProvider);
          }
        }
      }
    } catch {
      // Continue to RPC strategy
    }
  }

  // Strategy 2: Multi-RPC client rotation (network/timeout errors only)
  try {
    return await executeWithRpcFallback(async (provider) => {
      const [tx, receipt] = await Promise.all([
        provider.getTransaction(txHash),
        provider.getTransactionReceipt(txHash),
      ]);

      if (!tx && !receipt) {
        // Healthy RPC node explicitly returned null for both tx and receipt -> terminal
        throw new RpcNotFoundError("Transaction not found on the blockchain network.");
      }

      return await formatTxDetails(tx, receipt, provider);
    });
  } catch (clientErr) {
    if (clientErr instanceof RpcNotFoundError) {
      throw clientErr;
    }
    if (!isRpcNetworkOrTimeoutError(clientErr)) {
      throw clientErr;
    }
    console.warn(
      "[RPC] Client-side fetch failed due to network/CORS error, attempting server proxy fallback...",
      clientErr
    );
  }

  // Strategy 3: Server-side proxy route (/api/rpc/tx) for browser CORS / ad-blocker blocks
  try {
    const res = await fetch(`/api/rpc/tx?hash=${encodeURIComponent(txHash)}`, {
      cache: "no-store",
    });
    if (res.ok) {
      const data = await res.json();
      return data as TxDetails;
    }
    if (res.status === 404) {
      throw new RpcNotFoundError("Transaction not found on the blockchain network.");
    }
  } catch (proxyErr) {
    if (proxyErr instanceof RpcNotFoundError) {
      throw proxyErr;
    }
    console.error("[RPC] Server proxy failed:", proxyErr);
  }

  throw new Error(
    "Unable to fetch live transaction data. Public RPC nodes may be experiencing high congestion."
  );
}

async function formatTxDetails(
  tx: ethers.TransactionResponse | null,
  receipt: ethers.TransactionReceipt | null,
  provider: ethers.Provider
): Promise<TxDetails> {
  if (!receipt && !tx) {
    return { status: "pending" };
  }

  if (!receipt) {
    return {
      status: "pending",
      from: tx?.from,
      to: tx?.to || "Contract Creation",
    };
  }

  let timestampStr = "Unknown";
  if (receipt.blockNumber) {
    try {
      const block = await provider.getBlock(receipt.blockNumber);
      if (block) {
        timestampStr = new Date(block.timestamp * 1000).toLocaleString("en-US", {
          month: "short",
          day: "numeric",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        });
      }
    } catch {
      // Block timestamp is optional
    }
  }

  let gasFeeStr = "0.000000";
  try {
    const gasUsed = receipt.gasUsed;
    const effectiveGasPrice = receipt.gasPrice || tx?.gasPrice || BigInt(0);
    const feeWei = gasUsed * effectiveGasPrice;
    gasFeeStr = parseFloat(ethers.formatEther(feeWei)).toFixed(6);
  } catch {
    // Fallback
  }

  return {
    status: receipt.status === 1 ? "success" : "failed",
    blockNumber: receipt.blockNumber,
    timestamp: timestampStr,
    from: receipt.from || tx?.from,
    to: receipt.to || tx?.to || "Contract Creation",
    gasFee: `${gasFeeStr} POL`,
  };
}
