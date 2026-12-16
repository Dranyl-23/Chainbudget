"use client";

import React, { createContext, useContext, useEffect, useState, useCallback, useMemo, useRef } from "react";
import { linkWallet, isMetaMaskInstalled } from "@/lib/wallet";
import { clearAllCbStorage, clearLegacyAuthTokens } from "@/lib/cache";
import api from "@/lib/api";

export interface UserOrgRef {
  _id?: string;
  id?: string;
  name?: string;
  logoUrl?: string;
}

export interface UserMembership {
  organization?: string | UserOrgRef;
  roleLevel: number;
  roleLabel?: string;
  isActive?: boolean;
  hasSBT?: boolean;
  sbtTokenId?: string;
}

export interface User {
  id: string;
  walletAddress: string;
  displayName?: string;
  avatarUrl?: string;
  linkedWallets?: string[];
  isSuperAdmin: boolean;
  memberships: UserMembership[];
}

export interface AsgardeoAuthState {
  isAuthenticated?: boolean;
  isLoading?: boolean;
}

export interface AsgardeoAuthContext {
  state?: AsgardeoAuthState;
  signIn: () => Promise<unknown>;
  signOut: () => Promise<unknown>;
  getAccessToken: () => Promise<string | null>;
}

interface SessionResult {
  user: User | null;
}

interface AuthContextType {
  user: User | null;
  walletAddress: string | null;
  isLoading: boolean;
  isConnected: boolean;
  login: () => Promise<void>;
  register: () => Promise<void>;
  logout: () => Promise<void>;
  error: string | null;
  activeOrgId: string | null;
  setActiveOrgId: (id: string) => void;
  isAsgardeoAuthenticated: boolean;
  linkMetaMask: () => Promise<void>;
  refreshUser: () => Promise<void>;
  /**
   * M-30 & H-05 FIX: Re-authenticates with Asgardeo, re-establishes the HttpOnly
   * cookie session, updates AuthContext user state, and returns the verified `User`
   * (or `null` if refresh or cookie session establishment fails). Never exposes raw JWTs.
   */
  refreshToken: () => Promise<User | null>;
}

const AuthContext = createContext<AuthContextType | null>(null);

/**
 * H-05 FIX: Restore session by calling the Next.js HttpOnly cookie proxy.
 * No localStorage access; never returns or stores raw session tokens in JS.
 */
async function restoreSessionFromCookie(): Promise<SessionResult | null> {
  try {
    const res = await fetch("/api/auth/session", {
      credentials: "include",
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { user?: User | null };
    return { user: data.user ?? null };
  } catch {
    return null;
  }
}

/**
 * H-05 FIX: Establish session by posting the Asgardeo token to the same-origin proxy.
 * The proxy validates the token, stores it exclusively in an HttpOnly cookie, and
 * returns only the user profile.
 */
async function establishCookieSession(accessToken: string): Promise<SessionResult | null> {
  try {
    const res = await fetch("/api/auth/session", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: accessToken }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { user?: User | null };
    return data.user ? { user: data.user } : null;
  } catch {
    return null;
  }
}

/**
 * Destroy session by calling DELETE on the proxy — clears the HttpOnly cookie.
 */
async function destroyCookieSession(): Promise<void> {
  try {
    await fetch("/api/auth/session", { method: "DELETE", credentials: "include" });
  } catch {
    // Best-effort: always proceed with local state cleanup
  }
}

function getValidOrgId(user: User, preferredOrgId?: string | null): string | null {
  if (!user.memberships || user.memberships.length === 0) return null;
  const activeMemberships = user.memberships.filter((m) => m.isActive !== false);
  if (activeMemberships.length === 0) return null;

  if (preferredOrgId) {
    const match = activeMemberships.find((m) => {
      const org = m.organization;
      const id = typeof org === "string" ? org : org?._id || org?.id;
      return id === preferredOrgId;
    });
    if (match) return preferredOrgId;
  }

  const firstOrg = activeMemberships[0].organization;
  return typeof firstOrg === "string" ? firstOrg : firstOrg?._id || firstOrg?.id || null;
}

export function ChainBudgetAuthProvider({
  children,
  asgardeoAuth,
}: {
  children: React.ReactNode;
  asgardeoAuth?: AsgardeoAuthContext | null;
}) {
  const { state: asgardeoState, signIn, signOut, getAccessToken } = asgardeoAuth || {};

  const [user, setUser] = useState<User | null>(null);
  const [walletAddress, setWalletAddress] = useState<string | null>(null);
  const [cookieLoading, setCookieLoading] = useState(true);
  const [asgardeoSyncing, setAsgardeoSyncing] = useState(false);
  const [isConnected, setIsConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeOrgId, setActiveOrgIdState] = useState<string | null>(null);

  const getAccessTokenRef = useRef(getAccessToken);
  const lastSyncedTokenRef = useRef<string | null>(null);
  const syncInFlightRef = useRef<boolean>(false);
  const isMountedRef = useRef<boolean>(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    getAccessTokenRef.current = getAccessToken;
  }, [getAccessToken]);

  const applyAuthenticatedUser = useCallback((sessionUser: User) => {
    setUser(sessionUser);
    setWalletAddress(sessionUser.walletAddress);
    setIsConnected(Boolean(sessionUser.walletAddress));

    const savedOrg = typeof window !== "undefined" ? localStorage.getItem("cb_active_org") : null;
    const validOrgId = getValidOrgId(sessionUser, savedOrg);
    setActiveOrgIdState(validOrgId);
    if (typeof window !== "undefined" && validOrgId) {
      localStorage.setItem("cb_active_org", validOrgId);
    }
  }, []);

  // activeOrgId: non-sensitive UI selection persisted locally and cleared on logout
  const setActiveOrgId = useCallback((id: string) => {
    setActiveOrgIdState(id);
    if (typeof window !== "undefined") {
      localStorage.setItem("cb_active_org", id);
    }
  }, []);

  /**
   * Session restoration reads exclusively from the HttpOnly cookie via `/api/auth/session`.
   */
  useEffect(() => {
    let isCancelled = false;

    const restoreSession = async () => {
      try {
        // Remove any legacy token keys from pre-cookie versions without clearing cb_active_org
        clearLegacyAuthTokens();

        const sessionResult = await restoreSessionFromCookie();

        if (sessionResult && sessionResult.user && !isCancelled) {
          applyAuthenticatedUser(sessionResult.user);
        }
      } catch (err: unknown) {
        console.error("Session restoration error:", err);
      } finally {
        if (!isCancelled) setCookieLoading(false);
      }
    };

    void restoreSession();
    return () => {
      isCancelled = true;
    };
  }, [applyAuthenticatedUser]);

  /**
   * When Asgardeo authenticates, exchange the access token at `/api/auth/session`
   * ONCE per distinct access token (deduped across re-renders caused by Asgardeo's
   * non-memoized `getAccessToken` reference).
   *
   * Uses `isMountedRef` instead of a per-effect cancellation flag so React Strict Mode's
   * double-mount cleanup does not strand `asgardeoSyncing` at `true` while `syncInFlightRef`
   * deduplicates the second mount.
   */
  useEffect(() => {
    const handleAuth = async () => {
      if (asgardeoState?.isAuthenticated) {
        if (syncInFlightRef.current) return;
        syncInFlightRef.current = true;
        if (isMountedRef.current) setAsgardeoSyncing(true);
        try {
          const fetchToken = getAccessTokenRef.current;
          const asgardeoToken = fetchToken ? await fetchToken() : null;
          if (!asgardeoToken) {
            return;
          }

          if (lastSyncedTokenRef.current === asgardeoToken) {
            return;
          }

          const sessionResult = await establishCookieSession(asgardeoToken);

          if (isMountedRef.current && sessionResult && sessionResult.user) {
            lastSyncedTokenRef.current = asgardeoToken;
            applyAuthenticatedUser(sessionResult.user);
          }
        } catch (err: unknown) {
          console.error("Backend sync failed:", err);
        } finally {
          syncInFlightRef.current = false;
          if (isMountedRef.current) setAsgardeoSyncing(false);
        }
      } else if (!asgardeoState?.isLoading && isMountedRef.current) {
        lastSyncedTokenRef.current = null;
        setAsgardeoSyncing(false);
      }
    };

    if (!asgardeoState?.isLoading) {
      void handleAuth();
    }
  }, [
    asgardeoState?.isAuthenticated,
    asgardeoState?.isLoading,
    applyAuthenticatedUser,
  ]);

  const performLogout = useCallback(async () => {
    lastSyncedTokenRef.current = null;
    await destroyCookieSession();
    // M-29 FIX: Clear every `cb_*` key (including dashboard/chat caches & outboxes)
    // and `session_expired_alert` from both localStorage and sessionStorage.
    clearAllCbStorage();
    if (signOut) void signOut();
    setUser(null);
    setWalletAddress(null);
    setIsConnected(false);
    setActiveOrgIdState(null);
  }, [signOut]);

  // Session expired handler: listen for the event dispatched by api.ts interceptor
  useEffect(() => {
    const handler = async () => {
      await performLogout();
    };
    window.addEventListener("cb_session_expired", handler);
    return () => window.removeEventListener("cb_session_expired", handler);
  }, [performLogout]);

  const login = useCallback(async () => {
    try {
      if (signIn) await signIn();
    } catch (err: unknown) {
      console.error("Asgardeo sign in error:", err);
    }
  }, [signIn]);

  const register = useCallback(async () => {
    try {
      if (signIn) await signIn();
    } catch (err: unknown) {
      console.error("Asgardeo register error:", err);
    }
  }, [signIn]);

  const linkMetaMask = useCallback(async () => {
    try {
      if (!isMetaMaskInstalled()) throw new Error("MetaMask not installed");
      const { user: linkedUser } = await linkWallet();

      setUser(linkedUser);
      setWalletAddress(linkedUser.walletAddress);
      setIsConnected(true);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to link MetaMask";
      setError(message);
      throw err;
    }
  }, []);

  const logout = useCallback(async () => {
    await performLogout();
  }, [performLogout]);

  const refreshUser = useCallback(async () => {
    try {
      const res = await api.get<{ user?: User } | User>("/users/me");
      const data = res.data;
      const userData = "user" in data && data.user ? data.user : (data as User);
      if (userData) {
        applyAuthenticatedUser(userData);
      }
    } catch (err: unknown) {
      console.error("Failed to refresh user:", err);
    }
  }, [applyAuthenticatedUser]);

  /**
   * M-30 & H-05 FIX: Re-authenticate with Asgardeo, verify the result of
   * `establishCookieSession`, update AuthContext state on success, and return
   * `null` on failure (never returning or exposing raw tokens).
   */
  const refreshToken = useCallback(async (): Promise<User | null> => {
    try {
      if (!getAccessToken) return null;
      const freshToken = await getAccessToken();
      if (!freshToken) return null;

      const sessionResult = await establishCookieSession(freshToken);
      if (!sessionResult || !sessionResult.user) {
        return null;
      }

      applyAuthenticatedUser(sessionResult.user);
      return sessionResult.user;
    } catch (err: unknown) {
      console.warn("Failed to refresh session:", err);
      return null;
    }
  }, [getAccessToken, applyAuthenticatedUser]);

  // Once the HttpOnly cookie session has already verified `user`, don't block the UI
  // waiting for background Asgardeo SDK rehydration/sync.
  const isLoading =
    cookieLoading || (!user && (asgardeoSyncing || (asgardeoState?.isLoading ?? true)));
  const isAsgardeoAuthenticated = asgardeoState?.isAuthenticated || false;

  const contextValue = useMemo<AuthContextType>(
    () => ({
      user,
      walletAddress,
      isLoading,
      isConnected,
      login,
      register,
      logout,
      error,
      activeOrgId,
      setActiveOrgId,
      isAsgardeoAuthenticated,
      linkMetaMask,
      refreshUser,
      refreshToken,
    }),
    [
      user,
      walletAddress,
      isLoading,
      isConnected,
      login,
      register,
      logout,
      error,
      activeOrgId,
      setActiveOrgId,
      isAsgardeoAuthenticated,
      linkMetaMask,
      refreshUser,
      refreshToken,
    ]
  );

  return (
    <AuthContext.Provider value={contextValue}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
