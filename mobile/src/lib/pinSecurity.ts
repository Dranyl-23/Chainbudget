/**
 * pinSecurity.ts
 *
 * Memory-hard scrypt (N=16384, r=8, p=1) PIN key derivation and SecureStore-persisted
 * exponential lockout enforcement for the ChainBudget Mobile App Lock (M-21).
 * Automatically upgrades legacy PBKDF2 (v2) and static-salt SHA-256 (v1) digests on unlock.
 */

import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { ethers } from 'ethers';

export const PIN_LENGTH = 6;
export const MAX_PIN_ATTEMPTS = 5;
export const BASE_LOCKOUT_SECONDS = 30;
export const MAX_LOCKOUT_SECONDS = 900; // 15 minutes cap

// Memory-hard scrypt parameters (N = 2^14, r = 8, p = 1 -> 16 MiB)
export const SCRYPT_N = 16384;
export const SCRYPT_R = 8;
export const SCRYPT_P = 1;
export const SCRYPT_DK_LEN = 32;
export const PBKDF2_UPGRADE_THRESHOLD = 600000;

const LOCKOUT_STORE_KEY = 'cb_app_lock_lockout_v1';
const LEGACY_STATIC_SALT = 'chainbudget_secure_pin_salt_2026';

export interface PinLockoutState {
  failedAttempts: number;
  lockoutCount: number;
  lockedUntil: number;
  remainingSeconds: number;
}

export interface PinAttemptResult {
  success: boolean;
  remainingAttempts: number;
  lockoutRemainingSeconds: number;
  lockedOut: boolean;
  upgradedHash?: string;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function timingSafeEqualString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Derive a salted memory-hard scrypt digest for a 6-digit PIN.
 * Format: v3$scrypt$<N>$<r>$<p>$<saltHex>$<digestHex>
 */
export async function hashPinWithSalt(pin: string): Promise<string> {
  const saltBytes = await Crypto.getRandomBytesAsync(16);
  const saltHex = bytesToHex(saltBytes);
  const digest = await ethers.scrypt(
    ethers.toUtf8Bytes(pin),
    ethers.toUtf8Bytes(saltHex),
    SCRYPT_N,
    SCRYPT_R,
    SCRYPT_P,
    SCRYPT_DK_LEN
  );
  return `v3$scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${saltHex}$${digest}`;
}

export async function verifyStoredPinHash(
  pin: string,
  storedHash: string
): Promise<{ valid: boolean; upgradedHash?: string }> {
  if (storedHash.startsWith('v3$scrypt$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 7) return { valid: false };
    const n = Number(parts[2]);
    const r = Number(parts[3]);
    const p = Number(parts[4]);
    const saltHex = parts[5];
    const expectedDigest = parts[6];
    if (
      !Number.isInteger(n) ||
      n < SCRYPT_N ||
      !Number.isInteger(r) ||
      r < 1 ||
      !Number.isInteger(p) ||
      p < 1 ||
      !saltHex ||
      !expectedDigest
    ) {
      return { valid: false };
    }
    const computed = await ethers.scrypt(
      ethers.toUtf8Bytes(pin),
      ethers.toUtf8Bytes(saltHex),
      n,
      r,
      p,
      SCRYPT_DK_LEN
    );
    return { valid: timingSafeEqualString(computed, expectedDigest) };
  }

  if (storedHash.startsWith('v2$pbkdf2$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 5) return { valid: false };
    const iterations = Number(parts[2]);
    const saltHex = parts[3];
    const expectedDigest = parts[4];
    if (!Number.isInteger(iterations) || iterations < 1000 || !saltHex || !expectedDigest) {
      return { valid: false };
    }
    const computed = ethers.pbkdf2(
      ethers.toUtf8Bytes(pin),
      ethers.toUtf8Bytes(saltHex),
      iterations,
      32,
      'sha256'
    );
    if (!timingSafeEqualString(computed, expectedDigest)) {
      return { valid: false };
    }
    // Upgrade legacy PBKDF2 (including 15,000-iteration v2) to memory-hard scrypt on unlock
    const upgradedHash = await hashPinWithSalt(pin);
    return { valid: true, upgradedHash };
  }

  // Legacy v1 format migration check: static-salt single-round SHA-256
  const legacyDigest = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    LEGACY_STATIC_SALT + pin
  );
  if (!timingSafeEqualString(legacyDigest, storedHash)) {
    return { valid: false };
  }

  const upgradedHash = await hashPinWithSalt(pin);
  return { valid: true, upgradedHash };
}

/**
 * Load persistent PIN lockout counters from hardware-backed SecureStore.
 */
export async function getPinLockoutState(): Promise<PinLockoutState> {
  try {
    const raw = await SecureStore.getItemAsync(LOCKOUT_STORE_KEY);
    if (!raw) {
      return { failedAttempts: 0, lockoutCount: 0, lockedUntil: 0, remainingSeconds: 0 };
    }
    const parsed = JSON.parse(raw) as Partial<PinLockoutState>;
    const failedAttempts =
      typeof parsed.failedAttempts === 'number' && parsed.failedAttempts >= 0
        ? Math.floor(parsed.failedAttempts)
        : 0;
    const lockoutCount =
      typeof parsed.lockoutCount === 'number' && parsed.lockoutCount >= 0
        ? Math.floor(parsed.lockoutCount)
        : 0;
    const lockedUntil =
      typeof parsed.lockedUntil === 'number' && parsed.lockedUntil > 0
        ? parsed.lockedUntil
        : 0;
    const remainingSeconds =
      lockedUntil > Date.now() ? Math.ceil((lockedUntil - Date.now()) / 1000) : 0;
    return { failedAttempts, lockoutCount, lockedUntil, remainingSeconds };
  } catch {
    return { failedAttempts: 0, lockoutCount: 0, lockedUntil: 0, remainingSeconds: 0 };
  }
}

export async function clearPinLockout(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(LOCKOUT_STORE_KEY);
  } catch {
    // Ignore storage cleanup errors
  }
}

/**
 * Verify a PIN while strictly enforcing persistent SecureStore lockout & exponential backoff.
 */
export async function attemptPinVerification(
  pin: string,
  storedHash: string
): Promise<PinAttemptResult> {
  const state = await getPinLockoutState();
  if (state.remainingSeconds > 0) {
    return {
      success: false,
      remainingAttempts: 0,
      lockoutRemainingSeconds: state.remainingSeconds,
      lockedOut: true,
    };
  }

  const { valid, upgradedHash } = await verifyStoredPinHash(pin, storedHash);
  if (valid) {
    await clearPinLockout();
    return {
      success: true,
      remainingAttempts: MAX_PIN_ATTEMPTS,
      lockoutRemainingSeconds: 0,
      lockedOut: false,
      upgradedHash,
    };
  }

  const priorExpired = state.lockedUntil > 0 && state.lockedUntil <= Date.now();
  const nextFailed = priorExpired ? 1 : state.failedAttempts + 1;

  if (nextFailed >= MAX_PIN_ATTEMPTS) {
    const nextLockoutCount = state.lockoutCount + 1;
    const durationSec = Math.min(
      BASE_LOCKOUT_SECONDS * 2 ** (nextLockoutCount - 1),
      MAX_LOCKOUT_SECONDS
    );
    const lockedUntil = Date.now() + durationSec * 1000;
    await SecureStore.setItemAsync(
      LOCKOUT_STORE_KEY,
      JSON.stringify({
        failedAttempts: 0,
        lockoutCount: nextLockoutCount,
        lockedUntil,
      })
    );
    return {
      success: false,
      remainingAttempts: 0,
      lockoutRemainingSeconds: durationSec,
      lockedOut: true,
    };
  }

  await SecureStore.setItemAsync(
    LOCKOUT_STORE_KEY,
    JSON.stringify({
      failedAttempts: nextFailed,
      lockoutCount: state.lockoutCount,
      lockedUntil: 0,
    })
  );
  return {
    success: false,
    remainingAttempts: MAX_PIN_ATTEMPTS - nextFailed,
    lockoutRemainingSeconds: 0,
    lockedOut: false,
  };
}
