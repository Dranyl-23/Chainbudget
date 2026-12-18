/**
 * OrgContext.tsx
 *
 * Shared organization state for ChainBudget Mobile.
 *
 * Problem solved:
 *   Previously, DashboardScreen, ApprovalsScreen, GovernanceScreen, and
 *   NotificationsScreen each independently called GET /organizations on mount.
 *   This caused:
 *     1. 4 simultaneous duplicate API calls on every cold start.
 *     2. The active org selection NOT being shared — switching org on the
 *        Dashboard had zero effect on what Approvals or Governance showed.
 *
 * Solution:
 *   This context fetches organizations once after login and provides a single
 *   shared activeOrgId that all screens subscribe to. Switching org in any
 *   screen switches it everywhere.
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useRef,
} from 'react';
import api from '../lib/api';
import { getCachedOrganizations, setCachedOrganizations } from '../lib/cache';
import { useAuth } from './AuthContext';

// ── Types ──────────────────────────────────────────────────────────────────────

export type OrgSummary = {
  _id: string;
  name: string;
  type?: string;
  logoUrl?: string;
  subsidyAmount?: number;
  contractAddress?: string;
  isActive?: boolean;
  [key: string]: any;
};

type OrgContextType = {
  /** Full list of organizations the user is a member of. */
  organizations: OrgSummary[];

  /** Currently selected org ID (shared across all screens). */
  activeOrgId: string | null;

  /** The full org object for the active org. */
  activeOrg: OrgSummary | null;

  /** True while the initial org list is being fetched. */
  isLoadingOrgs: boolean;

  /**
   * Switch the active org.
   * All screens subscribed to useOrg() will react immediately.
   */
  setActiveOrgId: (orgId: string) => void;

  /**
   * Re-fetch the organization list from the backend.
   * Call after creating or leaving an org.
   */
  refreshOrgs: () => Promise<void>;
};

// ── Context ────────────────────────────────────────────────────────────────────

const OrgContext = createContext<OrgContextType>({
  organizations: [],
  activeOrgId: null,
  activeOrg: null,
  isLoadingOrgs: false,
  setActiveOrgId: () => {},
  refreshOrgs: async () => {},
});

export function useOrg(): OrgContextType {
  return useContext(OrgContext);
}

// ── Provider ───────────────────────────────────────────────────────────────────

function extractOrgsFromMemberships(memberships?: any[]): OrgSummary[] {
  if (!Array.isArray(memberships) || memberships.length === 0) return [];
  return memberships
    .filter((m: any) => m?.isActive !== false && m?.organization)
    .map((m: any) => {
      const orgObj = typeof m.organization === 'object' ? m.organization : null;
      const id = orgObj?._id || orgObj?.id || (typeof m.organization === 'string' ? m.organization : null);
      if (!id) return null;
      return {
        ...(orgObj || {}),
        _id: String(id),
        name: orgObj?.name || m.organizationName || 'Organization',
        subsidyAmount: orgObj?.subsidyAmount ?? 0,
      } as OrgSummary;
    })
    .filter((o): o is OrgSummary => Boolean(o && o._id));
}

export function OrgProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id ?? (user as any)?._id ?? null;

  const [organizations, setOrganizations] = useState<OrgSummary[]>([]);
  const [activeOrgId, setActiveOrgIdState] = useState<string | null>(null);
  const [isLoadingOrgs, setIsLoadingOrgs] = useState(false);

  const userRef = useRef(user);
  useEffect(() => { userRef.current = user; }, [user]);

  const applyOrgList = useCallback((orgs: OrgSummary[]) => {
    setOrganizations(orgs);
    if (orgs.length > 0) {
      setActiveOrgIdState((prev) =>
        prev && orgs.some((o) => o._id === prev) ? prev : orgs[0]._id
      );
    }
  }, []);

  const fetchOrgs = useCallback(async (silent = false) => {
    if (!silent) setIsLoadingOrgs(true);
    try {
      const res = await api.get('/organizations');
      const orgs: OrgSummary[] = res.data || [];

      // Fallback: seed from user.memberships if API returns empty
      const currentUser = userRef.current;
      if (orgs.length === 0 && currentUser?.memberships?.length) {
        const fromMemberships = extractOrgsFromMemberships(currentUser.memberships);
        applyOrgList(fromMemberships);
        if (fromMemberships.length > 0) {
          setCachedOrganizations(fromMemberships).catch(() => {});
        }
        return;
      }

      applyOrgList(orgs);
      if (orgs.length > 0) {
        setCachedOrganizations(orgs).catch(() => {});
      }
    } catch (err: any) {
      console.warn('[OrgContext] Failed to fetch organizations:', err?.message || err);
    } finally {
      setIsLoadingOrgs(false);
    }
  }, [applyOrgList]);

  // ── Hydrate instantly & revalidate whenever the authenticated user ID changes ──
  useEffect(() => {
    let cancelled = false;
    let networkResolved = false;
    if (userId) {
      // 1. Instant synchronous seed from user.memberships (already loaded by /auth/me)
      const seeded = extractOrgsFromMemberships(userRef.current?.memberships);
      if (seeded.length > 0) {
        applyOrgList(seeded);
      }

      // 2. Instant cache hydrate (only if network hasn't already returned fresher data)
      getCachedOrganizations()
        .then((cached) => {
          if (!cancelled && !networkResolved && cached && cached.length > 0) {
            applyOrgList(cached);
          }
        })
        .catch(() => {});

      // 3. Authoritative background refresh from /organizations
      fetchOrgs(seeded.length > 0).finally(() => {
        networkResolved = true;
      });
    } else {
      // Logged out — clear org state
      setOrganizations([]);
      setActiveOrgIdState(null);
      setIsLoadingOrgs(false);
    }
    return () => {
      cancelled = true;
    };
  }, [userId, applyOrgList, fetchOrgs]);

  const setActiveOrgId = useCallback((orgId: string) => {
    setActiveOrgIdState(orgId);
  }, []);

  const refreshOrgs = useCallback(async () => {
    await fetchOrgs(false);
  }, [fetchOrgs]);

  const activeOrg = useMemo(
    () => organizations.find((o) => o._id === activeOrgId) ?? null,
    [organizations, activeOrgId]
  );

  const contextValue = useMemo<OrgContextType>(
    () => ({
      organizations,
      activeOrgId,
      activeOrg,
      isLoadingOrgs,
      setActiveOrgId,
      refreshOrgs,
    }),
    [organizations, activeOrgId, activeOrg, isLoadingOrgs, setActiveOrgId, refreshOrgs]
  );

  return (
    <OrgContext.Provider value={contextValue}>
      {children}
    </OrgContext.Provider>
  );
}
