/**
 * Scoped browser cache & logout storage cleanup utilities (M-29).
 *
 * - All dashboard/chat caches are scoped by both `userId` and `orgId` so
 *   switching accounts or organizations never exposes another context's data.
 * - `clearAllCbStorage()` sweeps every `cb_*` key (plus `session_expired_alert`)
 *   from both `localStorage` and `sessionStorage` on logout or session expiry.
 */

export type CacheStorageKind = "session" | "local";

function getStorage(kind: CacheStorageKind): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return kind === "local" ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Builds a deterministic user+org scoped cache key (`cb_cache_<ns>_<userId>_<orgId>`).
 * Returns `null` when either `userId` or `orgId` is missing to prevent unscoped writes.
 */
export function scopedCacheKey(
  namespace: string,
  userId?: string | null,
  orgId?: string | null
): string | null {
  if (!namespace || !userId || !orgId) return null;
  return `cb_cache_${namespace}_${userId}_${orgId}`;
}

export function readScopedCache<T>(
  storageKind: CacheStorageKind,
  namespace: string,
  userId?: string | null,
  orgId?: string | null
): T | null {
  const key = scopedCacheKey(namespace, userId, orgId);
  if (!key) return null;
  const store = getStorage(storageKind);
  if (!store) return null;
  try {
    const raw = store.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function writeScopedCache<T>(
  storageKind: CacheStorageKind,
  namespace: string,
  userId: string | null | undefined,
  orgId: string | null | undefined,
  value: T
): void {
  const key = scopedCacheKey(namespace, userId, orgId);
  if (!key) return;
  const store = getStorage(storageKind);
  if (!store) return;
  try {
    store.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Removes legacy token keys from pre-cookie versions without disturbing active org state.
 */
export function clearLegacyAuthTokens(): void {
  const local = getStorage("local");
  if (!local) return;
  try {
    local.removeItem("cb_token");
    local.removeItem("cb_user");
  } catch {
    // non-blocking
  }
}

function sweepPrefixedKeys(store: Storage | null, prefixes: string[], exactKeys: string[]): void {
  if (!store) return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (!key) continue;
      if (exactKeys.includes(key) || prefixes.some((p) => key.startsWith(p))) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      store.removeItem(key);
    }
  } catch {
    // non-blocking
  }
}

/**
 * Clears EVERY `cb_*` key (including caches, chat outboxes, active org, legacy tokens)
 * and `session_expired_alert` from both `localStorage` and `sessionStorage`.
 */
export function clearAllCbStorage(): void {
  const prefixes = ["cb_"];
  const exactKeys = ["session_expired_alert"];
  sweepPrefixedKeys(getStorage("local"), prefixes, exactKeys);
  sweepPrefixedKeys(getStorage("session"), prefixes, exactKeys);
}
