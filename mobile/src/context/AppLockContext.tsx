/**
 * AppLockContext.tsx
 *
 * Hardware-backed App Lock Security Manager for ChainBudget Mobile.
 * Manages 6-digit PIN encryption, biometric fallback, and automatic background timeout locking.
 */

import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import { AppState, AppStateStatus } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAuth } from './AuthContext';
import {
  attemptPinVerification,
  clearPinLockout,
  hashPinWithSalt,
} from '../lib/pinSecurity';
import {
  triggerLightHaptic,
  triggerSuccessHaptic,
  triggerErrorHaptic,
  authenticateWithBiometrics,
} from '../lib/biometrics';
import { migrateUngatedWalletItems } from '../lib/secureStorage';

const PIN_STORE_KEY = 'cb_app_lock_pin_hash';
const APP_LOCK_ENABLED_KEY = 'cb_app_lock_enabled';
const BIOMETRIC_ENABLED_KEY = 'cb_app_lock_biometric_enabled';
const LOCK_TIMEOUT_KEY = 'cb_app_lock_timeout';
const MASK_BALANCE_KEY = 'cb_app_mask_balance';

const SECURE_SETTINGS_OPTIONS: SecureStore.SecureStoreOptions = {
  requireAuthentication: false,
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export type LockTimeoutOption = 'immediately' | '1m' | '5m' | '15m';

interface AppLockContextType {
  isLocked: boolean;
  isAppLockEnabled: boolean;
  isBiometricEnabled: boolean;
  hasPinSet: boolean;
  lockTimeout: LockTimeoutOption;
  maskBalance: boolean;
  setIsLocked: (locked: boolean) => void;
  setAppLockEnabled: (enabled: boolean) => Promise<void>;
  setBiometricEnabled: (enabled: boolean) => Promise<void>;
  setLockTimeoutOption: (option: LockTimeoutOption) => Promise<void>;
  setMaskBalanceOption: (masked: boolean) => Promise<void>;
  setPin: (pin: string) => Promise<boolean>;
  verifyPin: (pin: string) => Promise<boolean>;
  removePin: () => Promise<void>;
  unlockWithBiometrics: () => Promise<boolean>;
  unlockWithPin: (pin: string) => Promise<boolean>;
  lockNow: () => void;
}

const AppLockContext = createContext<AppLockContextType>({
  isLocked: false,
  isAppLockEnabled: false,
  isBiometricEnabled: true,
  hasPinSet: false,
  lockTimeout: 'immediately',
  maskBalance: false,
  setIsLocked: () => {},
  setAppLockEnabled: async () => {},
  setBiometricEnabled: async () => {},
  setLockTimeoutOption: async () => {},
  setMaskBalanceOption: async () => {},
  setPin: async () => false,
  verifyPin: async () => false,
  removePin: async () => {},
  unlockWithBiometrics: async () => false,
  unlockWithPin: async () => false,
  lockNow: () => {},
});

export function useAppLock() {
  return useContext(AppLockContext);
}

// Salted PBKDF2-HMAC-SHA256 & persistent lockout enforcement live in ../lib/pinSecurity.ts

export function AppLockProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();

  const [isLocked, setIsLocked] = useState(false);
  const [isAppLockEnabled, setIsAppLockEnabledState] = useState(false);
  const [isBiometricEnabled, setIsBiometricEnabledState] = useState(true);
  const [hasPinSet, setHasPinSet] = useState(false);
  const [lockTimeout, setLockTimeoutState] = useState<LockTimeoutOption>('immediately');
  const [maskBalance, setMaskBalanceState] = useState(false);

  const backgroundTimeRef = useRef<number | null>(null);
  const appStateRef = useRef<AppStateStatus>((AppState.currentState as AppStateStatus) || 'active');
  const hasLockedForSessionRef = useRef<string | null>(null);
  const userId = user?.id ?? null;

  // Load user preferences only when the signed-in user ID changes (C-13: prevents lock on every profile refresh)
  useEffect(() => {
    let cancelled = false;
    async function loadSettings() {
      if (!userId) {
        hasLockedForSessionRef.current = null;
        setIsLocked(false);
        setIsAppLockEnabledState(false);
        setHasPinSet(false);
        return;
      }

      try {
        const [savedPin, secureEnabled, secureBio, secureTimeout, savedMask] = await Promise.all([
          SecureStore.getItemAsync(PIN_STORE_KEY, SECURE_SETTINGS_OPTIONS),
          SecureStore.getItemAsync(APP_LOCK_ENABLED_KEY, SECURE_SETTINGS_OPTIONS),
          SecureStore.getItemAsync(BIOMETRIC_ENABLED_KEY, SECURE_SETTINGS_OPTIONS),
          SecureStore.getItemAsync(LOCK_TIMEOUT_KEY, SECURE_SETTINGS_OPTIONS),
          AsyncStorage.getItem(MASK_BALANCE_KEY),
        ]);

        // M-21: Migrate legacy AsyncStorage lock settings into hardware-backed SecureStore
        let resolvedEnabled = secureEnabled;
        if (resolvedEnabled === null) {
          const legacyEnabled = await AsyncStorage.getItem(APP_LOCK_ENABLED_KEY).catch(() => null);
          if (legacyEnabled !== null) {
            resolvedEnabled = legacyEnabled;
            await SecureStore.setItemAsync(APP_LOCK_ENABLED_KEY, legacyEnabled, SECURE_SETTINGS_OPTIONS).catch(() => {});
          }
          await AsyncStorage.removeItem(APP_LOCK_ENABLED_KEY).catch(() => {});
        }

        let resolvedBio = secureBio;
        if (resolvedBio === null) {
          const legacyBio = await AsyncStorage.getItem(BIOMETRIC_ENABLED_KEY).catch(() => null);
          if (legacyBio !== null) {
            resolvedBio = legacyBio;
            await SecureStore.setItemAsync(BIOMETRIC_ENABLED_KEY, legacyBio, SECURE_SETTINGS_OPTIONS).catch(() => {});
          }
          await AsyncStorage.removeItem(BIOMETRIC_ENABLED_KEY).catch(() => {});
        }

        let resolvedTimeout = secureTimeout;
        if (resolvedTimeout === null) {
          const legacyTimeout = await AsyncStorage.getItem(LOCK_TIMEOUT_KEY).catch(() => null);
          if (legacyTimeout !== null) {
            resolvedTimeout = legacyTimeout;
            await SecureStore.setItemAsync(LOCK_TIMEOUT_KEY, legacyTimeout, SECURE_SETTINGS_OPTIONS).catch(() => {});
          }
          await AsyncStorage.removeItem(LOCK_TIMEOUT_KEY).catch(() => {});
        }

        if (cancelled) return;

        const hasPin = Boolean(savedPin);
        // Fail closed: if a PIN is set in SecureStore, App Lock stays enabled unless explicitly disabled in SecureStore
        const lockEnabled = hasPin && resolvedEnabled !== 'false';
        const bioEnabled = resolvedBio !== 'false';
        const timeout = (resolvedTimeout as LockTimeoutOption) || 'immediately';
        const mask = savedMask === 'true';

        setHasPinSet(hasPin);
        setIsAppLockEnabledState(lockEnabled);
        setIsBiometricEnabledState(bioEnabled);
        setLockTimeoutState(timeout);
        setMaskBalanceState(mask);

        // Lock ONCE on initial session load, never on subsequent profile/org refreshes
        if (lockEnabled && hasLockedForSessionRef.current !== userId) {
          hasLockedForSessionRef.current = userId;
          setIsLocked(true);
        }
      } catch (err) {
        console.warn('[AppLockContext] Error loading lock settings:', err);
      }
    }

    loadSettings();
    return () => {
      cancelled = true;
    };
  }, [userId]);

  // Monitor AppState to trigger lock on background -> active transition
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextAppState) => {
      if (
        appStateRef.current === 'active' &&
        (nextAppState === 'background' || nextAppState === 'inactive')
      ) {
        // App went to background
        backgroundTimeRef.current = Date.now();
      }

      if (
        (appStateRef.current === 'background' || appStateRef.current === 'inactive') &&
        nextAppState === 'active'
      ) {
        // App came to foreground
        if (isAppLockEnabled && hasPinSet) {
          const bgTime = backgroundTimeRef.current;
          if (bgTime) {
            const elapsedMs = Date.now() - bgTime;
            let shouldLock = false;

            if (lockTimeout === 'immediately') {
              shouldLock = elapsedMs > 1500; // Small grace period for biometric dialogs
            } else if (lockTimeout === '1m') {
              shouldLock = elapsedMs > 60 * 1000;
            } else if (lockTimeout === '5m') {
              shouldLock = elapsedMs > 5 * 60 * 1000;
            } else if (lockTimeout === '15m') {
              shouldLock = elapsedMs > 15 * 60 * 1000;
            }

            if (shouldLock) {
              setIsLocked(true);
            }
          }
        }
        backgroundTimeRef.current = null;
      }

      appStateRef.current = nextAppState;
    });

    return () => {
      subscription.remove();
    };
  }, [isAppLockEnabled, hasPinSet, lockTimeout]);

  const setPin = useCallback(async (pin: string): Promise<boolean> => {
    if (pin.length !== 6) return false;
    try {
      const hashed = await hashPinWithSalt(pin);
      await SecureStore.setItemAsync(PIN_STORE_KEY, hashed, SECURE_SETTINGS_OPTIONS);
      await clearPinLockout();
      await SecureStore.setItemAsync(APP_LOCK_ENABLED_KEY, 'true', SECURE_SETTINGS_OPTIONS);
      await AsyncStorage.removeItem(APP_LOCK_ENABLED_KEY).catch(() => {});
      setHasPinSet(true);
      setIsAppLockEnabledState(true);
      await triggerSuccessHaptic();
      return true;
    } catch (err) {
      console.error('[AppLockContext] Failed to set PIN:', err);
      await triggerErrorHaptic();
      return false;
    }
  }, []);

  const verifyPin = useCallback(async (pin: string): Promise<boolean> => {
    try {
      const storedHash = await SecureStore.getItemAsync(PIN_STORE_KEY, SECURE_SETTINGS_OPTIONS);
      if (!storedHash) return false;
      const result = await attemptPinVerification(pin, storedHash);
      if (result.success && result.upgradedHash) {
        await SecureStore.setItemAsync(PIN_STORE_KEY, result.upgradedHash, SECURE_SETTINGS_OPTIONS);
      }
      return result.success;
    } catch (err) {
      console.error('[AppLockContext] Error verifying PIN:', err);
      return false;
    }
  }, []);

  const removePin = useCallback(async (): Promise<void> => {
    try {
      await SecureStore.deleteItemAsync(PIN_STORE_KEY, SECURE_SETTINGS_OPTIONS);
      await clearPinLockout();
      await SecureStore.setItemAsync(APP_LOCK_ENABLED_KEY, 'false', SECURE_SETTINGS_OPTIONS);
      await AsyncStorage.removeItem(APP_LOCK_ENABLED_KEY).catch(() => {});
      setHasPinSet(false);
      setIsAppLockEnabledState(false);
      setIsLocked(false);
      await triggerLightHaptic();
    } catch (err) {
      console.error('[AppLockContext] Error removing PIN:', err);
    }
  }, []);

  const setAppLockEnabled = useCallback(async (enabled: boolean): Promise<void> => {
    try {
      await SecureStore.setItemAsync(APP_LOCK_ENABLED_KEY, enabled ? 'true' : 'false', SECURE_SETTINGS_OPTIONS);
      await AsyncStorage.removeItem(APP_LOCK_ENABLED_KEY).catch(() => {});
      setIsAppLockEnabledState(enabled);
      if (!enabled) {
        setIsLocked(false);
      }
      await triggerLightHaptic();
    } catch (err) {
      console.error('[AppLockContext] Error saving app lock state:', err);
    }
  }, []);

  const setBiometricEnabled = useCallback(async (enabled: boolean): Promise<void> => {
    try {
      await SecureStore.setItemAsync(BIOMETRIC_ENABLED_KEY, enabled ? 'true' : 'false', SECURE_SETTINGS_OPTIONS);
      await AsyncStorage.removeItem(BIOMETRIC_ENABLED_KEY).catch(() => {});
      setIsBiometricEnabledState(enabled);
      await triggerLightHaptic();
    } catch (err) {
      console.error('[AppLockContext] Error saving biometric state:', err);
    }
  }, []);

  const setLockTimeoutOption = useCallback(async (option: LockTimeoutOption): Promise<void> => {
    try {
      await SecureStore.setItemAsync(LOCK_TIMEOUT_KEY, option, SECURE_SETTINGS_OPTIONS);
      await AsyncStorage.removeItem(LOCK_TIMEOUT_KEY).catch(() => {});
      setLockTimeoutState(option);
      await triggerLightHaptic();
    } catch (err) {
      console.error('[AppLockContext] Error saving lock timeout:', err);
    }
  }, []);

  const setMaskBalanceOption = useCallback(async (masked: boolean): Promise<void> => {
    try {
      await AsyncStorage.setItem(MASK_BALANCE_KEY, masked ? 'true' : 'false');
      setMaskBalanceState(masked);
      await triggerLightHaptic();
    } catch (err) {
      console.error('[AppLockContext] Error saving mask balance option:', err);
    }
  }, []);

  const unlockWithBiometrics = useCallback(async (): Promise<boolean> => {
    if (!isBiometricEnabled) return false;
    try {
      const result = await authenticateWithBiometrics('Unlock ChainBudget with Biometrics');
      if (result.success) {
        await clearPinLockout();
        await migrateUngatedWalletItems();
        setIsLocked(false);
        await triggerSuccessHaptic();
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }, [isBiometricEnabled]);

  const unlockWithPin = useCallback(async (pin: string): Promise<boolean> => {
    const valid = await verifyPin(pin);
    if (valid) {
      await migrateUngatedWalletItems();
      setIsLocked(false);
      await triggerSuccessHaptic();
      return true;
    } else {
      await triggerErrorHaptic();
      return false;
    }
  }, [verifyPin]);

  const lockNow = useCallback(() => {
    if (isAppLockEnabled && hasPinSet) {
      setIsLocked(true);
    }
  }, [isAppLockEnabled, hasPinSet]);

  return (
    <AppLockContext.Provider
      value={{
        isLocked,
        isAppLockEnabled,
        isBiometricEnabled,
        hasPinSet,
        lockTimeout,
        maskBalance,
        setIsLocked,
        setAppLockEnabled,
        setBiometricEnabled,
        setLockTimeoutOption,
        setMaskBalanceOption,
        setPin,
        verifyPin,
        removePin,
        unlockWithBiometrics,
        unlockWithPin,
        lockNow,
      }}
    >
      {children}
    </AppLockContext.Provider>
  );
}
