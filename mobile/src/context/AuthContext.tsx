/**
 * AuthContext.tsx
 *
 * Provides authentication state and actions for the ChainBudget mobile app.
 *
 * This is a full rewrite from the Asgardeo OIDC implementation.
 * Authentication is now driven by:
 *   - On-device BIP-44 HD wallet (ethers.js)
 *   - expo-secure-store (hardware-backed key storage)
 *   - ECDSA challenge-response → ChainBudget JWT (backend)
 *
 * Asgardeo / OAuth2 / expo-auth-session are no longer used in mobile.
 */

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, AppStateStatus } from 'react-native';
import { fetchCurrentUser, loginWithWallet, logout as authLogout, AuthUser } from '../lib/auth';
import { hasWallet, getWalletAddress, clearAll } from '../lib/secureStorage';
import api, { clearCsrfToken, prefetchCsrfToken, setSessionExpiredHandler } from '../lib/api';
import {
  hasRegisteredPushToken,
  registerForPushNotifications,
  unregisterPushToken,
} from '../lib/notifications';

const FOREGROUND_REVALIDATE_COOLDOWN_MS = 60 * 1000;

// ── Context types ──────────────────────────────────────────────────────────────

type AuthContextType = {
  user: AuthUser | null;
  isLoading: boolean;

  /** True if wallet keys exist on this device (user may still need to log in). */
  hasLocalWallet: boolean;

  /**
   * Login with the device's stored wallet.
   * Triggers biometric prompt → signs challenge → gets JWT.
   */
  login: (walletAddress: string) => Promise<void>;

  /** Clear session and navigate to login screen. Keys remain for re-login. */
  logout: () => Promise<void>;

  /** Refresh user profile from backend (e.g. after profile update). */
  refreshUser: () => Promise<void>;

  /** Reset local wallet state (used when the wallet is manually cleared). */
  resetWalletState: () => void;
};

// ── Context ────────────────────────────────────────────────────────────────────

const AuthContext = createContext<AuthContextType | null>(null);

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

// ── Provider ───────────────────────────────────────────────────────────────────

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser]               = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading]     = useState(true);
  const [hasLocalWallet, setHasLocalWallet] = useState(false);

  // Track whether the user is actively logged in so AppState handler skips
  // unnecessary revalidation during initial load or when already logged out.
  const isLoggedInRef = useRef(false);
  const lastValidatedAtRef = useRef(0);

  const performLogout = useCallback(async () => {
    await unregisterPushToken().catch(() => {});
    clearCsrfToken();
    await authLogout();
    setUser(null);
    isLoggedInRef.current = false;
    lastValidatedAtRef.current = 0;
  }, []);

  const initSession = useCallback(async () => {
    setIsLoading(true);
    try {
      // Check if wallet keys exist on this device
      const walletExists = await hasWallet();
      setHasLocalWallet(walletExists);

      if (!walletExists) {
        // No wallet — send to register/restore screen
        setUser(null);
        return;
      }

      // Wallet exists — try to restore the session from a stored JWT
      const currentUser = await fetchCurrentUser();
      if (currentUser) {
        setUser(currentUser);
        isLoggedInRef.current = true;
        lastValidatedAtRef.current = Date.now();
        prefetchCsrfToken();
        registerForPushNotifications().catch(() => {});
      } else {
        // JWT expired or missing — user needs to re-authenticate
        // Keep hasLocalWallet true so LoginScreen shows "Sign In" not "Register"
        setUser(null);
        isLoggedInRef.current = false;
      }
    } catch {
      setUser(null);
      isLoggedInRef.current = false;
    } finally {
      setIsLoading(false);
    }
  }, []);

  // On mount: check for existing session / wallet
  useEffect(() => {
    initSession();
  }, [initSession]);

  // ── AppState: Revalidate JWT when app returns to foreground ────────────────
  // Throttled (60s) so transient focus transitions (BiometricPrompt, Camera, Gallery,
  // Share sheet, notification shade) never trigger redundant /auth/me waterfalls.
  useEffect(() => {
    let cancelled = false;
    const subscription = AppState.addEventListener('change', async (nextState: AppStateStatus) => {
      if (nextState === 'active' && isLoggedInRef.current) {
        // Retry push token registration silently if permission was enabled in OS Settings
        // or the initial registration failed while offline.
        if (!hasRegisteredPushToken()) {
          registerForPushNotifications({ silentIfUndetermined: true }).catch(() => {});
        }
        if (Date.now() - lastValidatedAtRef.current < FOREGROUND_REVALIDATE_COOLDOWN_MS) {
          return;
        }
        try {
          const currentUser = await fetchCurrentUser();
          if (cancelled) return;
          if (!currentUser) {
            // JWT expired while backgrounded — log out cleanly
            console.log('[AuthContext] JWT expired in background — logging out');
            await performLogout();
          } else {
            lastValidatedAtRef.current = Date.now();
            // Refresh user data in case org memberships or profile changed
            setUser(currentUser);
          }
        } catch {
          // Network or 5xx error on resume — preserve current session while offline
        }
      }
    });

    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, [performLogout]);

  // ── 401 Interceptor Registration ───────────────────────────────────────────
  // Register our logout function with the api.ts response interceptor so any
  // 401 from any API call (even deep in a screen) triggers a clean session expiry.
  useEffect(() => {
    setSessionExpiredHandler(() => {
      if (isLoggedInRef.current) {
        console.log('[AuthContext] 401 received — session expired, logging out');
        performLogout();
      }
    });
  }, [performLogout]);

  const login = useCallback(async (walletAddress: string) => {
    const loggedInUser = await loginWithWallet(walletAddress);
    setUser(loggedInUser);
    isLoggedInRef.current = true;
    lastValidatedAtRef.current = Date.now();
    prefetchCsrfToken();
    registerForPushNotifications().catch(() => {});
  }, []);

  const logout = useCallback(async () => {
    await performLogout();
  }, [performLogout]);

  const refreshUser = useCallback(async () => {
    try {
      const updatedUser = await fetchCurrentUser();
      if (updatedUser) {
        lastValidatedAtRef.current = Date.now();
        setUser(updatedUser);
      } else {
        await performLogout();
      }
    } catch {
      // Transient offline/5xx error — preserve current user state
    }
  }, [performLogout]);

  const resetWalletState = useCallback(() => {
    setHasLocalWallet(false);
    setUser(null);
    isLoggedInRef.current = false;
  }, []);

  const contextValue = useMemo<AuthContextType>(
    () => ({
      user,
      isLoading,
      hasLocalWallet,
      login,
      logout,
      refreshUser,
      resetWalletState,
    }),
    [user, isLoading, hasLocalWallet, login, logout, refreshUser, resetWalletState]
  );

  return (
    <AuthContext.Provider value={contextValue}>
      {children}
    </AuthContext.Provider>
  );
}

