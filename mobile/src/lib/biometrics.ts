/**
 * biometrics.ts
 *
 * Hardware-backed biometric security helper with fail-closed PIN / device-passcode fallback
 * and SecureStore-persisted brute-force lockout protection.
 * Prevents credential brute-forcing by enforcing escalating lockouts after 3 consecutive failures.
 */

import * as LocalAuthentication from 'expo-local-authentication';
import * as Haptics from 'expo-haptics';
import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';

const LEGACY_LOCKOUT_ASYNC_KEY = 'cb_auth_lockout_state';
const LOCKOUT_STORE_KEY = 'cb_auth_lockout_state_v2';
const MAX_ATTEMPTS_BEFORE_LOCKOUT = 3;
const BASE_LOCKOUT_DURATION_MS = 30 * 1000; // 30 seconds

export type BiometricResult = {
  success: boolean;
  error?: string;
  isLockedOut?: boolean;
  lockoutSeconds?: number;
  requiresAppPinFallback?: boolean;
};

export interface AuthenticateBiometricsOptions {
  pinFallback?: () => Promise<boolean>;
}

interface LockoutState {
  failedAttempts: number;
  lockoutUntil: number;
}

const LOCKOUT_OPTIONS: SecureStore.SecureStoreOptions = {
  requireAuthentication: false,
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

async function getLockoutState(): Promise<LockoutState> {
  try {
    let raw = await SecureStore.getItemAsync(LOCKOUT_STORE_KEY, LOCKOUT_OPTIONS);
    if (!raw) {
      // One-time migration from legacy AsyncStorage key without clearing active lockouts
      const legacyRaw = await AsyncStorage.getItem(LEGACY_LOCKOUT_ASYNC_KEY).catch(() => null);
      if (legacyRaw) {
        await SecureStore.setItemAsync(LOCKOUT_STORE_KEY, legacyRaw, LOCKOUT_OPTIONS).catch(() => {});
        await AsyncStorage.removeItem(LEGACY_LOCKOUT_ASYNC_KEY).catch(() => {});
        raw = legacyRaw;
      }
    }
    if (!raw) return { failedAttempts: 0, lockoutUntil: 0 };
    const parsed = JSON.parse(raw) as Partial<LockoutState>;
    return {
      failedAttempts:
        typeof parsed.failedAttempts === 'number' && parsed.failedAttempts >= 0
          ? Math.floor(parsed.failedAttempts)
          : 0,
      lockoutUntil:
        typeof parsed.lockoutUntil === 'number' && parsed.lockoutUntil > 0
          ? parsed.lockoutUntil
          : 0,
    };
  } catch {
    return { failedAttempts: 0, lockoutUntil: 0 };
  }
}

async function setLockoutState(state: LockoutState): Promise<void> {
  try {
    await SecureStore.setItemAsync(LOCKOUT_STORE_KEY, JSON.stringify(state), LOCKOUT_OPTIONS);
  } catch (err) {
    console.warn('[Biometrics] Failed to persist lockout state:', err);
  }
}

/**
 * Check current persistent lockout status.
 */
export async function getLockoutStatus(): Promise<{ isLocked: boolean; remainingSeconds: number }> {
  const state = await getLockoutState();
  const now = Date.now();
  if (state.lockoutUntil > now) {
    const remaining = Math.ceil((state.lockoutUntil - now) / 1000);
    return { isLocked: true, remainingSeconds: remaining };
  }
  return { isLocked: false, remainingSeconds: 0 };
}

/**
 * Reset lockout state strictly upon successful authentication.
 */
export async function resetLockout(): Promise<void> {
  await setLockoutState({ failedAttempts: 0, lockoutUntil: 0 });
  await AsyncStorage.removeItem(LEGACY_LOCKOUT_ASYNC_KEY).catch(() => {});
}

/**
 * Record a failed authentication attempt and calculate exponential lockout if threshold reached.
 */
async function recordFailure(): Promise<{ isLocked: boolean; remainingSeconds: number }> {
  const state = await getLockoutState();
  const now = Date.now();
  const baseAttempts = state.lockoutUntil > 0 && state.lockoutUntil <= now ? 0 : state.failedAttempts;
  const newAttempts = baseAttempts + 1;
  let lockoutUntil = 0;

  if (newAttempts >= MAX_ATTEMPTS_BEFORE_LOCKOUT) {
    const multiplier = newAttempts - MAX_ATTEMPTS_BEFORE_LOCKOUT + 1;
    lockoutUntil = now + BASE_LOCKOUT_DURATION_MS * multiplier;
  }

  await setLockoutState({
    failedAttempts: newAttempts,
    lockoutUntil,
  });

  if (lockoutUntil > 0) {
    const remaining = Math.ceil((lockoutUntil - Date.now()) / 1000);
    return { isLocked: true, remainingSeconds: remaining };
  }

  return { isLocked: false, remainingSeconds: 0 };
}

/**
 * Prompt user for biometric or device-passcode authentication with persistent lockout guard.
 * Strictly fails CLOSED when locked out, when device authentication is unavailable, or on error (H-03, H-04).
 */
export async function authenticateWithBiometrics(
  promptMessage: string = 'Confirm transaction with biometrics',
  options?: AuthenticateBiometricsOptions
): Promise<BiometricResult> {
  try {
    // H-04: Read persistent lockout state BEFORE prompting — never reset it beforehand.
    const lockout = await getLockoutStatus();
    if (lockout.isLocked) {
      await triggerErrorHaptic();
      return {
        success: false,
        isLockedOut: true,
        lockoutSeconds: lockout.remainingSeconds,
        error: `Too many failed attempts. Security lockout active for ${lockout.remainingSeconds}s.`,
      };
    }

    const hasHardware = await LocalAuthentication.hasHardwareAsync().catch(() => false);
    const isEnrolled = await LocalAuthentication.isEnrolledAsync().catch(() => false);
    const enrolledLevel = await LocalAuthentication.getEnrolledLevelAsync().catch(
      () => LocalAuthentication.SecurityLevel.NONE
    );

    const canAuthenticateWithSystem =
      (hasHardware && isEnrolled) || enrolledLevel !== LocalAuthentication.SecurityLevel.NONE;

    if (!canAuthenticateWithSystem) {
      // H-03 / D-6: No hardware biometrics or device passcode enrolled.
      // Invoke caller-supplied App PIN fallback if available, otherwise FAIL CLOSED.
      if (options?.pinFallback) {
        const pinOk = await options.pinFallback();
        if (pinOk) {
          await resetLockout();
          await triggerSuccessHaptic();
          return { success: true };
        }
        const failureState = await recordFailure();
        await triggerErrorHaptic();
        if (failureState.isLocked) {
          return {
            success: false,
            isLockedOut: true,
            lockoutSeconds: failureState.remainingSeconds,
            requiresAppPinFallback: true,
            error: `Too many failed attempts. Security lockout active for ${failureState.remainingSeconds}s.`,
          };
        }
        return {
          success: false,
          requiresAppPinFallback: true,
          error: 'App PIN verification failed.',
        };
      }

      return {
        success: false,
        requiresAppPinFallback: true,
        error:
          'Device biometrics or passcode authentication is required. Please enable device security or verify with your App PIN.',
      };
    }

    const authOptions: LocalAuthentication.LocalAuthenticationOptions = {
      promptMessage,
      fallbackLabel: 'Use Device Passcode',
      disableDeviceFallback: false,
      cancelLabel: 'Cancel',
    };

    const result = await LocalAuthentication.authenticateAsync(authOptions);

    if (result.success) {
      await resetLockout();
      await triggerSuccessHaptic();
      return { success: true };
    }

    if (
      result.error === 'user_cancel' ||
      result.error === 'app_cancel' ||
      result.error === 'system_cancel' ||
      result.error === 'user_fallback'
    ) {
      return { success: false, error: 'Authentication canceled' };
    }

    const failureState = await recordFailure();
    await triggerErrorHaptic();

    if (failureState.isLocked) {
      return {
        success: false,
        isLockedOut: true,
        lockoutSeconds: failureState.remainingSeconds,
        error: `3 failed attempts. Security lockout active for ${failureState.remainingSeconds}s.`,
      };
    }

    return {
      success: false,
      error: result.error || 'Authentication failed',
    };
  } catch (err: any) {
    console.warn('[Biometrics] Authentication failed (closed):', err?.message || err);
    return {
      success: false,
      error: 'Authentication failed. Please try again.',
    };
  }
}

/**
 * Trigger subtle haptic tap feedback
 */
export async function triggerLightHaptic() {
  try {
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  } catch {}
}

/**
 * Trigger medium impact haptic feedback
 */
export async function triggerMediumHaptic() {
  try {
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  } catch {}
}

/**
 * Trigger success haptic notification
 */
export async function triggerSuccessHaptic() {
  try {
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  } catch {}
}

/**
 * Trigger error haptic notification
 */
export async function triggerErrorHaptic() {
  try {
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
  } catch {}
}
