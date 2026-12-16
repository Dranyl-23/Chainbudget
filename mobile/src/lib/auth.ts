/**
 * auth.ts
 *
 * Web3 challenge-response authentication flow.
 * M-24: All HTTP requests are routed strictly through the centralized, host-validated `api` instance.
 *
 * Flow:
 *   1. GET /api/auth/nonce/{walletAddress} — server issues one-time nonce
 *   2. signLoginChallenge(nonce)           — ECDSA sign with device private key
 *   3. POST /api/auth/verify-signature     — server verifies, issues JWT
 *   4. storeSessionToken(jwt)              — persist JWT to SecureStore
 */

import { ethers } from 'ethers';
import { signLoginChallenge } from './wallet';
import { storeSessionToken, getSessionToken, clearSessionToken } from './secureStorage';
import { clearAllAppCaches } from './cache';
import api from './api';

/** User shape returned from the backend after successful auth */
export type AuthUser = {
  id: string;
  walletAddress: string;
  displayName: string;
  email?: string;
  avatarUrl?: string;
  memberships: any[];
  isSuperAdmin: boolean;
  hasBackedUpPhrase: boolean;
};

/**
 * registerWallet
 *
 * Registers a newly generated wallet with the backend.
 * The private key is NEVER included — only public-facing wallet info + ownership signature (C-01).
 */
export async function registerWallet(params: {
  walletAddress: string;
  publicKey: string;
  displayName: string;
  email?: string;
  inviteToken?: string;
  registrationTimestamp?: number;
  signature?: string;
}): Promise<{ userId: string }> {
  let { registrationTimestamp, signature } = params;
  if (!signature || !registrationTimestamp) {
    registrationTimestamp = Date.now();
    const message = `ChainBudget Register: ${params.walletAddress.toLowerCase()}:${registrationTimestamp}`;
    signature = await signLoginChallenge(message);
  }
  const res = await api.post('/auth/register', {
    ...params,
    registrationTimestamp,
    signature,
  });
  return res.data;
}

/**
 * loginWithWallet
 *
 * Full challenge-response authentication sequence via the single `api` client (M-24).
 */
export async function loginWithWallet(walletAddress: string): Promise<AuthUser> {
  if (!walletAddress || !ethers.isAddress(walletAddress)) {
    throw new Error('Invalid wallet address.');
  }
  const normalized = ethers.getAddress(walletAddress);

  // 1. Request one-time challenge
  const nonceRes = await api.get(`/auth/nonce/${encodeURIComponent(normalized)}`);
  const { nonce } = nonceRes.data;

  // 2. Sign with device private key (hardware auth gate enforced by SecureStore)
  const signature = await signLoginChallenge(nonce);

  // 3. Submit for verification
  const verifyRes = await api.post('/auth/verify-signature', {
    walletAddress: normalized,
    signature,
  });

  const { token, user } = verifyRes.data;

  // 4. Persist JWT — subsequent API calls use this
  await storeSessionToken(token);

  return user;
}

/**
 * fetchCurrentUser
 *
 * Validates the stored JWT by fetching /api/auth/me through `api`.
 * On 401/403 expiry, clears ONLY the session token and returns `null` — NEVER deletes
 * the non-custodial wallet keys. On transient network/5xx errors, rethrows so callers
 * (e.g. AppState foreground resume) do NOT falsely log users out while offline (C-14).
 */
export async function fetchCurrentUser(): Promise<AuthUser | null> {
  const token = await getSessionToken();
  if (!token) return null;

  try {
    const res = await api.get('/auth/me');
    return res.data.user;
  } catch (err: any) {
    const status = err?.response?.status;
    if (status === 401 || status === 403) {
      await clearSessionToken().catch(() => {});
      return null;
    }
    throw err;
  }
}

/**
 * logout
 *
 * Clears the session JWT and purges all sensitive plaintext AsyncStorage caches (L-37).
 * Non-custodial wallet keys (private key + mnemonic) remain safely in hardware SecureStore.
 */
export async function logout(): Promise<void> {
  await Promise.all([
    clearSessionToken().catch(() => {}),
    clearAllAppCaches().catch(() => {}),
  ]);
}
