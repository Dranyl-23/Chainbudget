"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowUpRight,
  Compass,
  Globe,
  HelpCircle,
  Home,
  LayoutDashboard,
  Search,
  ShieldCheck,
  Terminal,
  Unlink2,
} from "lucide-react";
import PublicNavbar from "@/components/PublicNavbar";
import PublicFooter from "@/components/PublicFooter";
import { useAuth } from "@/context/AuthContext";
import {
  EyebrowPill,
  OvertakeButton,
  OvertakeLink,
} from "@/components/ui/OvertakePrimitives";
import { GsapReveal, GsapStaggerGroup } from "@/components/ui/GsapMotion";

interface QuickRoute {
  label: string;
  href: string;
  tag: string;
  keywords: string;
}

const QUICK_ROUTES: QuickRoute[] = [
  {
    label: "Home",
    href: "/",
    tag: "Landing",
    keywords: "home landing start overview chainbudget",
  },
  {
    label: "Dashboard Overview",
    href: "/dashboard",
    tag: "Workspace",
    keywords: "dashboard workspace overview treasury balance",
  },
  {
    label: "Public Explorer",
    href: "/explorer",
    tag: "Ledger",
    keywords: "explorer public ledger organizations transparency",
  },
  {
    label: "Verify Transaction",
    href: "/verify",
    tag: "Audit",
    keywords: "verify receipt hash polygon transaction proof",
  },
  {
    label: "Multi-Sig Approvals",
    href: "/dashboard/approvals",
    tag: "Governance",
    keywords: "approvals multisig sign pending requests",
  },
  {
    label: "DAO Proposals",
    href: "/dashboard/dao",
    tag: "Governance",
    keywords: "dao proposals voting governance",
  },
  {
    label: "Profile & Settings",
    href: "/dashboard/settings",
    tag: "Account",
    keywords: "settings profile wallet link metamask security",
  },
  {
    label: "Step-by-Step Tutorials",
    href: "/tutorials",
    tag: "Docs",
    keywords: "tutorials guide onboarding setup video",
  },
  {
    label: "Help & FAQs",
    href: "/help",
    tag: "Support",
    keywords: "help faq support questions troubleshooting",
  },
  {
    label: "Data Privacy Notice",
    href: "/privacy",
    tag: "Legal",
    keywords: "privacy policy security ra 10173 dpa",
  },
];

export default function NotFoundPage() {
  const router = useRouter();
  const pathname = usePathname() || "/unknown";
  const { isConnected } = useAuth();
  const [routeQuery, setRouteQuery] = useState("");

  const filteredRoutes = useMemo(() => {
    const q = routeQuery.trim().toLowerCase();
    if (!q) return QUICK_ROUTES.slice(0, 4);
    return QUICK_ROUTES.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.href.toLowerCase().includes(q) ||
        item.tag.toLowerCase().includes(q) ||
        item.keywords.includes(q)
    ).slice(0, 4);
  }, [routeQuery]);

  const handleQuickJumpSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (filteredRoutes.length > 0) {
      router.push(filteredRoutes[0].href);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--color-bg)] text-[var(--color-text)] flex flex-col">
      <PublicNavbar />

      <main className="flex-1 w-full">
        {/* ── Main 404 Bento Hero Shell ── */}
        <section className="px-3 sm:px-5 lg:px-6 pt-3 sm:pt-4 pb-6 max-w-[1920px] mx-auto">
          <GsapReveal immediate y={22}>
            <div className="ot-section-shell ot-grid-lines p-5 sm:p-8 lg:p-12">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-stretch">
              {/* Left Column: Sculptural 404 & Primary Actions */}
              <div className="lg:col-span-7 flex flex-col justify-between gap-6">
                <div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <EyebrowPill variant="yellow">Error 404 · Page not found</EyebrowPill>
                    <span className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-mono font-medium bg-[var(--color-surface-card)] border border-[var(--color-border)] text-[var(--color-text-muted)]">
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-[#15803d] dark:bg-[#9efc65]"
                        aria-hidden="true"
                      />
                      Ledger operational
                    </span>
                  </div>

                  {/* Sculptural Overtake 404 Numeral */}
                  <div
                    className="mt-6 flex items-center gap-2 sm:gap-3 select-none"
                    aria-label="Error 404"
                  >
                    <span className="font-display text-[72px] sm:text-[104px] lg:text-[124px] font-bold leading-[0.88] tracking-[-0.06em] text-[var(--color-text)]">
                      4
                    </span>
                    <span className="inline-flex items-center justify-center w-[64px] h-[64px] sm:w-[92px] sm:h-[92px] lg:w-[108px] lg:h-[108px] rounded-[22px] sm:rounded-[30px] bg-[#122020] border border-white/10 shadow-lg relative overflow-hidden">
                      <span
                        className="absolute inset-0 ot-dot-matrix opacity-70"
                        aria-hidden="true"
                      />
                      <Unlink2
                        className="w-8 h-8 sm:w-11 sm:h-11 lg:w-12 lg:h-12 text-[#9efc65] relative z-10"
                        strokeWidth={2.2}
                        aria-hidden="true"
                      />
                    </span>
                    <span className="font-display text-[72px] sm:text-[104px] lg:text-[124px] font-bold leading-[0.88] tracking-[-0.06em] text-[var(--color-text)]">
                      4
                    </span>
                  </div>

                  <h1 className="font-display text-2xl sm:text-4xl lg:text-[42px] font-semibold tracking-[-0.03em] leading-[1.08] text-[var(--color-text)] mt-6 max-w-xl">
                    This route isn&apos;t indexed on the ledger.
                  </h1>

                  <p className="text-sm sm:text-base text-[var(--color-text-muted)] max-w-xl mt-3.5 leading-relaxed">
                    The page you&apos;re looking for may have moved, expired, or never existed.
                    Your wallet session and organization data remain completely safe—pick a
                    verified destination below to continue.
                  </p>

                  {/* Requested Path Monospace Pill */}
                  <div className="mt-5 inline-flex max-w-full items-center gap-2.5 px-3.5 py-2 rounded-full bg-[var(--color-surface-card)] border border-[var(--color-border)] text-xs font-mono text-[var(--color-text-muted)]">
                    <span className="px-2 py-0.5 rounded-full bg-[#122020] text-[#9efc65] text-[10px] font-semibold shrink-0">
                      GET
                    </span>
                    <span className="truncate text-[var(--color-text)]" title={pathname}>
                      {pathname}
                    </span>
                    <span className="text-[10px] font-semibold text-[#b45309] dark:text-[#fde589] shrink-0">
                      404
                    </span>
                  </div>
                </div>

                {/* Primary & Secondary Action Pills */}
                <div className="flex flex-wrap items-center gap-3 pt-2">
                  {isConnected ? (
                    <OvertakeLink
                      href="/dashboard"
                      variant="primary"
                      size="md"
                      icon={<LayoutDashboard className="w-4 h-4" />}
                    >
                      Return to dashboard
                    </OvertakeLink>
                  ) : (
                    <OvertakeLink
                      href="/"
                      variant="primary"
                      size="md"
                      icon={<Home className="w-4 h-4" />}
                    >
                      Back to home
                    </OvertakeLink>
                  )}

                  <OvertakeButton
                    variant="outline"
                    size="md"
                    showArrow={false}
                    icon={<ArrowLeft className="w-4 h-4" />}
                    onClick={() => router.back()}
                  >
                    Go back
                  </OvertakeButton>

                  <Link
                    href={isConnected ? "/" : "/explorer"}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full text-sm font-medium text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-card)] transition-colors"
                  >
                    <span>{isConnected ? "Visit landing page" : "Explore public ledger"}</span>
                    <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
                  </Link>
                </div>
              </div>

              {/* Right Column: Overtake Deep Forest-Slate Anchor Card */}
              <div className="lg:col-span-5">
                <div className="ot-anchor-dark ot-dot-matrix h-full p-6 sm:p-7 flex flex-col justify-between gap-6">
                  {/* Diagnostics Header */}
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-2xl bg-[#9efc65] text-[#0b0b0c] flex items-center justify-center shrink-0">
                        <Terminal className="w-4 h-4" aria-hidden="true" />
                      </div>
                      <div>
                        <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#9efc65]">
                          Route diagnostics
                        </p>
                        <p className="text-xs text-white/65">ChainBudget Web Router</p>
                      </div>
                    </div>
                    <span className="px-2.5 py-1 rounded-full bg-white/10 border border-white/10 font-mono text-[10px] font-semibold text-white/85">
                      HTTP 404
                    </span>
                  </div>

                  {/* Block Lookup Trace */}
                  <div className="rounded-2xl bg-[#0b0b0c]/70 border border-white/10 p-4 space-y-2.5 font-mono text-xs">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-white/50">Status</span>
                      <span className="px-2 py-0.5 rounded-full bg-[#fde589] text-[#0b0b0c] text-[10px] font-bold">
                        ROUTE_NOT_FOUND
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-white/50 shrink-0">Requested</span>
                      <span className="text-white/90 truncate" title={pathname}>
                        {pathname}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-white/50">Network</span>
                      <span className="text-[#9efc65]">Polygon Amoy · Online</span>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-white/50">Session</span>
                      <span className="text-[#ffbcfc]">
                        {isConnected ? "Authenticated" : "Public Guest"}
                      </span>
                    </div>
                  </div>

                  {/* Interactive Quick Route Finder */}
                  <div className="space-y-3">
                    <label
                      htmlFor="not-found-route-search"
                      className="block font-mono text-[11px] uppercase tracking-wider text-white/60"
                    >
                      Quick jump to a verified page
                    </label>
                    <form onSubmit={handleQuickJumpSubmit} className="relative">
                      <Search
                        className="w-4 h-4 text-white/45 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
                        aria-hidden="true"
                      />
                      <input
                        id="not-found-route-search"
                        type="text"
                        value={routeQuery}
                        onChange={(e) => setRouteQuery(e.target.value)}
                        placeholder="Search dashboard, explorer, verify..."
                        className="w-full rounded-full bg-white/[0.08] border border-white/15 focus:border-[#9efc65] text-white placeholder:text-white/45 text-xs sm:text-sm py-2.5 pl-11 pr-4 outline-none transition-colors"
                      />
                    </form>

                    <div className="space-y-1.5">
                      {filteredRoutes.length > 0 ? (
                        filteredRoutes.map((route) => (
                          <Link
                            key={route.href}
                            href={route.href}
                            className="group flex items-center justify-between gap-3 px-3.5 py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.10] border border-white/[0.06] hover:border-[#9efc65]/40 transition-all"
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-medium text-white truncate">
                                {route.label}
                              </p>
                              <p className="font-mono text-[10px] text-white/50 truncate">
                                {route.href}
                              </p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-white/10 text-white/75">
                                {route.tag}
                              </span>
                              <ArrowUpRight
                                className="w-3.5 h-3.5 text-[#9efc65] transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                                aria-hidden="true"
                              />
                            </div>
                          </Link>
                        ))
                      ) : (
                        <div className="px-3.5 py-3 rounded-xl bg-white/[0.04] border border-white/[0.06] text-xs text-white/60 text-center">
                          No matching page found for &ldquo;{routeQuery}&rdquo;
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
            </div>
          </GsapReveal>
        </section>

        {/* ── 4-Card Verified Destination Bento Row ── */}
        <section className="px-3 sm:px-5 lg:px-6 pb-12 max-w-[1920px] mx-auto">
          <GsapStaggerGroup
            immediate
            stagger={0.07}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
          >
            <Link
              href="/explorer"
              data-gsap-item
              className="ot-card p-5 group flex flex-col justify-between gap-4 hover:-translate-y-0.5"
            >
              <div className="flex items-center justify-between">
                <span className="w-10 h-10 rounded-2xl bg-[#9efc65] text-[#0b0b0c] inline-flex items-center justify-center">
                  <Globe className="w-5 h-5" aria-hidden="true" />
                </span>
                <ArrowUpRight
                  className="w-4 h-4 text-[var(--color-text-muted)] group-hover:text-[var(--color-text)] transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                  aria-hidden="true"
                />
              </div>
              <div>
                <h2 className="font-display text-base font-semibold text-[var(--color-text)]">
                  Public explorer
                </h2>
                <p className="text-xs text-[var(--color-text-muted)] mt-1 leading-relaxed">
                  Inspect verified organizations and transparent on-chain budgets.
                </p>
              </div>
            </Link>

            <Link
              href="/verify"
              data-gsap-item
              className="ot-card p-5 group flex flex-col justify-between gap-4 hover:-translate-y-0.5"
            >
              <div className="flex items-center justify-between">
                <span className="w-10 h-10 rounded-2xl bg-[#ffbcfc] text-[#0b0b0c] inline-flex items-center justify-center">
                  <ShieldCheck className="w-5 h-5" aria-hidden="true" />
                </span>
                <ArrowUpRight
                  className="w-4 h-4 text-[var(--color-text-muted)] group-hover:text-[var(--color-text)] transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                  aria-hidden="true"
                />
              </div>
              <div>
                <h2 className="font-display text-base font-semibold text-[var(--color-text)]">
                  Verify receipt
                </h2>
                <p className="text-xs text-[var(--color-text-muted)] mt-1 leading-relaxed">
                  Audit any Polygon Amoy transaction hash or disbursement proof.
                </p>
              </div>
            </Link>

            <Link
              href="/help"
              data-gsap-item
              className="ot-card p-5 group flex flex-col justify-between gap-4 hover:-translate-y-0.5"
            >
              <div className="flex items-center justify-between">
                <span className="w-10 h-10 rounded-2xl bg-[#fde589] text-[#0b0b0c] inline-flex items-center justify-center">
                  <HelpCircle className="w-5 h-5" aria-hidden="true" />
                </span>
                <ArrowUpRight
                  className="w-4 h-4 text-[var(--color-text-muted)] group-hover:text-[var(--color-text)] transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                  aria-hidden="true"
                />
              </div>
              <div>
                <h2 className="font-display text-base font-semibold text-[var(--color-text)]">
                  Help &amp; FAQs
                </h2>
                <p className="text-xs text-[var(--color-text-muted)] mt-1 leading-relaxed">
                  Guides on non-custodial wallets, multi-sig approvals, and DAOs.
                </p>
              </div>
            </Link>

            <Link
              href="/tutorials"
              data-gsap-item
              className="ot-card p-5 group flex flex-col justify-between gap-4 hover:-translate-y-0.5"
            >
              <div className="flex items-center justify-between">
                <span className="w-10 h-10 rounded-2xl bg-[#122020] text-[#9efc65] border border-white/10 inline-flex items-center justify-center">
                  <Compass className="w-5 h-5" aria-hidden="true" />
                </span>
                <ArrowUpRight
                  className="w-4 h-4 text-[var(--color-text-muted)] group-hover:text-[var(--color-text)] transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                  aria-hidden="true"
                />
              </div>
              <div>
                <h2 className="font-display text-base font-semibold text-[var(--color-text)]">
                  Tutorials
                </h2>
                <p className="text-xs text-[var(--color-text-muted)] mt-1 leading-relaxed">
                  Step-by-step walkthroughs for web treasury and mobile setup.
                </p>
              </div>
            </Link>
          </GsapStaggerGroup>
        </section>
      </main>

      <PublicFooter />
    </div>
  );
}
