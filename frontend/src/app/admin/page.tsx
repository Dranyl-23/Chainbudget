"use client";

import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { useRouter } from "next/navigation";
import {
  Building2, Users, ArrowLeftRight, Activity,
  Search, RefreshCw, Ban, CheckCircle2, ChevronLeft,
  ChevronRight, Link2, Crown, AlertTriangle, BarChart3,
  Globe, LogOut, Wallet, ShieldCheck, ShieldAlert, Lock,
} from "lucide-react";
import api from "@/lib/api";
import { getExplorerTxUrl } from "@/lib/config";
import toast from "react-hot-toast";
import AdminOrgVerificationsPanel from "@/components/AdminOrgVerificationsPanel";
import CustomSelect from "@/components/CustomSelect";
import { ThemeToggle } from "@/components/ui/OvertakePrimitives";

// ── Types ────────────────────────────────────────────────────────────────────
interface PlatformStats {
  totalOrgs: number;
  activeOrgs: number;
  suspendedOrgs: number;
  totalUsers: number;
  totalTransactions: number;
  pendingTransactions: number;
  pendingOrgApplications?: number;
  totalAuditLogs: number;
}

interface OrgRow {
  _id: string;
  name: string;
  type: string;
  isActive: boolean;
  isPrivate?: boolean;
  memberCount: number;
  txCount: number;
  pendingCount: number;
  highValueThreshold: number;
  createdAt: string;
  createdBy?: { walletAddress: string; displayName?: string };
  verification?: {
    status: "legacy_unverified" | "pending" | "verified" | "revoked";
    tier?: string;
    verifiedAt?: string;
    dossierHash?: string;
  };
}

interface UserRow {
  _id: string;
  walletAddress: string;
  displayName?: string;
  isSuperAdmin: boolean;
  isActive: boolean;
  lastLogin?: string;
  createdAt: string;
  memberships: { organization?: { name: string; type: string }; roleLevel: number; roleLabel?: string }[];
}

interface ActivityLog {
  _id: string;
  action: string;
  createdAt: string;
  actor?: { walletAddress: string; displayName?: string };
  organization?: { name: string };
  blockchainTxHash?: string;
}

const ORG_TYPE_LABELS: Record<string, string> = {
  student_org: "Student Org",
  barangay: "Barangay",
  homeowners_association: "HOA",
  ngo: "NGO",
  cooperative: "Cooperative",
  church: "Church",
  sports_club: "Sports Club",
  startup: "Startup",
  family: "Family",
  fundraising: "Fundraising",
};

const ROLE_LABELS: Record<number, string> = {
  1: "Executive Approver",
  2: "Finance Officer",
  3: "Member",
  4: "Public Viewer",
};

// ── Component ────────────────────────────────────────────────────────────────
export default function AdminPage() {
  const { user, isLoading, logout, walletAddress } = useAuth();
  const router = useRouter();

  const [tab, setTab] = useState<"overview" | "verifications" | "orgs" | "users" | "activity">("overview");
  const [stats, setStats] = useState<PlatformStats | null>(null);
  const [orgs, setOrgs] = useState<OrgRow[]>([]);
  const [orgTotal, setOrgTotal] = useState(0);
  const [orgPage, setOrgPage] = useState(1);
  const [orgSearch, setOrgSearch] = useState("");
  const [orgStatus, setOrgStatus] = useState("all");
  const [orgRefreshTrigger, setOrgRefreshTrigger] = useState(0);

  const [users, setUsers] = useState<UserRow[]>([]);
  const [userTotal, setUserTotal] = useState(0);
  const [userPage, setUserPage] = useState(1);
  const [userSearch, setUserSearch] = useState("");
  const [userRefreshTrigger, setUserRefreshTrigger] = useState(0);

  const [activity, setActivity] = useState<ActivityLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [suspending, setSuspending] = useState<string | null>(null);
  const [togglingVisibility, setTogglingVisibility] = useState<string | null>(null);

  const shortAddr = (addr?: string) => addr ? `${addr.slice(0, 6)}…${addr.slice(-4)}` : "No Wallet";

  // Guard: redirect non-super-admins once auth state settles.
  // SuperAdmin console only requires a verified SuperAdmin session (not a linked MetaMask wallet).
  useEffect(() => {
    if (isLoading) return;
    if (!user?.isSuperAdmin) {
      router.replace("/dashboard");
    }
  }, [isLoading, user, router]);

  const reloadOverviewData = useCallback(async () => {
    if (!user?.isSuperAdmin) return;
    try {
      const [statsRes, activityRes] = await Promise.all([
        api.get("/admin/stats"),
        api.get("/admin/activity"),
      ]);
      setStats(statsRes.data);
      setActivity(activityRes.data);
    } catch {
      toast.error("Failed to load platform stats");
    }
  }, [user?.isSuperAdmin]);

  // ── Effect 1: Initial Platform Stats & Activity ────────────────────────────
  useEffect(() => {
    if (!user?.isSuperAdmin) return;
    let isCancelled = false;

    const loadOverview = async () => {
      try {
        const [statsRes, activityRes] = await Promise.all([
          api.get("/admin/stats"),
          api.get("/admin/activity"),
        ]);
        if (!isCancelled) {
          setStats(statsRes.data);
          setActivity(activityRes.data);
        }
      } catch {
        if (!isCancelled) {
          toast.error("Failed to load platform stats");
        }
      } finally {
        if (!isCancelled) {
          setLoading(false);
        }
      }
    };

    loadOverview();

    return () => {
      isCancelled = true;
    };
  }, [user?.isSuperAdmin]);

  // ── Effect 2: Load Organizations on filter, pagination, or refresh ────────
  useEffect(() => {
    if (!user?.isSuperAdmin) return;
    let isCancelled = false;

    const loadOrgs = async () => {
      try {
        const res = await api.get("/admin/organizations", {
          params: { search: orgSearch, status: orgStatus, page: orgPage, limit: 15 },
        });
        if (!isCancelled) {
          setOrgs(res.data.organizations);
          setOrgTotal(res.data.total);
        }
      } catch {
        if (!isCancelled) {
          toast.error("Failed to load organizations");
        }
      }
    };

    loadOrgs();

    return () => {
      isCancelled = true;
    };
  }, [user?.isSuperAdmin, orgSearch, orgStatus, orgPage, orgRefreshTrigger]);

  // ── Effect 3: Load Users on search, pagination, or refresh ────────────────
  useEffect(() => {
    if (!user?.isSuperAdmin) return;
    let isCancelled = false;

    const loadUsers = async () => {
      try {
        const res = await api.get("/admin/users", {
          params: { search: userSearch, page: userPage, limit: 15 },
        });
        if (!isCancelled) {
          setUsers(res.data.users);
          setUserTotal(res.data.total);
        }
      } catch {
        if (!isCancelled) {
          toast.error("Failed to load users");
        }
      }
    };

    loadUsers();

    return () => {
      isCancelled = true;
    };
  }, [user?.isSuperAdmin, userSearch, userPage, userRefreshTrigger]);

  // ── Refresh helpers ────────────────────────────────────────────────────────
  const refreshActivity = async () => {
    try {
      const res = await api.get("/admin/activity");
      setActivity(res.data);
      toast.success("Activity refreshed");
    } catch {
      toast.error("Failed to load activity");
    }
  };

  const refreshOrgs = () => setOrgRefreshTrigger((t) => t + 1);
  const refreshUsers = () => setUserRefreshTrigger((t) => t + 1);

  // ── Suspend / Activate org ──────────────────────────────────────────────────
  const toggleSuspend = async (org: OrgRow) => {
    setSuspending(org._id);
    try {
      const res = await api.patch(`/admin/organizations/${org._id}/suspend`);
      const updated = res.data.organization;
      setOrgs((prev) => prev.map((o) => (o._id === org._id ? { ...o, isActive: updated.isActive } : o)));
      setStats((prev) =>
        prev
          ? {
              ...prev,
              activeOrgs: updated.isActive ? prev.activeOrgs + 1 : prev.activeOrgs - 1,
              suspendedOrgs: updated.isActive ? prev.suspendedOrgs - 1 : prev.suspendedOrgs + 1,
            }
          : prev
      );
      toast.success(`"${org.name}" ${updated.isActive ? "re-activated" : "suspended"}`);
    } catch {
      toast.error("Failed to update organization status");
    } finally {
      setSuspending(null);
    }
  };

  // ── Toggle Public / Private visibility ─────────────────────────────────────
  const toggleVisibility = async (org: OrgRow) => {
    setTogglingVisibility(org._id);
    try {
      const res = await api.patch(`/admin/organizations/${org._id}/visibility`, {
        isPrivate: !org.isPrivate,
      });
      const updated = res.data.organization;
      setOrgs((prev) =>
        prev.map((o) => (o._id === org._id ? { ...o, isPrivate: Boolean(updated.isPrivate) } : o))
      );
      toast.success(
        updated.isPrivate
          ? `"${org.name}" set to Private (hidden from Public Explorer)`
          : `"${org.name}" set to Public (visible in Public Explorer)`
      );
    } catch {
      toast.error("Failed to update organization visibility");
    } finally {
      setTogglingVisibility(null);
    }
  };

  // ── Revoke Org Verification ─────────────────────────────────────────────────
  const handleRevokeVerification = async (org: OrgRow) => {
    const reason = window.prompt(
      `Enter revocation reason for "${org.name}" (min 5 characters):`
    );
    if (!reason || reason.trim().length < 5) return;
    try {
      await api.post(`/admin/organizations/${org._id}/revoke-verification`, {
        reason: reason.trim(),
      });
      toast.success(`Revoked verification for "${org.name}"`);
      refreshOrgs();
      reloadOverviewData();
    } catch {
      toast.error("Failed to revoke verification");
    }
  };

  if (isLoading || (Boolean(user?.isSuperAdmin) && loading)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--color-bg)]">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 rounded-full border-2 border-[#122020] dark:border-[#9efc65] border-t-transparent animate-spin" />
          <p className="text-xs text-[var(--color-text-secondary)]">Loading Platform Admin...</p>
        </div>
      </div>
    );
  }

  if (!user?.isSuperAdmin) return null;

  const totalOrgPages = Math.ceil(orgTotal / 15);
  const totalUserPages = Math.ceil(userTotal / 15);

  return (
    <div className="min-h-screen flex flex-col bg-[var(--color-bg)] text-[var(--color-text-primary)]">
      {/* ── Top bar ────────────────────────────────────────────────────────── */}
      <header className="sticky top-0 z-30 flex flex-col sm:flex-row sm:items-center justify-between px-4 sm:px-6 py-3 border-b border-[var(--color-border)] gap-3 sm:gap-0 bg-[var(--color-surface-card)]/95 backdrop-blur-md">
        <div className="flex items-center justify-between w-full sm:w-auto">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => router.push("/dashboard")}
              aria-label="Back to dashboard"
              className="w-8 h-8 flex items-center justify-center rounded-full bg-[var(--color-surface)] border border-[var(--color-border)] hover:border-[#122020] dark:hover:border-[#9efc65] transition-colors text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] shrink-0 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" aria-hidden="true" />
            </button>
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-[#122020] flex items-center justify-center shrink-0">
                <Crown className="w-4 h-4 text-[#9efc65]" aria-hidden="true" />
              </div>
              <div>
                <h1 className="text-xs font-bold leading-tight text-[var(--color-text-primary)] uppercase tracking-wider">
                  Platform Admin
                </h1>
                <p className="text-[10px] text-[var(--color-text-muted)] leading-tight hidden sm:block">
                  ChainBudget Super Admin Console
                </p>
              </div>
            </div>
          </div>

          {/* Mobile Controls */}
          <div className="sm:hidden flex items-center gap-2">
            <ThemeToggle />
            <button
              type="button"
              onClick={logout}
              aria-label="Disconnect wallet"
              className="flex items-center justify-center w-8 h-8 rounded-full bg-[var(--color-surface)] text-[var(--color-text-secondary)] border border-[var(--color-border)] cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2.5 overflow-x-auto pb-1 sm:pb-0 hide-scrollbar">
          <div className="flex items-center gap-2 px-3 py-1 rounded-full bg-[var(--color-surface)] border border-[var(--color-border)] whitespace-nowrap">
            <Wallet className="w-3.5 h-3.5 text-[var(--color-text-muted)] shrink-0" aria-hidden="true" />
            <span className="text-xs font-mono text-[var(--color-text-primary)]">
              {walletAddress ? shortAddr(walletAddress) : ""}
            </span>
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#122020] text-[#9efc65] font-bold">
              SUPER ADMIN
            </span>
          </div>

          <div className="hidden sm:block">
            <ThemeToggle />
          </div>

          {/* Desktop Disconnect Button */}
          <button
            type="button"
            onClick={logout}
            className="hidden sm:flex items-center gap-1.5 text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] text-xs font-semibold px-3 py-1.5 bg-[var(--color-surface)] hover:border-[#122020] dark:hover:border-[#9efc65] rounded-full transition-colors border border-[var(--color-border)] cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" /> Disconnect
          </button>
        </div>
      </header>

      <div className="flex-1 max-w-[1720px] mx-auto w-full px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
        {/* ── Tabs ─────────────────────────────────────────────────────────── */}
        <div className="flex gap-1 mb-6 p-1 rounded-full bg-[var(--color-surface-card)] border border-[var(--color-border)] overflow-x-auto hide-scrollbar w-full sm:w-fit">
          {(["overview", "verifications", "orgs", "users", "activity"] as const).map((t) => {
            const icons = {
              overview: BarChart3,
              verifications: ShieldCheck,
              orgs: Building2,
              users: Users,
              activity: Activity,
            };
            const labels = {
              overview: "Overview",
              verifications: "Verifications",
              orgs: "Organizations",
              users: "Users",
              activity: "Activity",
            };
            const Icon = icons[t];
            const pendingCount = t === "verifications" ? stats?.pendingOrgApplications || 0 : 0;
            return (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                className={`flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
                  tab === t
                    ? "bg-[#122020] text-[#9efc65] dark:bg-[#9efc65] dark:text-[#0b0b0c] shadow-xs"
                    : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface)]"
                }`}
              >
                <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                {labels[t]}
                {pendingCount > 0 && (
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                      tab === t
                        ? "bg-[#9efc65] text-[#0b0b0c] dark:bg-[#0b0b0c] dark:text-[#9efc65]"
                        : "bg-[#fde589]/55 text-[#122020] border border-[#f8c74a] dark:bg-[#fde589]/20 dark:text-[#fde589]"
                    }`}
                  >
                    {pendingCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* ══════════════════════════════════════════════════════════════════ */}
        {/* TAB: OVERVIEW                                                    */}
        {/* ══════════════════════════════════════════════════════════════════ */}
        {tab === "overview" && stats && (
          <div className="animate-fade-in space-y-6">
            {/* Hero stat cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                {
                  label: "Total Organizations",
                  value: stats.totalOrgs,
                  sub: `${stats.activeOrgs} active · ${stats.suspendedOrgs} suspended`,
                  icon: Building2,
                  accent: "text-[#9efc65]",
                  dark: true,
                },
                {
                  label: "Verification Queue",
                  value: stats.pendingOrgApplications || 0,
                  sub: "Org legitimacy reviews pending",
                  icon: ShieldCheck,
                  accent: "text-[#fde589]",
                  dark: false,
                },
                {
                  label: "Total Transactions",
                  value: stats.totalTransactions,
                  sub: `${stats.pendingTransactions} pending approval`,
                  icon: ArrowLeftRight,
                  accent: "text-[#ffbcfc]",
                  dark: false,
                },
                {
                  label: "Audit Events",
                  value: stats.totalAuditLogs,
                  sub: `${stats.totalUsers} registered users`,
                  icon: Activity,
                  accent: "text-[#9efc65]",
                  dark: false,
                },
              ].map((card) => (
                <div
                  key={card.label}
                  className={
                    card.dark
                      ? "ot-anchor-dark ot-dot-matrix rounded-3xl p-5 shadow-md"
                      : "ot-card rounded-3xl p-5"
                  }
                >
                  <div className="flex items-start justify-between mb-3">
                    <p
                      className={`text-[10px] font-bold uppercase tracking-wider ${
                        card.dark ? "text-[#9efc65]" : "text-[var(--color-text-muted)]"
                      }`}
                    >
                      {card.label}
                    </p>
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center ${
                        card.dark ? "bg-white/10" : "bg-[#122020]"
                      }`}
                    >
                      <card.icon className={`w-4 h-4 ${card.accent}`} aria-hidden="true" />
                    </div>
                  </div>
                  <h3
                    className={`text-2xl sm:text-3xl font-bold font-mono tracking-tight mb-1 ${
                      card.dark ? "text-white" : "text-[var(--color-text-primary)]"
                    }`}
                  >
                    {card.value.toLocaleString()}
                  </h3>
                  <p
                    className={`text-[11px] ${
                      card.dark ? "text-white/70" : "text-[var(--color-text-secondary)]"
                    }`}
                  >
                    {card.sub}
                  </p>
                </div>
              ))}
            </div>

            {/* Pending Organization Verification Alert */}
            {(stats.pendingOrgApplications || 0) > 0 && (
              <div className="ot-anchor-dark ot-dot-matrix flex flex-wrap items-center justify-between gap-3 px-5 py-4 rounded-2xl">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-white/10 flex items-center justify-center shrink-0">
                    <ShieldCheck className="w-5 h-5 text-[#9efc65]" aria-hidden="true" />
                  </div>
                  <div>
                    <p className="text-xs font-bold text-white">
                      {stats.pendingOrgApplications} organization application
                      {stats.pendingOrgApplications !== 1 ? "s" : ""} awaiting legitimacy review
                    </p>
                    <p className="text-[11px] text-white/70">
                      Inspect uploaded encrypted credentials and approve to provision verified organizations on-chain.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setTab("verifications")}
                  className="px-4 py-2 rounded-full bg-[#9efc65] hover:bg-[#b8fd8c] text-[#0b0b0c] text-xs font-bold transition-colors cursor-pointer"
                >
                  Open Review Queue →
                </button>
              </div>
            )}

            {/* Status banner + pending alert */}
            {stats.pendingTransactions > 0 && (
              <div className="flex items-center gap-3 px-5 py-3.5 rounded-2xl border border-[#f8c74a] bg-[#fde589]/35 dark:bg-[#fde589]/10 dark:border-[#fde589]/30">
                <AlertTriangle className="w-4 h-4 text-[#122020] dark:text-[#fde589] shrink-0" aria-hidden="true" />
                <div>
                  <p className="text-xs font-bold text-[#122020] dark:text-[#fde589]">
                    {stats.pendingTransactions} transaction{stats.pendingTransactions !== 1 ? "s" : ""} awaiting approval
                  </p>
                  <p className="text-[11px] text-[#122020]/80 dark:text-white/75">
                    High-value transactions are pending multi-sig approval across organizations.
                  </p>
                </div>
              </div>
            )}

            {stats.suspendedOrgs > 0 && (
              <div className="flex items-center gap-3 px-5 py-3.5 rounded-2xl border border-rose-500/30 bg-rose-500/10">
                <Ban className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" aria-hidden="true" />
                <div>
                  <p className="text-xs font-bold text-rose-700 dark:text-rose-300">
                    {stats.suspendedOrgs} organization{stats.suspendedOrgs !== 1 ? "s" : ""} currently suspended
                  </p>
                  <p className="text-[11px] text-rose-700/80 dark:text-rose-300/80">
                    Suspended organizations cannot be accessed by their members.
                  </p>
                </div>
              </div>
            )}

            {/* Recent activity preview */}
            <div className="ot-card rounded-3xl p-6">
              <div className="flex items-center justify-between mb-4 border-b border-[var(--color-border)] pb-3">
                <h3 className="font-bold text-xs uppercase tracking-wider text-[var(--color-text-primary)] flex items-center gap-2">
                  <Activity className="w-4 h-4 text-[var(--color-text-muted)]" aria-hidden="true" /> Recent Platform Activity
                </h3>
                <button
                  type="button"
                  onClick={() => setTab("activity")}
                  className="text-xs font-semibold text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors cursor-pointer"
                >
                  View all →
                </button>
              </div>
              <div className="space-y-2">
                {activity.slice(0, 6).map((log) => (
                  <div
                    key={log._id}
                    className="flex items-center gap-3 py-2.5 border-b border-[var(--color-border)] last:border-b-0"
                  >
                    <div className="w-8 h-8 rounded-xl bg-[var(--color-surface)] border border-[var(--color-border)] flex items-center justify-center shrink-0">
                      <Activity className="w-3.5 h-3.5 text-[var(--color-text-primary)]" aria-hidden="true" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-mono font-semibold text-[var(--color-text-primary)]">{log.action}</p>
                      <p className="text-[11px] text-[var(--color-text-secondary)] truncate">
                        {log.actor?.displayName || shortAddr(log.actor?.walletAddress || "0x")}
                        {log.organization ? ` · ${log.organization.name}` : ""}
                      </p>
                    </div>
                    <span className="text-[11px] text-[var(--color-text-muted)] font-mono whitespace-nowrap">
                      {new Date(log.createdAt).toLocaleString()}
                    </span>
                  </div>
                ))}
                {activity.length === 0 && (
                  <p className="text-xs text-[var(--color-text-muted)] text-center py-6">
                    No platform activity yet.
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════════ */}
        {/* TAB: VERIFICATIONS                                               */}
        {/* ══════════════════════════════════════════════════════════════════ */}
        {tab === "verifications" && (
          <div className="animate-fade-in">
            <AdminOrgVerificationsPanel
              onStatsChanged={() => {
                reloadOverviewData();
                refreshOrgs();
              }}
            />
          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════════ */}
        {/* TAB: ORGANIZATIONS                                               */}
        {/* ══════════════════════════════════════════════════════════════════ */}
        {tab === "orgs" && (
          <div className="animate-fade-in space-y-4">
            {/* Filters */}
            <div className="flex flex-wrap gap-2.5 items-center">
              <div className="relative flex-1 min-w-48">
                <Search className="w-4 h-4 text-[var(--color-text-muted)] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                <input
                  className="ot-input w-full pl-11 pr-4 py-2 text-xs rounded-full"
                  placeholder="Search organizations..."
                  aria-label="Search organizations"
                  value={orgSearch}
                  onChange={(e) => { setOrgSearch(e.target.value); setOrgPage(1); }}
                />
              </div>
              <div className="w-40">
                <CustomSelect
                  size="sm"
                  value={orgStatus}
                  onChange={(val) => {
                    setOrgStatus(val);
                    setOrgPage(1);
                  }}
                  options={[
                    { value: "all", label: "All Status" },
                    { value: "active", label: "Active" },
                    { value: "suspended", label: "Suspended" },
                  ]}
                />
              </div>
              <button
                type="button"
                onClick={refreshOrgs}
                className="ot-btn-secondary px-3.5 py-2 text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" /> Refresh
              </button>
              <span className="text-xs text-[var(--color-text-muted)] font-medium ml-auto">
                {orgTotal} organizations
              </span>
            </div>

            {/* Table */}
            <div className="ot-table-container">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[var(--color-surface)] border-b border-[var(--color-border)] text-[var(--color-text-muted)] text-[11px] font-bold uppercase tracking-wider">
                      <th className="p-3.5 pl-4">Organization</th>
                      <th className="p-3.5">Type</th>
                      <th className="p-3.5">Verification</th>
                      <th className="p-3.5">Members</th>
                      <th className="p-3.5">Transactions</th>
                      <th className="p-3.5">Threshold</th>
                      <th className="p-3.5">Created</th>
                      <th className="p-3.5">Visibility</th>
                      <th className="p-3.5">Status</th>
                      <th className="p-3.5 pr-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-border)]">
                    {orgs.map((org) => {
                      const vStatus = org.verification?.status || "legacy_unverified";
                      return (
                        <tr key={org._id} className="hover:bg-[var(--color-surface)]/70 transition-colors">
                          <td className="p-3.5 pl-4">
                            <div>
                              <p className="font-semibold text-[var(--color-text-primary)] text-xs">{org.name}</p>
                              <p className="text-[10px] font-mono text-[var(--color-text-muted)]">{org._id.slice(-8)}</p>
                            </div>
                          </td>
                          <td className="p-3.5">
                            <span className="px-2.5 py-0.5 rounded-full bg-[var(--color-surface)] text-[var(--color-text-secondary)] border border-[var(--color-border)] text-[10px] uppercase font-semibold">
                              {ORG_TYPE_LABELS[org.type] || org.type}
                            </span>
                          </td>
                          <td className="p-3.5">
                            {vStatus === "verified" ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#122020] text-[#9efc65] text-[10px] font-bold">
                                <ShieldCheck className="w-3 h-3" aria-hidden="true" /> Verified
                              </span>
                            ) : vStatus === "revoked" ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30 text-[10px] font-bold">
                                <ShieldAlert className="w-3 h-3" aria-hidden="true" /> Revoked
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[var(--color-surface)] text-[var(--color-text-muted)] border border-[var(--color-border)] text-[10px] font-medium">
                                Legacy
                              </span>
                            )}
                          </td>
                          <td className="p-3.5">
                            <span className="flex items-center gap-1 text-[var(--color-text-primary)] font-medium">
                              <Users className="w-3.5 h-3.5 text-[var(--color-text-muted)]" aria-hidden="true" />
                              {org.memberCount}
                            </span>
                          </td>
                          <td className="p-3.5">
                            <div>
                              <span className="text-[var(--color-text-primary)] font-semibold">{org.txCount}</span>
                              {org.pendingCount > 0 && (
                                <span className="ml-1.5 text-[10px] px-2 py-0.5 rounded-full bg-[#fde589]/50 text-[#122020] dark:bg-[#fde589]/15 dark:text-[#fde589] border border-[#f8c74a]/60 font-bold">
                                  {org.pendingCount} pending
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="p-3.5 text-[var(--color-text-primary)] font-mono">
                            ₱{org.highValueThreshold.toLocaleString()}
                          </td>
                          <td className="p-3.5 text-[var(--color-text-muted)] whitespace-nowrap font-mono text-[11px]">
                            {new Date(org.createdAt).toLocaleDateString()}
                          </td>
                          <td className="p-3.5">
                            <button
                              type="button"
                              onClick={() => toggleVisibility(org)}
                              disabled={togglingVisibility === org._id}
                              title="Click to toggle Public / Private Explorer visibility"
                              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[10px] font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                                org.isPrivate
                                  ? "bg-[var(--color-surface)] text-[var(--color-text-muted)] border-[var(--color-border)] hover:border-[var(--color-border-strong)]"
                                  : "bg-[#122020] text-[#9efc65] border-[#122020] hover:opacity-90"
                              }`}
                            >
                              {org.isPrivate ? (
                                <>
                                  <Lock className="w-3 h-3" aria-hidden="true" />
                                  {togglingVisibility === org._id ? "..." : "Private"}
                                </>
                              ) : (
                                <>
                                  <Globe className="w-3 h-3" aria-hidden="true" />
                                  {togglingVisibility === org._id ? "..." : "Public"}
                                </>
                              )}
                            </button>
                          </td>
                          <td className="p-3.5">
                            {org.isActive ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-[#9efc65] border border-emerald-500/30 text-[10px] font-bold">
                                <CheckCircle2 className="w-3 h-3" aria-hidden="true" /> Active
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30 text-[10px] font-bold">
                                <Ban className="w-3 h-3" aria-hidden="true" /> Suspended
                              </span>
                            )}
                          </td>
                          <td className="p-3.5 pr-4 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              {vStatus === "verified" && (
                                <button
                                  type="button"
                                  onClick={() => handleRevokeVerification(org)}
                                  className="text-[11px] font-semibold px-2.5 py-1 rounded-full border border-[var(--color-border)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface)] transition-colors cursor-pointer"
                                >
                                  Revoke
                                </button>
                              )}
                              <button
                                type="button"
                                id={`admin-suspend-${org._id}`}
                                onClick={() => toggleSuspend(org)}
                                disabled={suspending === org._id}
                                className={`text-[11px] font-bold px-3 py-1 rounded-full border transition-colors cursor-pointer ${
                                  org.isActive
                                    ? "border-rose-500/40 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10"
                                    : "border-emerald-600/40 text-emerald-700 dark:text-[#9efc65] hover:bg-emerald-500/10"
                                } disabled:opacity-50`}
                              >
                                {suspending === org._id
                                  ? "..."
                                  : org.isActive
                                  ? "Suspend"
                                  : "Re-activate"}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {orgs.length === 0 && (
                      <tr>
                        <td colSpan={10} className="text-center py-10 text-[var(--color-text-muted)] text-xs">
                          No organizations found.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Pagination */}
            {totalOrgPages > 1 && (
              <div className="flex items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  disabled={orgPage === 1}
                  onClick={() => setOrgPage((p) => p - 1)}
                  className="ot-btn-secondary px-3.5 py-1.5 text-xs disabled:opacity-40 flex items-center gap-1 cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" /> Prev
                </button>
                <span className="text-xs text-[var(--color-text-muted)] font-mono">
                  Page {orgPage} of {totalOrgPages}
                </span>
                <button
                  type="button"
                  disabled={orgPage === totalOrgPages}
                  onClick={() => setOrgPage((p) => p + 1)}
                  className="ot-btn-secondary px-3.5 py-1.5 text-xs disabled:opacity-40 flex items-center gap-1 cursor-pointer"
                >
                  Next <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════════ */}
        {/* TAB: USERS                                                       */}
        {/* ══════════════════════════════════════════════════════════════════ */}
        {tab === "users" && (
          <div className="animate-fade-in space-y-4">
            <div className="flex flex-wrap gap-2.5 items-center">
              <div className="relative flex-1 min-w-48">
                <Search className="w-4 h-4 text-[var(--color-text-muted)] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                <input
                  className="ot-input w-full pl-11 pr-4 py-2 text-xs rounded-full"
                  placeholder="Search by wallet or name..."
                  aria-label="Search users by wallet or name"
                  value={userSearch}
                  onChange={(e) => { setUserSearch(e.target.value); setUserPage(1); }}
                />
              </div>
              <button
                type="button"
                onClick={refreshUsers}
                className="ot-btn-secondary px-3.5 py-2 text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" /> Refresh
              </button>
              <span className="text-xs text-[var(--color-text-muted)] font-medium ml-auto">
                {userTotal} users
              </span>
            </div>

            <div className="ot-table-container">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[var(--color-surface)] border-b border-[var(--color-border)] text-[var(--color-text-muted)] text-[11px] font-bold uppercase tracking-wider">
                      <th className="p-3.5 pl-4">Wallet Address</th>
                      <th className="p-3.5">Display Name</th>
                      <th className="p-3.5">Platform Role</th>
                      <th className="p-3.5">Organizations</th>
                      <th className="p-3.5">Last Login</th>
                      <th className="p-3.5 pr-4">Joined</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-border)]">
                    {users.map((u) => (
                      <tr key={u._id} className="hover:bg-[var(--color-surface)]/70 transition-colors">
                        <td className="p-3.5 pl-4">
                          <span className="font-mono text-xs text-[var(--color-text-primary)]">
                            {shortAddr(u.walletAddress)}
                          </span>
                        </td>
                        <td className="p-3.5 text-xs font-semibold text-[var(--color-text-primary)]">
                          {u.displayName || "—"}
                        </td>
                        <td className="p-3.5">
                          {u.isSuperAdmin ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#122020] text-[#9efc65] text-[10px] font-bold">
                              <Crown className="w-3 h-3" aria-hidden="true" /> Super Admin
                            </span>
                          ) : (
                            <span className="px-2.5 py-0.5 rounded-full bg-[var(--color-surface)] text-[var(--color-text-secondary)] border border-[var(--color-border)] text-[10px] font-medium">
                              User
                            </span>
                          )}
                        </td>
                        <td className="p-3.5">
                          <div className="flex flex-wrap gap-1">
                            {(u.memberships || []).slice(0, 3).map((m, i) => (
                              <span
                                key={i}
                                className="text-[10px] px-2.5 py-0.5 rounded-full bg-[var(--color-surface)] border border-[var(--color-border)] text-[var(--color-text-secondary)]"
                              >
                                {m.organization?.name || "Unknown"} · {ROLE_LABELS[m.roleLevel] || `L${m.roleLevel}`}
                              </span>
                            ))}
                            {(u.memberships || []).length > 3 && (
                              <span className="text-[10px] text-[var(--color-text-muted)]">
                                +{(u.memberships || []).length - 3} more
                              </span>
                            )}
                            {(!u.memberships || u.memberships.length === 0) && (
                              <span className="text-[10px] text-[var(--color-text-muted)]">No memberships</span>
                            )}
                          </div>
                        </td>
                        <td className="p-3.5 text-[var(--color-text-muted)] font-mono text-[11px]">
                          {u.lastLogin ? new Date(u.lastLogin).toLocaleString() : "Never"}
                        </td>
                        <td className="p-3.5 pr-4 text-[var(--color-text-muted)] whitespace-nowrap font-mono text-[11px]">
                          {new Date(u.createdAt).toLocaleDateString()}
                        </td>
                      </tr>
                    ))}
                    {users.length === 0 && (
                      <tr>
                        <td colSpan={6} className="text-center py-10 text-[var(--color-text-muted)] text-xs">
                          No users found.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {totalUserPages > 1 && (
              <div className="flex items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  disabled={userPage === 1}
                  onClick={() => setUserPage((p) => p - 1)}
                  className="ot-btn-secondary px-3.5 py-1.5 text-xs disabled:opacity-40 flex items-center gap-1 cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" /> Prev
                </button>
                <span className="text-xs text-[var(--color-text-muted)] font-mono">
                  Page {userPage} of {totalUserPages}
                </span>
                <button
                  type="button"
                  disabled={userPage === totalUserPages}
                  onClick={() => setUserPage((p) => p + 1)}
                  className="ot-btn-secondary px-3.5 py-1.5 text-xs disabled:opacity-40 flex items-center gap-1 cursor-pointer"
                >
                  Next <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════════ */}
        {/* TAB: ACTIVITY                                                    */}
        {/* ══════════════════════════════════════════════════════════════════ */}
        {tab === "activity" && (
          <div className="animate-fade-in space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--color-text-primary)] flex items-center gap-2">
                <Globe className="w-4 h-4 text-[var(--color-text-muted)]" aria-hidden="true" /> Platform-Wide Activity Feed
              </h2>
              <button
                type="button"
                onClick={refreshActivity}
                className="ot-btn-secondary px-3.5 py-1.5 text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" /> Refresh
              </button>
            </div>

            <div className="ot-table-container">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[var(--color-surface)] border-b border-[var(--color-border)] text-[var(--color-text-muted)] text-[11px] font-bold uppercase tracking-wider">
                      <th className="p-3.5 pl-4">Timestamp</th>
                      <th className="p-3.5">Actor</th>
                      <th className="p-3.5">Action</th>
                      <th className="p-3.5">Organization</th>
                      <th className="p-3.5 pr-4">Blockchain Ref</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-border)]">
                    {activity.map((log) => (
                      <tr key={log._id} className="hover:bg-[var(--color-surface)]/70 transition-colors">
                        <td className="p-3.5 pl-4 whitespace-nowrap font-mono text-[var(--color-text-muted)] text-[11px]">
                          {new Date(log.createdAt).toLocaleString()}
                        </td>
                        <td className="p-3.5 text-xs font-semibold text-[var(--color-text-primary)]">
                          {log.actor?.displayName || shortAddr(log.actor?.walletAddress || "0x")}
                        </td>
                        <td className="p-3.5">
                          <span className="px-2.5 py-0.5 rounded-full bg-[var(--color-surface)] border border-[var(--color-border)] text-[10px] text-[var(--color-text-primary)] font-mono font-semibold">
                            {log.action}
                          </span>
                        </td>
                        <td className="p-3.5 text-xs text-[var(--color-text-secondary)]">
                          {log.organization?.name || "—"}
                        </td>
                        <td className="p-3.5 pr-4">
                          {log.blockchainTxHash ? (
                            <a
                              href={getExplorerTxUrl(log.blockchainTxHash)}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#122020] text-[#9efc65] hover:bg-[#1e2b2b] text-[10px] font-mono font-bold transition-colors"
                            >
                              <Link2 className="w-3 h-3" aria-hidden="true" />
                              {log.blockchainTxHash.slice(0, 10)}…
                            </a>
                          ) : (
                            <span className="text-[var(--color-text-muted)] text-xs">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                    {activity.length === 0 && (
                      <tr>
                        <td colSpan={5} className="text-center py-10 text-[var(--color-text-muted)] text-xs">
                          No platform activity recorded yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
