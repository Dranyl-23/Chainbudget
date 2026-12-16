"use client";

import { useAuth } from "@/context/AuthContext";
import { useRouter, usePathname } from "next/navigation";
import { useEffect, useState, useMemo } from "react";
import Link from "next/link";
import {
  LayoutDashboard,
  ArrowLeftRight,
  PiggyBank,
  ClipboardCheck,
  FileText,
  BookOpen,
  Settings,
  LogOut,
  Users,
  Menu,
  X,
  Vote,
  UserCircle,
  Box,
  MessageSquare,
  Search,
  Plus,
  Bell,
  Download,
  PanelLeft,
  ShieldAlert,
} from "lucide-react";

import toast from "react-hot-toast";
import OrgSelector from "@/components/OrgSelector";
import Onboarding from "@/components/Onboarding";
import Portal from "@/components/Portal";
import api from "@/lib/api";
import { resolveMediaUrl } from "@/lib/config";
import OnboardingTour from "@/components/OnboardingTour";
import SessionExpiredModal from "@/components/SessionExpiredModal";
import NotificationsCenter from "@/components/NotificationsCenter";
import { ThemeToggle, WaveText } from "@/components/ui/OvertakePrimitives";
import { GsapPageEntrance } from "@/components/ui/GsapMotion";

// ── Types ────────────────────────────────────────────────────────────────────
interface UserOrgRef {
  _id?: string;
  name?: string;
  logoUrl?: string;
}

interface UserMembership {
  organization?: string | UserOrgRef;
  roleLevel: number;
  roleLabel?: string;
  isActive?: boolean;
  hasSBT?: boolean;
  sbtTokenId?: string;
}

interface PendingCountResponse {
  count?: number;
}

interface NavItem {
  href: string;
  icon: React.ReactNode;
  label: string;
  minRole: number;
  badge?: number;
}

interface NavGroup {
  groupTitle: string;
  items: NavItem[];
}

function getOrgId(org?: string | UserOrgRef): string | undefined {
  if (!org) return undefined;
  return typeof org === "string" ? org : org._id;
}

function getShortNetworkName(chainId?: string): string {
  if (!chainId) return "Amoy";
  if (chainId === "0x7a69" || chainId === "0x7A69") return "Localhost";
  if (chainId === "0x13882") return "Amoy";
  if (chainId === "0x89") return "Polygon";
  if (chainId === "0x1") return "Ethereum";
  return "Amoy";
}

function UserAvatar({
  src,
  name,
  size = 32,
  className = "",
}: {
  src?: string;
  name?: string;
  size?: number;
  className?: string;
}) {
  const [hasError, setHasError] = useState(false);

  const formattedSrc = useMemo(() => resolveMediaUrl(src), [src]);

  if (!formattedSrc || hasError) {
    return (
      <div
        style={{ width: size, height: size }}
        className={`flex items-center justify-center bg-[#122020] text-[#9efc65] font-display font-bold text-xs rounded-full border border-[var(--color-border)] shrink-0 ${className}`}
      >
        {name ? (
          name.trim().charAt(0).toUpperCase()
        ) : (
          <UserCircle className="w-full h-full text-white/70" aria-hidden="true" />
        )}
      </div>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={formattedSrc}
      alt={name || "Avatar"}
      style={{ width: size, height: size }}
      className={`rounded-full object-cover border border-[var(--color-border)] shrink-0 ${className}`}
      onError={() => setHasError(true)}
    />
  );
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { isConnected, isLoading, user, logout, walletAddress, activeOrgId } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  const [pendingCount, setPendingCount] = useState(0);
  const [showDisconnectModal, setShowDisconnectModal] = useState(false);
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [topSearch, setTopSearch] = useState("");

  const memberships = (user?.memberships || []) as UserMembership[];
  const currentMembership = memberships.find(
    (m) => getOrgId(m.organization) === activeOrgId
  );
  const roleLevel = user?.isSuperAdmin ? 1 : currentMembership?.roleLevel || 4;

  const navGroups: NavGroup[] = useMemo(
    () => [
      {
        groupTitle: "Dashboards",
        items: [
          {
            href: "/dashboard",
            icon: <LayoutDashboard className="w-4 h-4 shrink-0" aria-hidden="true" />,
            label: "Overview",
            minRole: 4,
          },
          {
            href: "/chat",
            icon: <MessageSquare className="w-4 h-4 shrink-0" aria-hidden="true" />,
            label: "Organization Chat",
            minRole: 4,
          },
        ],
      },
      {
        groupTitle: "Financials",
        items: [
          {
            href: "/dashboard/transactions",
            icon: <ArrowLeftRight className="w-4 h-4 shrink-0" aria-hidden="true" />,
            label: "Transactions",
            minRole: 4,
          },
          {
            href: "/dashboard/budget",
            icon: <PiggyBank className="w-4 h-4 shrink-0" aria-hidden="true" />,
            label: "Budgets & Envelopes",
            minRole: 3,
          },
          {
            href: "/dashboard/treasury",
            icon: <Box className="w-4 h-4 shrink-0" aria-hidden="true" />,
            label: "Treasury Safe",
            minRole: 1,
          },
        ],
      },
      {
        groupTitle: "Governance",
        items: [
          {
            href: "/dashboard/approvals",
            icon: <ClipboardCheck className="w-4 h-4 shrink-0" aria-hidden="true" />,
            label: "Multi-Sig Approvals",
            minRole: 2,
            badge: pendingCount,
          },
          {
            href: "/dashboard/dao",
            icon: <Vote className="w-4 h-4 shrink-0" aria-hidden="true" />,
            label: "DAO Proposals",
            minRole: 4,
          },
        ],
      },
      {
        groupTitle: "Accountability",
        items: [
          {
            href: "/dashboard/reports",
            icon: <FileText className="w-4 h-4 shrink-0" aria-hidden="true" />,
            label: "Reports & Statements",
            minRole: 4,
          },
          {
            href: "/dashboard/audit",
            icon: <BookOpen className="w-4 h-4 shrink-0" aria-hidden="true" />,
            label: "Cryptographic Audit",
            minRole: 2,
          },
        ],
      },
      {
        groupTitle: "Workspace",
        items: [
          {
            href: "/dashboard/notifications",
            icon: <Bell className="w-4 h-4 shrink-0" aria-hidden="true" />,
            label: "Notifications",
            minRole: 4,
          },
          {
            href: "/dashboard/team",
            icon: <Users className="w-4 h-4 shrink-0" aria-hidden="true" />,
            label: "Team & Permissions",
            minRole: 4,
          },
          {
            href: "/dashboard/settings",
            icon: <Settings className="w-4 h-4 shrink-0" aria-hidden="true" />,
            label: "Settings",
            minRole: 4,
          },
        ],
      },
    ],
    [pendingCount]
  );

  const breadcrumb = useMemo(() => {
    if (pathname === "/dashboard") return { group: "Workspace", page: "Overview" };
    if (pathname.startsWith("/dashboard/transactions"))
      return { group: "Financials", page: "Transactions" };
    if (pathname.startsWith("/dashboard/budget"))
      return { group: "Financials", page: "Budgets & Envelopes" };
    if (pathname.startsWith("/dashboard/treasury"))
      return { group: "Financials", page: "Treasury Safe" };
    if (pathname.startsWith("/dashboard/approvals"))
      return { group: "Governance", page: "Multi-Sig Approvals" };
    if (pathname.startsWith("/dashboard/dao"))
      return { group: "Governance", page: "DAO Proposals" };
    if (pathname.startsWith("/dashboard/reports"))
      return { group: "Accountability", page: "Reports & Statements" };
    if (pathname.startsWith("/dashboard/audit"))
      return { group: "Accountability", page: "Cryptographic Audit" };
    if (pathname.startsWith("/dashboard/notifications"))
      return { group: "Workspace", page: "Notifications" };
    if (pathname.startsWith("/dashboard/team"))
      return { group: "Workspace", page: "Team & Permissions" };
    if (pathname.startsWith("/dashboard/settings"))
      return { group: "Workspace", page: "Settings" };
    return { group: "Dashboard", page: "Overview" };
  }, [pathname]);

  useEffect(() => {
    if (!isLoading && !isConnected) {
      router.push("/");
    }
  }, [isLoading, isConnected, router]);

  useEffect(() => {
    let isCancelled = false;

    if (!activeOrgId || roleLevel > 2) {
      return;
    }

    const fetchPendingCount = async () => {
      try {
        const res = await api.get<PendingCountResponse>("/transactions/pending-count", {
          params: { orgId: activeOrgId },
        });
        if (!isCancelled) {
          setPendingCount(res.data.count || 0);
        }
      } catch (err: unknown) {
        console.error("Failed to fetch pending count:", err);
      }
    };

    void fetchPendingCount();

    const handleApprovalsUpdated = () => {
      void fetchPendingCount();
    };
    window.addEventListener("cb_approvals_updated", handleApprovalsUpdated);

    return () => {
      isCancelled = true;
      window.removeEventListener("cb_approvals_updated", handleApprovalsUpdated);
    };
  }, [activeOrgId, roleLevel, pathname]);

  if (isLoading || !isConnected) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--color-bg)]">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 rounded-full border-2 border-[var(--color-primary)] border-t-transparent animate-spin" />
          <span className="text-[var(--color-text-muted)] text-xs font-medium">
            Loading ChainBudget workspace...
          </span>
        </div>
      </div>
    );
  }

  const hasMemberships = user?.memberships && user.memberships.length > 0;
  if (!hasMemberships) {
    return <Onboarding />;
  }

  const shortAddress = walletAddress
    ? `${walletAddress.slice(0, 6)}...${walletAddress.slice(-4)}`
    : "No Wallet Linked";

  const chainId = typeof window !== "undefined" ? window.ethereum?.chainId : undefined;
  const shortNetworkName = getShortNetworkName(chainId);

  const handleNavClick = () => {
    if (isMobileOpen) {
      setIsMobileOpen(false);
    }
  };

  const copyAddress = () => {
    if (walletAddress) {
      navigator.clipboard.writeText(walletAddress);
      toast.success("Wallet address copied to clipboard!");
    }
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = topSearch.trim().toLowerCase();
    if (!q) return;
    const routes: Array<{ match: string[]; href: string }> = [
      { match: ["tx", "trans", "expense", "income", "receipt"], href: "/dashboard/transactions" },
      { match: ["approv", "sign", "multi"], href: "/dashboard/approvals" },
      { match: ["budget", "envelop", "alloc"], href: "/dashboard/budget" },
      { match: ["treasur", "safe", "vault", "pol"], href: "/dashboard/treasury" },
      { match: ["dao", "vote", "propos"], href: "/dashboard/dao" },
      { match: ["report", "pdf", "csv", "stat"], href: "/dashboard/reports" },
      { match: ["audit", "log", "hash"], href: "/dashboard/audit" },
      { match: ["team", "member", "role", "sbt"], href: "/dashboard/team" },
      { match: ["notif", "alert"], href: "/dashboard/notifications" },
      { match: ["set", "prof", "wallet"], href: "/dashboard/settings" },
      { match: ["chat", "msg"], href: "/chat" },
      { match: ["explor", "public", "ledger"], href: "/explorer" },
      { match: ["tutor", "guide", "walkthrough"], href: "/tutorials" },
      { match: ["help", "faq", "support"], href: "/help" },
    ];
    const hit = routes.find((r) => r.match.some((k) => q.includes(k)));
    if (hit) {
      router.push(hit.href);
      setTopSearch("");
    } else {
      router.push("/dashboard/transactions");
    }
  };

  const roleBadgeLabel =
    roleLevel === 1
      ? "Executive"
      : roleLevel === 2
      ? "Approver"
      : roleLevel === 3
      ? "Member"
      : "Public";

  const roleBadgeClass =
    roleLevel === 1
      ? "bg-[#122020] text-[#9efc65] border border-[#9efc65]/25"
      : roleLevel === 2
      ? "bg-[#fde589] text-[#0b0b0c] border border-[#0b0b0c]/10"
      : roleLevel === 3
      ? "bg-[#ffbcfc] text-[#0b0b0c] border border-[#0b0b0c]/10"
      : "bg-[var(--color-surface)] text-[var(--color-text-muted)] border border-[var(--color-border)]";

  return (
    <div className="h-dvh flex flex-col md:flex-row overflow-hidden bg-[var(--color-surface-soft)] dark:bg-[var(--color-bg)] text-[var(--color-text)] font-sans">
      <OnboardingTour />
      <SessionExpiredModal />

      {/* ── Mobile Top Bar ── */}
      <header className="md:hidden flex items-center justify-between px-4 py-3 bg-[var(--color-surface-card)] border-b border-[var(--color-border)] z-30 shrink-0">
        <Link href="/dashboard" className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-full bg-[#122020] flex items-center justify-center p-1.5 shrink-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/3D-Chainbudget.png"
              alt="ChainBudget Logo"
              className="w-5 h-5 object-contain"
            />
          </div>
          <span className="font-display font-bold text-base tracking-[-0.03em] text-[var(--color-text)]">
            ChainBudget
          </span>
        </Link>

        <div className="flex items-center gap-2">
          <ThemeToggle className="w-9 h-9" />
          <NotificationsCenter />
          <button
            type="button"
            onClick={() => setIsMobileOpen(!isMobileOpen)}
            className="w-9 h-9 rounded-full inline-flex items-center justify-center bg-[var(--color-surface)] border border-[var(--color-border)] text-[var(--color-text)] cursor-pointer"
            aria-label={isMobileOpen ? "Close navigation" : "Open navigation"}
            aria-expanded={isMobileOpen}
          >
            {isMobileOpen ? (
              <X className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Menu className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </header>

      {/* ── Mobile Backdrop ── */}
      {isMobileOpen && (
        <div
          className="fixed inset-0 bg-black/55 backdrop-blur-xs z-40 md:hidden animate-fade-in"
          onClick={() => setIsMobileOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* ── Overtake Workspace Sidebar ── */}
      <aside
        className={`
          fixed md:static inset-y-0 left-0 z-50 flex flex-col border-r h-full max-h-dvh
          bg-[var(--color-surface-card)] border-[var(--color-border)] transition-all duration-150 ease-out shrink-0 select-none
          ${isCollapsed ? "w-[74px]" : "w-64"}
          ${isMobileOpen ? "translate-x-0 shadow-2xl" : "-translate-x-full"} md:translate-x-0
        `}
      >
        {/* Sidebar Brand Header */}
        <div
          className={`h-16 shrink-0 flex items-center border-b border-[var(--color-border)] ${
            isCollapsed ? "justify-center px-2" : "justify-between px-4"
          }`}
        >
          <div className="flex items-center gap-2.5 overflow-hidden">
            <button
              type="button"
              onClick={() => isCollapsed && setIsCollapsed(false)}
              aria-label={isCollapsed ? "Expand sidebar" : "ChainBudget workspace"}
              className="w-9 h-9 rounded-full bg-[#122020] flex items-center justify-center p-1.5 shrink-0 cursor-pointer border border-white/10"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/3D-Chainbudget.png"
                alt="ChainBudget"
                className="w-5 h-5 object-contain"
              />
            </button>
            {!isCollapsed && (
              <span className="font-display font-bold text-base tracking-[-0.03em] text-[var(--color-text)] truncate">
                ChainBudget
              </span>
            )}
          </div>

          {!isCollapsed && (
            <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-[#9efc65] text-[#0b0b0c] shrink-0">
              {shortNetworkName}
            </span>
          )}
        </div>

        {/* Quick Create Action Button */}
        <div className={`pt-3 pb-2 shrink-0 ${isCollapsed ? "px-2" : "px-3.5"}`}>
          {!isCollapsed ? (
            <div className="flex items-center gap-2">
              <Link
                href="/dashboard/transactions"
                onClick={handleNavClick}
                className="ot-btn-primary group flex-1 py-2.5 text-xs shadow-xs"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <WaveText>Quick create</WaveText>
              </Link>
              <Link
                href="/chat"
                title="Organization Chat"
                aria-label="Open Organization Chat"
                className="w-9 h-9 rounded-full bg-[var(--color-surface)] border border-[var(--color-border)] hover:border-[var(--color-border-strong)] text-[var(--color-text-muted)] hover:text-[var(--color-text)] inline-flex items-center justify-center transition-colors shrink-0"
              >
                <MessageSquare className="w-4 h-4" aria-hidden="true" />
              </Link>
            </div>
          ) : (
            <Link
              href="/dashboard/transactions"
              title="Quick create"
              aria-label="Quick create transaction"
              className="w-10 h-10 mx-auto flex items-center justify-center rounded-full bg-[var(--color-primary)] text-[var(--color-primary-fg)] hover:opacity-90 transition-opacity"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
            </Link>
          )}
        </div>

        {/* Active Organization Selector */}
        {!isCollapsed && (
          <div className="px-3.5 pb-2.5 shrink-0">
            <OrgSelector />
          </div>
        )}

        {/* Navigation Groups List */}
        <nav
          aria-label="Dashboard navigation"
          className="flex-1 overflow-y-auto overflow-x-hidden px-3 py-1 space-y-4 no-scrollbar"
        >
          {navGroups.map((group) => {
            const filteredItems = group.items.filter((item) => {
              if (user?.isSuperAdmin) return true;
              return roleLevel <= item.minRole;
            });

            if (filteredItems.length === 0) return null;

            return (
              <div key={group.groupTitle} className="space-y-1">
                {!isCollapsed ? (
                  <p className="px-3 py-0.5 text-[11px] font-semibold text-[var(--color-text-subtle)] tracking-wide">
                    {group.groupTitle}
                  </p>
                ) : (
                  <div className="h-px bg-[var(--color-border)] my-1.5 mx-2" />
                )}

                {filteredItems.map((item) => {
                  const isActive =
                    item.href === "/dashboard"
                      ? pathname === "/dashboard"
                      : pathname.startsWith(item.href);

                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      id={
                        item.href === "/dashboard/transactions"
                          ? "nav-transactions"
                          : item.href === "/dashboard/budget"
                          ? "nav-budget"
                          : item.href === "/dashboard/approvals"
                          ? "nav-approvals"
                          : item.href === "/dashboard/dao"
                          ? "nav-dao-governance"
                          : undefined
                      }
                      onClick={handleNavClick}
                      title={isCollapsed ? item.label : undefined}
                      aria-current={isActive ? "page" : undefined}
                      className={`ot-nav-item group ${isActive ? "active" : ""} ${
                        isCollapsed ? "justify-center px-0 py-2.5" : ""
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`transition-colors ${
                            isActive
                              ? "text-[var(--color-primary-fg)]"
                              : "text-[var(--color-text-muted)] group-hover:text-[var(--color-text)]"
                          }`}
                        >
                          {item.icon}
                        </span>
                        {!isCollapsed && (
                          <span className="truncate text-[13px]">{item.label}</span>
                        )}
                      </div>

                      {/* Approval Counter Badge */}
                      {item.badge !== undefined && item.badge > 0 && (
                        <>
                          {!isCollapsed ? (
                            <span
                              className={`ml-auto text-[10px] font-bold px-2 py-0.5 rounded-full font-mono ${
                                isActive
                                  ? "bg-[#9efc65] text-[#0b0b0c] dark:bg-[#0b0b0c] dark:text-[#9efc65]"
                                  : "bg-[#fde589] text-[#0b0b0c]"
                              }`}
                            >
                              {item.badge}
                            </span>
                          ) : (
                            <span className="absolute top-2 right-2.5 w-2 h-2 rounded-full bg-[#fde589] ring-2 ring-[var(--color-surface-card)]" />
                          )}
                        </>
                      )}
                    </Link>
                  );
                })}
              </div>
            );
          })}

          {/* Super Admin Section */}
          {user?.isSuperAdmin && (
            <div className="pt-2.5 border-t border-[var(--color-border)] space-y-1">
              {!isCollapsed && (
                <p className="px-3 py-0.5 text-[11px] font-semibold text-rose-600 dark:text-rose-400 tracking-wide">
                  SuperAdmin
                </p>
              )}
              <Link
                href="/admin"
                onClick={handleNavClick}
                title={isCollapsed ? "Platform Admin" : undefined}
                className={`ot-nav-item ${pathname.startsWith("/admin") ? "active" : ""} ${
                  isCollapsed ? "justify-center px-0 py-2.5" : ""
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <ShieldAlert
                    className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0"
                    aria-hidden="true"
                  />
                  {!isCollapsed && (
                    <span className="truncate text-[13px] font-semibold text-rose-600 dark:text-rose-300">
                      Platform Admin
                    </span>
                  )}
                </div>
              </Link>
            </div>
          )}
        </nav>

        {/* Sidebar Footer User Card */}
        <div className="shrink-0 p-3 border-t border-[var(--color-border)]">
          {!isCollapsed ? (
            <div className="flex items-center justify-between p-2 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)]">
              <button
                type="button"
                className="flex items-center gap-2.5 min-w-0 cursor-pointer text-left"
                onClick={copyAddress}
                title="Click to copy wallet address"
              >
                <UserAvatar src={user?.avatarUrl} name={user?.displayName} size={32} />
                <div className="flex flex-col min-w-0">
                  <span className="text-xs font-display font-semibold text-[var(--color-text)] truncate max-w-32">
                    {user?.displayName || "User"}
                  </span>
                  <span className="text-[10px] text-[var(--color-text-muted)] font-mono truncate max-w-32">
                    {shortAddress}
                  </span>
                </div>
              </button>

              <button
                id="logout-btn"
                type="button"
                onClick={() => setShowDisconnectModal(true)}
                title="Sign Out"
                aria-label="Sign out"
                className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[var(--color-text-muted)] hover:text-rose-600 dark:hover:text-rose-400 hover:bg-[var(--color-surface-card)] transition-colors shrink-0 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2 py-1">
              <button
                type="button"
                onClick={copyAddress}
                title={`Copy ${shortAddress}`}
                aria-label="Copy wallet address"
                className="rounded-full cursor-pointer"
              >
                <UserAvatar src={user?.avatarUrl} name={user?.displayName} size={30} />
              </button>
              <button
                id="logout-btn"
                type="button"
                onClick={() => setShowDisconnectModal(true)}
                title="Sign Out"
                aria-label="Sign out"
                className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[var(--color-text-muted)] hover:text-rose-600 dark:hover:text-rose-400 transition-colors cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* ── Main Content Area with Overtake Top Bar ── */}
      <div className="flex-1 flex flex-col h-full min-w-0 overflow-hidden">
        {/* Desktop Sticky Header Bar */}
        <header className="hidden md:flex items-center justify-between h-16 px-6 bg-[var(--color-surface-card)] border-b border-[var(--color-border)] z-30 shrink-0 gap-4">
          {/* Left: Sidebar Toggle, Search, Breadcrumbs */}
          <div className="flex items-center gap-3.5 min-w-0">
            <button
              type="button"
              onClick={() => setIsCollapsed(!isCollapsed)}
              className="w-9 h-9 rounded-full inline-flex items-center justify-center border border-[var(--color-border)] bg-[var(--color-surface)] hover:bg-[var(--color-surface-hover)] text-[var(--color-text)] transition-colors cursor-pointer shrink-0"
              title={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            >
              <PanelLeft className="w-4 h-4" aria-hidden="true" />
            </button>

            <form onSubmit={handleSearchSubmit} className="relative w-52 lg:w-64">
              <Search
                className="w-3.5 h-3.5 absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--color-text-muted)] pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                aria-label="Jump to workspace section"
                placeholder="Jump to page..."
                value={topSearch}
                onChange={(e) => setTopSearch(e.target.value)}
                className="w-full bg-[var(--color-surface)] border border-[var(--color-border)] focus:border-[var(--color-border-strong)] text-[var(--color-text)] rounded-full pl-10 pr-4 py-1.5 text-xs placeholder:text-[var(--color-text-subtle)] focus:outline-none transition-colors"
              />
            </form>

            {/* Dynamic Breadcrumbs */}
            <div className="hidden lg:flex items-center gap-2 border-l border-[var(--color-border)] pl-4 text-xs min-w-0">
              <span className="text-[var(--color-text-muted)] font-medium">
                {breadcrumb.group}
              </span>
              <span className="text-[var(--color-text-subtle)]">/</span>
              <span className="font-display font-semibold text-[var(--color-text)] truncate">
                {breadcrumb.page}
              </span>
            </div>
          </div>

          {/* Right: Network, Role, Export, ThemeToggle, Notifications, User */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden xl:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[var(--color-surface)] border border-[var(--color-border)] text-xs font-mono font-medium text-[var(--color-text)]">
              <span
                className="w-2 h-2 rounded-full bg-[#15803d] dark:bg-[#9efc65]"
                aria-hidden="true"
              />
              <span>{shortNetworkName}</span>
            </div>

            <span
              className={`hidden sm:inline-flex items-center px-3 py-1 rounded-full text-[11px] font-display font-semibold ${roleBadgeClass}`}
            >
              {roleBadgeLabel}
            </span>

            <Link
              href="/dashboard/reports"
              className="hidden lg:inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-[var(--color-border)] bg-[var(--color-surface)] hover:bg-[var(--color-surface-hover)] text-[var(--color-text)] text-xs font-medium transition-colors"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Export</span>
            </Link>

            <ThemeToggle className="w-9 h-9" />

            <NotificationsCenter />

            <button
              type="button"
              onClick={copyAddress}
              className="cursor-pointer ml-0.5 rounded-full"
              title="Click to copy wallet address"
              aria-label="Copy connected wallet address"
            >
              <UserAvatar src={user?.avatarUrl} name={user?.displayName} size={32} />
            </button>
          </div>
        </header>

        {/* Page Content Container */}
        <main className="flex-1 overflow-y-auto overflow-x-hidden p-4 md:p-6 lg:px-8 relative custom-scrollbar">
          <GsapPageEntrance routeKey={pathname || "/dashboard"} className="max-w-[1680px] mx-auto space-y-5">
            {children}
          </GsapPageEntrance>
        </main>
      </div>

      {/* Disconnect Confirmation Modal */}
      {showDisconnectModal && (
        <Portal>
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 ot-modal-backdrop animate-fade-in"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowDisconnectModal(false);
            }}
          >
            <div className="ot-modal-card p-6 w-full max-w-sm">
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-display text-base font-semibold text-[var(--color-text)]">
                  Sign out of session
                </h2>
                <button
                  type="button"
                  onClick={() => setShowDisconnectModal(false)}
                  aria-label="Close dialog"
                  className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface)] transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
              <p className="text-[var(--color-text-muted)] mb-6 text-sm leading-relaxed">
                Are you sure you want to sign out? You will need to re-authenticate with your wallet to access your organization dashboard.
              </p>
              <div className="flex gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowDisconnectModal(false)}
                  className="ot-btn-secondary flex-1"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowDisconnectModal(false);
                    logout();
                  }}
                  className="ot-btn-danger flex-1"
                >
                  Sign out
                </button>
              </div>
            </div>
          </div>
        </Portal>
      )}
    </div>
  );
}
