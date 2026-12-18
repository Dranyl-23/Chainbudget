/**
 * secureStorage.ts
 *
 * Typed abstraction over expo-secure-store.
 * All wallet-sensitive data is stored here — NEVER in AsyncStorage.
 *
 * Security hardening (M-22):
 *   - Sensitive wallet secrets (PRIVATE_KEY, MNEMONIC) strictly require hardware
 *     user authentication when biometrics or device passcode is enrolled and are bound
 *     to WHEN_UNLOCKED_THIS_DEVICE_ONLY (excluded from Android Auto Backup & iOS cloud backup).
 *   - Legacy ungated fallback reads are removed so a failed biometric/keystore read
 *     fails closed instead of silently reading an ungated item.
 *   - One-time migration (`migrateUngatedWalletItems`) upgrades pre-existing ungated items
 *     after verified interactive unlock, executed sequentially to respect Android BiometricPrompt.
 */

import { Platform } from 'react-native';
import { isRunningInExpoGo } from 'expo';
import * as SecureStore from 'expo-secure-store';
import * as LocalAuthentication from 'expo-local-authentication';

// ── Storage key names ──────────────────────────────────────────────────────────
export const STORAGE_KEYS = {
  PRIVATE_KEY: 'cb_private_key',     // secp256k1 hex private key  (auth-gated)
  MNEMONIC: 'cb_mnemonic',           // BIP-39 12-word phrase       (auth-gated)
  WALLET_ADDRESS: 'cb_wallet_addr',  // public wallet address       (no auth gate)
  SESSION_TOKEN: 'cb_session_token', // ChainBudget backend JWT     (no auth gate)
  MIGRATED_V2: 'cb_keystore_migrated_v2',
} as const;

// ── Private helpers ────────────────────────────────────────────────────────────

const STANDARD_OPTIONS: SecureStore.SecureStoreOptions = {
  requireAuthentication: false,
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

const AUTH_GATED_OPTIONS: SecureStore.SecureStoreOptions = {
  requireAuthentication: true,
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

async function isDeviceAuthEnrolled(): Promise<boolean> {
  try {
    // On iOS inside Expo Go, `requireAuthentication: true` fails because Expo Go
    // lacks NSFaceIDUsageDescription in Info.plist.
    if (Platform.OS === 'ios' && isRunningInExpoGo()) {
      return false;
    }

    // expo-secure-store's `requireAuthentication: true` strictly requires Class-3 strong
    // biometrics (Android BiometricManager.BIOMETRIC_STRONG, i.e. Fingerprint / 3D Face —
    // NOT PIN/Pattern/Password or weak 2D Face Unlock) and enrolled Face ID / Touch ID on iOS.
    // `SecureStore.canUseBiometricAuthentication()` executes the exact native keystore check
    // (`assertBiometricsSupport` / `LAContext`) that `setItemAsync` enforces.
    if (typeof SecureStore.canUseBiometricAuthentication === 'function') {
      if (!SecureStore.canUseBiometricAuthentication()) {
        return false;
      }
    }

    const [bioEnrolled, level] = await Promise.all([
      LocalAuthentication.isEnrolledAsync().catch(() => false),
      LocalAuthentication.getEnrolledLevelAsync().catch(() => LocalAuthentication.SecurityLevel.NONE),
    ]);
    return bioEnrolled && level === LocalAuthentication.SecurityLevel.BIOMETRIC_STRONG;
  } catch {
    return false;
  }
}

async function getSensitiveItemOptions(): Promise<{
  gated: boolean;
  options: SecureStore.SecureStoreOptions;
}> {
  const gated = await isDeviceAuthEnrolled();
  return {
    gated,
    options: gated ? AUTH_GATED_OPTIONS : STANDARD_OPTIONS,
  };
}

// ── Public API ─────────────────────────────────────────────────────────────────

/** Store the private key (hardware-encrypted, auth-gated when device security is enrolled). */
export async function storePrivateKey(privateKey: string): Promise<void> {
  const { options } = await getSensitiveItemOptions();
  await SecureStore.setItemAsync(STORAGE_KEYS.PRIVATE_KEY, privateKey, options);
}

/**
 * Retrieve the private key.
 * Strictly uses auth-gated options when device authentication is enrolled — never falls back
 * to ungated reads (M-22). Returns null on absence or authentication failure.
 */
export async function getPrivateKey(): Promise<string | null> {
  try {
    const { options } = await getSensitiveItemOptions();
    return await SecureStore.getItemAsync(STORAGE_KEYS.PRIVATE_KEY, options);
  } catch {
    return null;
  }
}

/** Store the BIP-39 mnemonic (hardware-encrypted, auth-gated when device security is enrolled). */
export async function storeMnemonic(mnemonic: string): Promise<void> {
  const { options } = await getSensitiveItemOptions();
  await SecureStore.setItemAsync(STORAGE_KEYS.MNEMONIC, mnemonic, options);
}

/**
 * Retrieve the mnemonic for wallet backup / export.
 * Strictly uses auth-gated options when device authentication is enrolled — never falls back
 * to ungated reads (M-22).
 */
export async function getMnemonic(): Promise<string | null> {
  try {
    const { options } = await getSensitiveItemOptions();
    return await SecureStore.getItemAsync(STORAGE_KEYS.MNEMONIC, options);
  } catch {
    return null;
  }
}

/**
 * M-22: One-time migration on verified unlock to re-encrypt any legacy ungated
 * private key / mnemonic entries with hardware `requireAuthentication: true`.
 * Runs strictly sequentially so Android BiometricPrompt never overlaps.
 */
export async function migrateUngatedWalletItems(): Promise<void> {
  try {
    const alreadyMigrated = await SecureStore.getItemAsync(STORAGE_KEYS.MIGRATED_V2, STANDARD_OPTIONS);
    if (alreadyMigrated === '1') return;

    const gated = await isDeviceAuthEnrolled();
    if (!gated) return;

    // 1. Check & migrate PRIVATE_KEY sequentially
    let privMigrated = true;
    const gatedPriv = await SecureStore.getItemAsync(STORAGE_KEYS.PRIVATE_KEY, AUTH_GATED_OPTIONS).catch(() => null);
    if (!gatedPriv) {
      const legacyPriv = await SecureStore.getItemAsync(STORAGE_KEYS.PRIVATE_KEY, STANDARD_OPTIONS).catch(() => null);
      if (legacyPriv) {
        await SecureStore.setItemAsync(STORAGE_KEYS.PRIVATE_KEY, legacyPriv, AUTH_GATED_OPTIONS);
      } else {
        privMigrated = true;
      }
    }

    // 2. Check & migrate MNEMONIC sequentially
    const gatedMnem = await SecureStore.getItemAsync(STORAGE_KEYS.MNEMONIC, AUTH_GATED_OPTIONS).catch(() => null);
    if (!gatedMnem) {
      const legacyMnem = await SecureStore.getItemAsync(STORAGE_KEYS.MNEMONIC, STANDARD_OPTIONS).catch(() => null);
      if (legacyMnem) {
        await SecureStore.setItemAsync(STORAGE_KEYS.MNEMONIC, legacyMnem, AUTH_GATED_OPTIONS);
      }
    }

    if (privMigrated) {
      await SecureStore.setItemAsync(STORAGE_KEYS.MIGRATED_V2, '1', STANDARD_OPTIONS);
    }
  } catch {
    // Non-fatal; will retry on next unlock
  }
}

// ── In-memory cache for NON-sensitive, non-auth-gated keys only ───────────────
// Avoids hitting Android Keystore / iOS Keychain across the RN bridge on every HTTP request.
// M-22: PRIVATE_KEY and MNEMONIC are NEVER cached in memory and always enforce hardware auth.
let cachedSessionToken: string | null | undefined = undefined;
let sessionTokenInFlight: Promise<string | null> | null = null;
let sessionTokenVersion = 0;
let cachedWalletAddress: string | null | undefined = undefined;
let walletAddressInFlight: Promise<string | null> | null = null;
let walletAddressVersion = 0;

/** Store the public wallet address (no biometric gate needed — it is public info). */
export async function storeWalletAddress(address: string): Promise<void> {
  const normalized = address.toLowerCase();
  walletAddressVersion++;
  cachedWalletAddress = normalized;
  walletAddressInFlight = null;
  await SecureStore.setItemAsync(STORAGE_KEYS.WALLET_ADDRESS, normalized, STANDARD_OPTIONS);
}

/** Retrieve the wallet address quickly (in-memory cached, no biometric prompt). */
export async function getWalletAddress(): Promise<string | null> {
  if (cachedWalletAddress !== undefined) {
    return cachedWalletAddress;
  }
  if (!walletAddressInFlight) {
    const readVersion = walletAddressVersion;
    walletAddressInFlight = SecureStore.getItemAsync(STORAGE_KEYS.WALLET_ADDRESS, STANDARD_OPTIONS)
      .then((val) => {
        if (readVersion === walletAddressVersion) {
          cachedWalletAddress = val ?? null;
          return cachedWalletAddress;
        }
        return cachedWalletAddress ?? null;
      })
      .finally(() => {
        if (readVersion === walletAddressVersion) {
          walletAddressInFlight = null;
        }
      });
  }
  return walletAddressInFlight;
}

/** Persist the backend session JWT (excluded from device backup). */
export async function storeSessionToken(token: string): Promise<void> {
  sessionTokenVersion++;
  cachedSessionToken = token;
  sessionTokenInFlight = null;
  await SecureStore.setItemAsync(STORAGE_KEYS.SESSION_TOKEN, token, STANDARD_OPTIONS);
}

/** Retrieve the backend session JWT (in-memory cached to avoid per-request Keystore hops). */
export async function getSessionToken(): Promise<string | null> {
  if (cachedSessionToken !== undefined) {
    return cachedSessionToken;
  }
  if (!sessionTokenInFlight) {
    const readVersion = sessionTokenVersion;
    sessionTokenInFlight = SecureStore.getItemAsync(STORAGE_KEYS.SESSION_TOKEN, STANDARD_OPTIONS)
      .then((val) => {
        if (readVersion === sessionTokenVersion) {
          cachedSessionToken = val ?? null;
          return cachedSessionToken;
        }
        return cachedSessionToken ?? null;
      })
      .finally(() => {
        if (readVersion === sessionTokenVersion) {
          sessionTokenInFlight = null;
        }
      });
  }
  return sessionTokenInFlight;
}

/** Clear ONLY the session JWT on logout/expiry while preserving non-custodial wallet keys. */
export async function clearSessionToken(): Promise<void> {
  sessionTokenVersion++;
  cachedSessionToken = null;
  sessionTokenInFlight = null;
  await SecureStore.deleteItemAsync(STORAGE_KEYS.SESSION_TOKEN, STANDARD_OPTIONS);
}

/** Clear ALL wallet data from secure storage (explicit wallet reset only). */
export async function clearAll(): Promise<void> {
  sessionTokenVersion++;
  walletAddressVersion++;
  cachedSessionToken = null;
  sessionTokenInFlight = null;
  cachedWalletAddress = null;
  walletAddressInFlight = null;
  await Promise.all([
    SecureStore.deleteItemAsync(STORAGE_KEYS.PRIVATE_KEY).catch(() => {}),
    SecureStore.deleteItemAsync(STORAGE_KEYS.MNEMONIC).catch(() => {}),
    SecureStore.deleteItemAsync(STORAGE_KEYS.WALLET_ADDRESS, STANDARD_OPTIONS).catch(() => {}),
    SecureStore.deleteItemAsync(STORAGE_KEYS.SESSION_TOKEN, STANDARD_OPTIONS).catch(() => {}),
    SecureStore.deleteItemAsync(STORAGE_KEYS.MIGRATED_V2, STANDARD_OPTIONS).catch(() => {}),
  ]);
}

/** Returns true if a wallet has been generated on this device. */
export async function hasWallet(): Promise<boolean> {
  const addr = await getWalletAddress();
  return !!addr;
}

/** Returns true if a session token exists (may still be expired). */
export async function hasSession(): Promise<boolean> {
  const token = await getSessionToken();
  return !!token;
}
