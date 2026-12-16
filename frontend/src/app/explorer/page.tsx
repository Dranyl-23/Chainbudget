"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import Link from "next/link";
import {
  Search,
  Globe,
  ShieldCheck,
  ArrowUpRight,
  Lock,
  CheckCircle2,
  Sparkles,
} from "lucide-react";
import api from "@/lib/api";
import { BACKEND_URL, getExplorerTxUrl } from "@/lib/config";
import PublicNavbar from "@/components/PublicNavbar";
import PublicFooter from "@/components/PublicFooter";
import { EyebrowPill, OvertakeButton } from "@/components/ui/OvertakePrimitives";
import { GsapScrollProgress, GsapReveal, GsapStaggerGroup } from "@/components/ui/GsapMotion";

interface Organization {
  _id: string;
  name: string;
  legalName?: string;
  type: string;
  description: string;
  logoUrl?: string;
  transparencyScore: number;
  isPrivate?: boolean;
  verification?: {
    status: "legacy_unverified" | "pending" | "verified" | "revoked";
    tier?: string;
    verifiedAt?: string;
    dossierHash?: string;
    attestationTxHash?: string;
  };
}

function ExplorerOrgLogo({ logoUrl, name }: { logoUrl?: string; name: string }) {
  const [error, setError] = useState(false);

  let src = "/2D-Chainbudget.png";
  if (logoUrl && !error) {
    if (logoUrl.startsWith("http") || logoUrl.startsWith("data:")) {
      src = logoUrl;
    } else if (logoUrl.startsWith("/")) {
      src = `${BACKEND_URL}${logoUrl}`;
    } else {
      src = `${BACKEND_URL}/${logoUrl}`;
    }
  }

  const initial = (name || "O").trim().charAt(0).toUpperCase();

  if (error || !logoUrl) {
    return (
      <div className="w-12 h-12 rounded-2xl bg-[#122020] text-[#9efc65] flex items-center justify-center font-display font-bold text-lg shrink-0">
        <span>{initial}</span>
      </div>
    );
  }

  return (
    <div className="w-12 h-12 rounded-2xl overflow-hidden bg-[var(--color-surface)] border border-[var(--color-border)] flex items-center justify-center shrink-0 p-1.5">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt={name}
        onError={() => setError(true)}
        className="w-full h-full object-contain rounded-xl"
      />
    </div>
  );
}

const ORG_TYPE_LABELS: Record<string, string> = {
  cooperative: "Cooperative",
  barangay: "Barangay LGU",
  student_org: "Student Org",
  homeowners_association: "Homeowners (HOA)",
  ngo: "Non-Profit / NGO",
  church: "Church / Religious",
  sports_club: "Sports & Club",
  startup: "Startup / Company",
  family: "Family / Estate",
  fundraising: "Fundraising",
};

const CATEGORIES = [
  { id: "all", label: "All categories" },
  { id: "cooperative", label: "Cooperatives" },
  { id: "barangay", label: "Barangay LGUs" },
  { id: "student_org", label: "Student orgs" },
  { id: "homeowners_association", label: "HOA / Communities" },
  { id: "ngo", label: "Non-Profit / NGO" },
  { id: "church", label: "Church / Religious" },
  { id: "sports_club", label: "Sports & Clubs" },
  { id: "startup", label: "Startups" },
  { id: "family", label: "Family & Estates" },
  { id: "fundraising", label: "Fundraising" },
];

interface FeedTx {
  _id: string;
  amount: number;
  type: string;
  description: string;
  createdAt: string;
  blockchainTxHash: string;
  organization: { name: string };
}

export default function ExplorerPage() {
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [feed, setFeed] = useState<FeedTx[]>([]);
  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("all");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const [orgsResult, feedResult] = await Promise.allSettled([
      api.get<Organization[]>("/public/organizations"),
      api.get<FeedTx[]>("/public/feed"),
    ]);

    if (orgsResult.status === "fulfilled") {
      setOrgs(Array.isArray(orgsResult.value.data) ? orgsResult.value.data : []);
    } else {
      console.error("Failed to load public organizations", orgsResult.reason);
      setLoadError("Unable to reach the public directory right now. Please try again.");
    }

    if (feedResult.status === "fulfilled") {
      setFeed(Array.isArray(feedResult.value.data) ? feedResult.value.data : []);
    } else {
      console.warn("Failed to load public transaction feed", feedResult.reason);
    }

    setLoading(false);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void fetchData();
    }, 0);
    return () => clearTimeout(timer);
  }, [fetchData]);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { all: orgs.length };
    orgs.forEach((o) => {
      const typeKey = o.type?.toLowerCase() || "other";
      counts[typeKey] = (counts[typeKey] || 0) + 1;
    });
    return counts;
  }, [orgs]);

  const filteredOrgs = orgs.filter((o) => {
    const q = search.toLowerCase().trim();
    const matchesSearch =
      !q ||
      o.name.toLowerCase().includes(q) ||
      (o.description && o.description.toLowerCase().includes(q)) ||
      (o.type && o.type.toLowerCase().includes(q));
    const matchesCategory =
      selectedCategory === "all" || o.type?.toLowerCase() === selectedCategory.toLowerCase();
    return matchesSearch && matchesCategory;
  });

  const getScoreBadge = (score: number) => {
    if (score >= 80) return "bg-[#9efc65] text-[#0b0b0c]";
    if (score >= 50) return "bg-[#fde589] text-[#0b0b0c]";
    return "bg-[#ffbcfc] text-[#0b0b0c]";
  };

  return (
    <div className="min-h-screen flex flex-col bg-[var(--color-bg)] text-[var(--color-text)] overflow-x-clip">
      <GsapScrollProgress />
      <PublicNavbar />

      {/* Live On-Chain Ticker (Overtake Pink Ticker Bar) */}
      {feed.length > 0 && (
        <div className="px-3 sm:px-5 lg:px-6 pt-3 max-w-[1920px] mx-auto w-full">
          <div className="w-full rounded-full bg-[#ffbcfc] text-[#0b0b0c] py-2.5 overflow-hidden relative border border-[#0b0b0c]/10">
            <div className="flex w-max items-center animate-ot-marquee px-4 gap-8">
              {feed.concat(feed).map((tx, idx) => (
                <div
                  key={`${tx._id}-${idx}`}
                  className="flex items-center gap-2 text-xs font-mono whitespace-nowrap"
                >
                  <span className="w-2 h-2 rounded-full bg-[#0b0b0c] shrink-0" aria-hidden="true" />
                  <span className="font-semibold">{tx.organization?.name}</span>
                  <span className="px-2 py-0.5 rounded-full bg-white text-[#0b0b0c] font-bold">
                    {tx.type === "income" ? "+" : "-"}₱{tx.amount.toLocaleString()}
                  </span>
                  <span className="text-[#0b0b0c]/75 truncate max-w-44">{tx.description}</span>
                  <a
                    href={getExplorerTxUrl(tx.blockchainTxHash)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold underline underline-offset-2 inline-flex items-center gap-0.5 hover:opacity-75"
                  >
                    PolygonScan <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                  </a>
                  <Sparkles className="w-3.5 h-3.5 opacity-45 ml-2" aria-hidden="true" />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <main className="flex-1">
        {/* Hero & Search Shell */}
        <section className="px-3 sm:px-5 lg:px-6 pt-3 sm:pt-4 max-w-[1920px] mx-auto">
          <GsapReveal immediate y={20}>
            <div className="ot-section-shell ot-grid-lines px-5 sm:px-10 py-10 sm:py-14 text-center">
            <EyebrowPill variant="surface">Institutional open ledger</EyebrowPill>
            <h1 className="mt-5 font-display text-3xl sm:text-5xl lg:text-[56px] font-semibold tracking-[-0.03em] leading-[1.08] text-[var(--color-text)]">
              Public transparency explorer.
            </h1>
            <p className="mt-3.5 text-sm sm:text-base text-[var(--color-text-muted)] max-w-2xl mx-auto leading-relaxed">
              Inspect verified organizational treasuries, budget caps, and cryptographic disbursements anchored on Polygon Amoy.
            </p>

            {/* Overtake Pure-White Pill Search Bar */}
            <div className="mt-7 max-w-xl mx-auto relative">
              <Search
                className="w-4 h-4 text-[var(--color-text-muted)] absolute left-5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Search public organizations"
                placeholder="Search organizations by name, category, or mission..."
                className="ot-pill-input pl-12 pr-5 shadow-xs"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            {/* Category Filter Pills */}
            <div className="mt-5 flex items-center justify-center gap-2 flex-wrap max-w-4xl mx-auto">
              {CATEGORIES.map((cat) => {
                const count = categoryCounts[cat.id] || 0;
                const isSelected = selectedCategory === cat.id;

                if (cat.id !== "all" && count === 0) return null;

                return (
                  <button
                    key={cat.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setSelectedCategory(cat.id)}
                    className={`px-3.5 py-2 rounded-full text-xs font-medium transition-all inline-flex items-center gap-2 cursor-pointer border ${
                      isSelected
                        ? "bg-[#0b0b0c] text-white border-[#0b0b0c] dark:bg-[#9efc65] dark:text-[#0b0b0c] dark:border-[#9efc65] font-semibold"
                        : "bg-[var(--color-surface-card)] text-[var(--color-text-muted)] border-[var(--color-border)] hover:text-[var(--color-text)] hover:border-[var(--color-border-strong)]"
                    }`}
                  >
                    <span>{cat.label}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${
                        isSelected
                          ? "bg-white/20 text-white dark:bg-[#0b0b0c]/15 dark:text-[#0b0b0c]"
                          : "bg-[var(--color-surface)] text-[var(--color-text-muted)]"
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
            </div>
          </GsapReveal>
        </section>

        {/* Organizations Grid */}
        <section className="px-3 sm:px-5 lg:px-6 py-10 sm:py-14 max-w-[1920px] mx-auto">
          <div className="flex items-center justify-between gap-4 pb-4 mb-6 border-b border-[var(--color-border)]">
            <p className="text-sm text-[var(--color-text-muted)]">
              Showing{" "}
              <span className="font-mono font-semibold text-[var(--color-text)]">
                {filteredOrgs.length}
              </span>{" "}
              organization{filteredOrgs.length === 1 ? "" : "s"}
              {selectedCategory !== "all" && (
                <>
                  {" "}
                  in{" "}
                  <span className="font-semibold text-[var(--color-text)] capitalize">
                    {selectedCategory.replace("_", " ")}
                  </span>
                </>
              )}
            </p>
            {selectedCategory !== "all" && (
              <button
                type="button"
                onClick={() => setSelectedCategory("all")}
                className="text-xs font-semibold text-[var(--color-text)] underline underline-offset-4 cursor-pointer"
              >
                Reset filter
              </button>
            )}
          </div>

          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-5">
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <div
                  key={i}
                  className="rounded-[22px] bg-[var(--color-surface)] border border-[var(--color-border)] p-6 space-y-4 animate-pulse"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-2xl bg-[var(--color-surface-hover)] shrink-0" />
                    <div className="space-y-2 flex-1">
                      <div className="h-4 w-32 rounded-full bg-[var(--color-surface-hover)]" />
                      <div className="h-3 w-20 rounded-full bg-[var(--color-surface-hover)]" />
                    </div>
                  </div>
                  <div className="h-10 rounded-xl bg-[var(--color-surface-hover)]" />
                  <div className="h-4 w-24 rounded-full bg-[var(--color-surface-hover)]" />
                </div>
              ))}
            </div>
          ) : loadError ? (
            <div className="rounded-[26px] bg-[var(--color-surface)] border border-[var(--color-border)] py-16 px-6 text-center">
              <div className="w-12 h-12 rounded-full bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto mb-4">
                <Globe className="w-5 h-5" aria-hidden="true" />
              </div>
              <h2 className="font-display text-xl font-semibold text-[var(--color-text)]">
                Could not load public organizations
              </h2>
              <p className="text-sm text-[var(--color-text-muted)] max-w-md mx-auto mt-1.5 mb-6">
                {loadError}
              </p>
              <OvertakeButton
                variant="primary"
                size="sm"
                showArrow={false}
                onClick={() => void fetchData()}
              >
                Retry
              </OvertakeButton>
            </div>
          ) : filteredOrgs.length === 0 ? (
            <div className="rounded-[26px] bg-[var(--color-surface)] border border-[var(--color-border)] py-16 px-6 text-center">
              <div className="w-12 h-12 rounded-full bg-[#122020] text-[#9efc65] flex items-center justify-center mx-auto mb-4">
                <Globe className="w-5 h-5" aria-hidden="true" />
              </div>
              <h2 className="font-display text-xl font-semibold text-[var(--color-text)]">
                No organizations found
              </h2>
              <p className="text-sm text-[var(--color-text-muted)] max-w-md mx-auto mt-1.5 mb-6">
                No registered public organizations match your current category or search query.
              </p>
              <OvertakeButton
                variant="primary"
                size="sm"
                showArrow={false}
                onClick={() => {
                  setSelectedCategory("all");
                  setSearch("");
                }}
              >
                Clear filters
              </OvertakeButton>
            </div>
          ) : (
            <GsapStaggerGroup
              immediate
              stagger={0.05}
              triggerKey={selectedCategory}
              className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-5"
            >
              {filteredOrgs.map((org) => {
                const label =
                  ORG_TYPE_LABELS[org.type?.toLowerCase()] ||
                  (org.type ? org.type.replace("_", " ") : "Organization");

                return (
                  <Link href={`/explorer/${org._id}`} key={org._id} data-gsap-item className="block group">
                    <article className="ot-card p-6 h-full flex flex-col justify-between hover:-translate-y-0.5 hover:shadow-md">
                      <div>
                        <div className="flex items-start justify-between gap-3 mb-4">
                          <ExplorerOrgLogo logoUrl={org.logoUrl} name={org.name} />
                          <div className="flex items-center gap-1.5 flex-wrap justify-end">
                            {org.verification?.status === "verified" && (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#122020] text-[#9efc65]">
                                <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                                Verified
                              </span>
                            )}
                            {org.isPrivate && (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-[var(--color-surface)] text-[var(--color-text-muted)] border border-[var(--color-border)]">
                                <Lock className="w-3 h-3" aria-hidden="true" /> Private
                              </span>
                            )}
                            <span
                              className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-mono font-bold ${getScoreBadge(
                                org.transparencyScore
                              )}`}
                            >
                              {org.transparencyScore}%
                            </span>
                          </div>
                        </div>

                        <h2 className="font-display text-lg font-semibold tracking-[-0.02em] text-[var(--color-text)] line-clamp-1 mb-1.5">
                          {org.name}
                        </h2>
                        <p className="text-sm text-[var(--color-text-muted)] line-clamp-2 leading-relaxed mb-5">
                          {org.description || `A registered ${label} institution on ChainBudget.`}
                        </p>
                      </div>

                      <div className="pt-4 border-t border-[var(--color-border)] flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--color-surface)] text-xs font-medium text-[var(--color-text-muted)]">
                          <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                          {label}
                        </span>
                        <span className="inline-flex items-center gap-1 text-xs font-display font-semibold text-[var(--color-text)] group-hover:translate-x-0.5 transition-transform">
                          {org.isPrivate ? "View info" : "Open ledger"}
                          <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </span>
                      </div>
                    </article>
                  </Link>
                );
              })}
            </GsapStaggerGroup>
          )}
        </section>
      </main>

      <PublicFooter showHeroCta={false} />
    </div>
  );
}
