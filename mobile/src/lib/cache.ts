/**
 * cache.ts
 *
 * Local caching helper for ChainBudget Mobile.
 * L-37: Never persists sensitive financial balances or chat message bodies in plaintext AsyncStorage;
 * purges all app caches cleanly on logout.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

export const CACHE_KEYS = {
  DASHBOARD: 'cb_cache_dashboard',
  ORGANIZATIONS: 'cb_cache_orgs',
  APPROVALS_PREFIX: 'cb_cache_approvals_',
  PROPOSALS_PREFIX: 'cb_cache_proposals_',
  MEMBERS_PREFIX: 'cb_cache_members_',
  NOTIFICATIONS_PREFIX: 'cb_cache_notifications_',
  BUDGETS_PREFIX: 'cb_cache_budgets_',
  TRANSACTIONS_PREFIX: 'cb_cache_txs_',
};

const PURGEABLE_CACHE_PREFIXES = [
  'cb_cache_',
  'cb_chat_cache_',
  'cb_chat_outbox_',
];

// Default Cache TTLs (in milliseconds)
export const CACHE_TTL = {
  DASHBOARD: 5 * 60 * 1000,      // 5 minutes
  ORGANIZATIONS: 10 * 60 * 1000, // 10 minutes
  BUDGETS: 5 * 60 * 1000,        // 5 minutes
  TRANSACTIONS: 3 * 60 * 1000,   // 3 minutes
  APPROVALS: 3 * 60 * 1000,      // 3 minutes
  PROPOSALS: 5 * 60 * 1000,      // 5 minutes
  MEMBERS: 10 * 60 * 1000,       // 10 minutes
  NOTIFICATIONS: 3 * 60 * 1000,  // 3 minutes
};

interface CacheEnvelope<T> {
  data: T;
  cachedAt: number;
}

export async function setCachedItem<T>(key: string, data: T): Promise<void> {
  try {
    const envelope: CacheEnvelope<T> = {
      data,
      cachedAt: Date.now(),
    };
    await AsyncStorage.setItem(key, JSON.stringify(envelope));
  } catch (err) {
    console.warn(`[Cache] Failed to save ${key}:`, err);
  }
}

export async function getCachedItem<T>(
  key: string,
  maxAgeMs?: number
): Promise<T | null> {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return null;

    const envelope: CacheEnvelope<T> = JSON.parse(raw);

    if (!envelope || typeof envelope.cachedAt !== 'number') {
      return (envelope as unknown as T) || null;
    }

    if (maxAgeMs !== undefined && Date.now() - envelope.cachedAt > maxAgeMs) {
      return null;
    }

    return envelope.data;
  } catch {
    return null;
  }
}

// ── Dashboard Cache with Sensitive Field Stripping (L-37) ─────────────────────

export interface DashboardCacheData {
  organizations?: any[];
  activeOrgId?: string;
  personalBalance?: string;
  budgets?: any[];
  recentTransactions?: any[];
  updatedAt?: number;
}

/**
 * Save cached dashboard metadata snapshot — strictly drops sensitive wallet balances (L-37).
 */
export async function setCachedDashboard(data: DashboardCacheData) {
  try {
    const existing = (await getCachedDashboard(false)) || {};
    const { personalBalance: _droppedBalance, ...sanitizedIncoming } = data;
    const { personalBalance: _droppedExisting, ...sanitizedExisting } = existing;
    const merged = { ...sanitizedExisting, ...sanitizedIncoming, updatedAt: Date.now() };
    await setCachedItem(CACHE_KEYS.DASHBOARD, merged);
  } catch (err) {
    console.warn('[Cache] Failed to save dashboard cache:', err);
  }
}

export async function getCachedDashboard(
  enforceTtl = true
): Promise<DashboardCacheData | null> {
  const ttl = enforceTtl ? CACHE_TTL.DASHBOARD : undefined;
  const cached = await getCachedItem<DashboardCacheData>(CACHE_KEYS.DASHBOARD, ttl);
  if (!cached) return null;
  const { personalBalance: _dropped, ...safe } = cached;
  return safe;
}

export async function setCachedOrganizations(data: any[]) {
  await setCachedItem(CACHE_KEYS.ORGANIZATIONS, data);
}

export async function getCachedOrganizations(enforceTtl = true): Promise<any[] | null> {
  const ttl = enforceTtl ? CACHE_TTL.ORGANIZATIONS : undefined;
  return getCachedItem<any[]>(CACHE_KEYS.ORGANIZATIONS, ttl);
}

export async function setCachedBudgets(orgId: string, data: any[]) {
  if (!orgId) return;
  await setCachedItem(`${CACHE_KEYS.BUDGETS_PREFIX}${orgId}`, data);
}

export async function getCachedBudgets(orgId: string, enforceTtl = true): Promise<any[] | null> {
  if (!orgId) return null;
  const ttl = enforceTtl ? CACHE_TTL.BUDGETS : undefined;
  return getCachedItem<any[]>(`${CACHE_KEYS.BUDGETS_PREFIX}${orgId}`, ttl);
}

export async function setCachedTransactions(orgId: string, data: any[]) {
  if (!orgId) return;
  await setCachedItem(`${CACHE_KEYS.TRANSACTIONS_PREFIX}${orgId}`, data);
}

export async function getCachedTransactions(orgId: string, enforceTtl = true): Promise<any[] | null> {
  if (!orgId) return null;
  const ttl = enforceTtl ? CACHE_TTL.TRANSACTIONS : undefined;
  return getCachedItem<any[]>(`${CACHE_KEYS.TRANSACTIONS_PREFIX}${orgId}`, ttl);
}

// ── Extended Caches: Approvals, Proposals, Members, Notifications ─────────────

export async function setCachedApprovals(orgId: string, data: any[]) {
  if (!orgId) return;
  await setCachedItem(`${CACHE_KEYS.APPROVALS_PREFIX}${orgId}`, data);
}

export async function getCachedApprovals(orgId: string, enforceTtl = true): Promise<any[] | null> {
  if (!orgId) return null;
  const ttl = enforceTtl ? CACHE_TTL.APPROVALS : undefined;
  return getCachedItem<any[]>(`${CACHE_KEYS.APPROVALS_PREFIX}${orgId}`, ttl);
}

export async function setCachedProposals(orgId: string, data: any[]) {
  if (!orgId) return;
  await setCachedItem(`${CACHE_KEYS.PROPOSALS_PREFIX}${orgId}`, data);
}

export async function getCachedProposals(orgId: string, enforceTtl = true): Promise<any[] | null> {
  if (!orgId) return null;
  const ttl = enforceTtl ? CACHE_TTL.PROPOSALS : undefined;
  return getCachedItem<any[]>(`${CACHE_KEYS.PROPOSALS_PREFIX}${orgId}`, ttl);
}

export async function setCachedMembers(orgId: string, data: any[]) {
  if (!orgId) return;
  await setCachedItem(`${CACHE_KEYS.MEMBERS_PREFIX}${orgId}`, data);
}

export async function getCachedMembers(orgId: string, enforceTtl = true): Promise<any[] | null> {
  if (!orgId) return null;
  const ttl = enforceTtl ? CACHE_TTL.MEMBERS : undefined;
  return getCachedItem<any[]>(`${CACHE_KEYS.MEMBERS_PREFIX}${orgId}`, ttl);
}

export async function setCachedNotifications(orgId: string, data: any[]) {
  if (!orgId) return;
  await setCachedItem(`${CACHE_KEYS.NOTIFICATIONS_PREFIX}${orgId}`, data);
}

export async function getCachedNotifications(orgId: string, enforceTtl = true): Promise<any[] | null> {
  if (!orgId) return null;
  const ttl = enforceTtl ? CACHE_TTL.NOTIFICATIONS : undefined;
  return getCachedItem<any[]>(`${CACHE_KEYS.NOTIFICATIONS_PREFIX}${orgId}`, ttl);
}

/**
 * L-37: Wipes all ChainBudget plaintext AsyncStorage caches (including any legacy chat caches) on logout.
 */
export async function clearAllAppCaches(): Promise<void> {
  try {
    const allKeys = await AsyncStorage.getAllKeys();
    const targetKeys = allKeys.filter((k) =>
      PURGEABLE_CACHE_PREFIXES.some((prefix) => k.startsWith(prefix))
    );
    if (targetKeys.length > 0) {
      await AsyncStorage.multiRemove(targetKeys);
    }
  } catch (err) {
    console.warn('[Cache] Failed to clear app caches:', err);
  }
}

/**
 * Prunes expired local cache items and removes any legacy plaintext chat caches.
 */
export async function pruneExpiredCache(maxAgeMs = 24 * 60 * 60 * 1000): Promise<void> {
  try {
    const allKeys = await AsyncStorage.getAllKeys();
    // Always purge legacy plaintext chat caches/outboxes from AsyncStorage (L-37)
    const legacyChatKeys = allKeys.filter(
      (k) => k.startsWith('cb_chat_cache_') || k.startsWith('cb_chat_outbox_')
    );
    if (legacyChatKeys.length > 0) {
      await AsyncStorage.multiRemove(legacyChatKeys);
    }

    const cbKeys = allKeys.filter((k) => k.startsWith('cb_cache_'));
    for (const key of cbKeys) {
      const raw = await AsyncStorage.getItem(key);
      if (!raw) continue;
      try {
        const envelope = JSON.parse(raw);
        if (envelope && typeof envelope.cachedAt === 'number') {
          if (Date.now() - envelope.cachedAt > maxAgeMs) {
            await AsyncStorage.removeItem(key);
          }
        }
      } catch {
        await AsyncStorage.removeItem(key);
      }
    }
  } catch (err) {
    console.warn('[Cache] Failed to prune expired cache:', err);
  }
}
