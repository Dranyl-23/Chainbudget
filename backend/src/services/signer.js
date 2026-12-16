"use strict";

/**
 * signer.js — Centralized Relayer Signer, RPC Failover, Nonce Queue & Timeout Helpers
 *
 * Addresses:
 *   - M-13: Single shared provider + wallet + serialized monotonic nonce queue across the entire backend
 *   - L-20: Timer-safe Promise.race timeout wrapper that always clears timers on settle
 */

const { ethers } = require("ethers");

const RPC_ENDPOINTS = [
  "https://polygon-amoy-bor-rpc.publicnode.com",
  "https://rpc-amoy.polygon.technology",
  "https://polygon-amoy.drpc.org",
];

let currentRpcIndex = 0;
let cachedProvider = null;
let cachedWallet = null;
let cachedKeyFingerprint = null;

// Serialized FIFO broadcast mutex + local monotonic pending nonce tracker
let nonceQueueTail = Promise.resolve();
let nextTrackedNonce = null;

// Optional test overrides (unit tests only)
let testOverrides = null;

/**
 * L-20: Race a promise against a deadline and ALWAYS clear the timeout handle on settle.
 */
function withTimeout(promise, timeoutMs, errorMessage = `Operation timed out (${timeoutMs}ms)`) {
  let timerId = null;
  const timeoutPromise = new Promise((_, reject) => {
    timerId = setTimeout(() => {
      reject(new Error(errorMessage));
    }, timeoutMs);
    if (timerId && typeof timerId.unref === "function") {
      timerId.unref();
    }
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
  });
}

function getChainId() {
  const raw = process.env.CHAIN_ID || process.env.POLYGON_CHAIN_ID || 80002;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 80002;
}

function getActiveRpcUrl() {
  const candidates = [];
  const envUrl = process.env.AMOY_RPC_URL || process.env.POLYGON_RPC_URL;
  if (envUrl && !envUrl.includes("tenderly")) {
    candidates.push(envUrl);
  }
  for (const url of RPC_ENDPOINTS) {
    if (!candidates.includes(url)) {
      candidates.push(url);
    }
  }
  return candidates[currentRpcIndex % candidates.length];
}

function getRelayerPrivateKey() {
  return process.env.BACKEND_WALLET_PRIVATE_KEY || process.env.BACKEND_PRIVATE_KEY || "";
}

function isTransportError(err) {
  const msg = String(err?.message || err || "").toLowerCase();
  return (
    msg.includes("timeout") ||
    msg.includes("timed out") ||
    msg.includes("network") ||
    msg.includes("econnrefused") ||
    msg.includes("econnreset") ||
    msg.includes("etimedout") ||
    msg.includes("fetch failed") ||
    msg.includes("502") ||
    msg.includes("503") ||
    msg.includes("504") ||
    msg.includes("rate limit") ||
    msg.includes("429")
  );
}

function rotateProvider() {
  currentRpcIndex++;
  cachedProvider = null;
  cachedWallet = null;
  cachedKeyFingerprint = null;
  nextTrackedNonce = null;
}

function resetSignerState() {
  currentRpcIndex = 0;
  cachedProvider = null;
  cachedWallet = null;
  cachedKeyFingerprint = null;
  nextTrackedNonce = null;
  nonceQueueTail = Promise.resolve();
  testOverrides = null;
}

function _setTestOverrides(overrides) {
  testOverrides = overrides || null;
  nextTrackedNonce = null;
  nonceQueueTail = Promise.resolve();
}

function getProvider({ forceRotate = false } = {}) {
  if (testOverrides?.provider) {
    return testOverrides.provider;
  }
  if (forceRotate) {
    rotateProvider();
  }
  if (!cachedProvider) {
    const rpcUrl = getActiveRpcUrl();
    cachedProvider = new ethers.JsonRpcProvider(rpcUrl, getChainId(), { staticNetwork: true });
  }
  return cachedProvider;
}

function getRelayerWallet({ forceRotate = false } = {}) {
  if (testOverrides?.wallet) {
    return testOverrides.wallet;
  }
  const privateKey = getRelayerPrivateKey();
  if (!privateKey) {
    return null;
  }
  if (forceRotate || cachedKeyFingerprint !== privateKey) {
    if (forceRotate) rotateProvider();
    cachedWallet = null;
    nextTrackedNonce = null;
  }
  if (!cachedWallet) {
    const provider = getProvider();
    cachedWallet = new ethers.Wallet(privateKey, provider);
    cachedKeyFingerprint = privateKey;
  }
  return cachedWallet;
}

function getRelayerContract(contractAddress, abi, { forceRotate = false } = {}) {
  if (!contractAddress || !ethers.isAddress(contractAddress)) {
    return null;
  }
  const wallet = getRelayerWallet({ forceRotate });
  if (!wallet) {
    return null;
  }
  return new ethers.Contract(ethers.getAddress(contractAddress), abi, wallet);
}

async function getRelayerBalance(timeoutMs = 15000) {
  const wallet = getRelayerWallet();
  if (!wallet) return null;
  const provider = wallet.provider || getProvider();
  const balanceWei = await withTimeout(
    provider.getBalance(wallet.address),
    timeoutMs,
    `Relayer balance lookup timed out (${timeoutMs / 1000}s)`
  );
  return {
    address: wallet.address,
    balanceWei,
    balancePol: Number(ethers.formatEther(balanceWei)),
  };
}

async function getReceiptByHash(txHash, timeoutMs = 15000) {
  if (!txHash || !/^0x[0-9a-fA-F]{64}$/.test(String(txHash))) {
    return null;
  }
  const provider = getProvider();
  return withTimeout(
    provider.getTransactionReceipt(txHash),
    timeoutMs,
    `RPC receipt lookup timed out (${timeoutMs / 1000}s)`
  );
}

async function getTransactionByHash(txHash, timeoutMs = 15000) {
  if (!txHash || !/^0x[0-9a-fA-F]{64}$/.test(String(txHash))) {
    return null;
  }
  const provider = getProvider();
  return withTimeout(
    provider.getTransaction(txHash),
    timeoutMs,
    `RPC transaction lookup timed out (${timeoutMs / 1000}s)`
  );
}

/**
 * M-13: Executes a blockchain write through a single serialized monotonic nonce queue.
 *
 * Only the nonce allocation + broadcast + optional `onBroadcast` persistence hook run inside
 * the serialized critical section. Waiting for block confirmation (`tx.wait()`) runs outside
 * the mutex so concurrent callers receive strictly increasing nonces without head-of-line
 * blocking on block confirmation latency.
 *
 * @param {Function} sendFn - async ({ wallet, provider, nonce }) => txResponse
 * @param {object} [options]
 * @param {boolean} [options.waitForReceipt=true]
 * @param {number} [options.timeoutMs=60000]
 * @param {string} [options.timeoutLabel="Blockchain transaction timeout (60s)"]
 * @param {Function} [options.onBroadcast] - async (txResponse) => void (persists pending hash before wait)
 * @returns {Promise<{ txResponse: object, receipt: object|null, nonce: number }>}
 */
async function sendManagedTransaction(sendFn, options = {}) {
  const {
    waitForReceipt = true,
    timeoutMs = 60000,
    timeoutLabel = `Blockchain transaction timeout (${Math.round(timeoutMs / 1000)}s)`,
    onBroadcast = null,
  } = options;

  let releaseLock;
  const prevTail = nonceQueueTail;
  nonceQueueTail = new Promise((resolve) => {
    releaseLock = resolve;
  });

  await prevTail;

  let txResponse;
  let allocatedNonce;

  try {
    const wallet = getRelayerWallet();
    if (!wallet) {
      throw new Error("Relayer wallet not configured (BACKEND_WALLET_PRIVATE_KEY missing)");
    }
    const provider = wallet.provider || getProvider();

    const onChainPending = Number(
      await withTimeout(
        provider.getTransactionCount(wallet.address, "pending"),
        15000,
        "Nonce lookup timed out (15s)"
      )
    );

    allocatedNonce =
      nextTrackedNonce !== null && nextTrackedNonce > onChainPending
        ? nextTrackedNonce
        : onChainPending;

    txResponse = await withTimeout(
      sendFn({ wallet, provider, nonce: allocatedNonce }),
      Math.min(timeoutMs, 35000),
      "Relayer broadcast timed out"
    );
    if (!txResponse || !txResponse.hash) {
      throw new Error("Relayer broadcast returned an invalid transaction response");
    }

    // Broadcast accepted by RPC: advance local monotonic nonce counter immediately
    nextTrackedNonce = allocatedNonce + 1;

    // Persist pending marker/hash BEFORE releasing lock or waiting for confirmation (H-17)
    // Do NOT reset nextTrackedNonce if DB callback fails after broadcast already succeeded.
    if (typeof onBroadcast === "function") {
      try {
        await withTimeout(onBroadcast(txResponse), 15000, "onBroadcast persistence timed out");
      } catch (broadcastHookErr) {
        console.warn("[signer] onBroadcast hook failed after tx broadcast:", broadcastHookErr.message);
      }
    }
  } catch (err) {
    // Re-sync nonce from chain on next broadcast after any submission error
    nextTrackedNonce = null;
    if (isTransportError(err)) {
      rotateProvider();
    }
    throw err;
  } finally {
    releaseLock();
  }

  if (!waitForReceipt) {
    return { txResponse, receipt: null, nonce: allocatedNonce };
  }

  try {
    const receipt = await withTimeout(txResponse.wait(), timeoutMs, timeoutLabel);
    if (!receipt) {
      throw new Error("Transaction receipt is null");
    }
    return { txResponse, receipt, nonce: allocatedNonce };
  } catch (waitErr) {
    if (isTransportError(waitErr)) {
      rotateProvider();
    }
    // Attach txHash so callers know the broadcast succeeded even if waiting timed out
    if (waitErr && typeof waitErr === "object" && !waitErr.txHash) {
      waitErr.txHash = txResponse.hash;
    }
    throw waitErr;
  }
}

module.exports = {
  RPC_ENDPOINTS,
  withTimeout,
  getChainId,
  getActiveRpcUrl,
  getProvider,
  getRelayerWallet,
  getRelayerContract,
  getRelayerBalance,
  getReceiptByHash,
  getTransactionByHash,
  sendManagedTransaction,
  rotateProvider,
  resetSignerState,
  _setTestOverrides,
};
