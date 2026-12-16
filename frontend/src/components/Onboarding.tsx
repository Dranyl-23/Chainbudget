"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Building,
  Users,
  ArrowUpRight,
  Clock,
  AlertTriangle,
  Globe,
  Copy,
  LogOut,
  Check,
} from "lucide-react";
import toast from "react-hot-toast";
import { useAuth } from "@/context/AuthContext";
import api from "@/lib/api";
import {
  MyOrgApplicationSummary,
  formatStatusLabel,
  isEditableStatus,
} from "@/lib/orgApplications";
import { EyebrowPill, ThemeToggle } from "@/components/ui/OvertakePrimitives";

export default function Onboarding() {
  const { user, logout } = useAuth();
  const router = useRouter();
  const [myApps, setMyApps] = useState<MyOrgApplicationSummary[]>([]);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api
      .get<MyOrgApplicationSummary[]>("/org-applications/mine")
      .then((res) => {
        if (!cancelled) setMyApps(res.data || []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const copyWallet = () => {
    if (user?.walletAddress) {
      navigator.clipboard.writeText(user.walletAddress);
      setCopied(true);
      toast.success("Wallet address copied to clipboard!");
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[var(--color-bg)] text-[var(--color-text)] select-none">
      {/* Compact Header */}
      <header className="max-w-[1920px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-5 flex items-center justify-between">
        <Link href="/" className="inline-flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-full bg-[#122020] flex items-center justify-center p-1.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/3D-Chainbudget.png"
              alt="ChainBudget logo"
              className="w-5 h-5 object-contain"
            />
          </div>
          <span className="font-display text-lg font-bold tracking-[-0.03em] text-[var(--color-text)]">
            ChainBudget
          </span>
        </Link>

        <div className="flex items-center gap-2">
          <ThemeToggle />
          <button
            type="button"
            onClick={logout}
            className="ot-btn-secondary text-xs py-2 px-3.5"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Sign out</span>
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 sm:px-6 pb-12">
        <div className="w-full max-w-3xl">
          <div className="ot-section-shell ot-grid-lines p-6 sm:p-10">
            {/* Welcome Heading */}
            <div className="text-center mb-8">
              <EyebrowPill variant="surface">Workspace onboarding</EyebrowPill>
              <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-[-0.03em] text-[var(--color-text)] mt-4">
                Welcome, {user?.displayName || "New User"}
              </h1>
              <p className="text-[var(--color-text-muted)] text-sm max-w-md mx-auto mt-2 leading-relaxed">
                You don&apos;t have an active organization yet. Register a new verified treasury or share your wallet with an existing admin.
              </p>
            </div>

            {/* Active Applications Banner */}
            {myApps.length > 0 && (
              <div className="rounded-[22px] bg-[#122020] text-white border border-white/10 p-5 mb-6">
                <div className="flex items-center justify-between mb-3.5 border-b border-white/10 pb-3">
                  <h2 className="font-display text-sm font-semibold text-white flex items-center gap-2">
                    <Clock className="w-4 h-4 text-[#9efc65]" aria-hidden="true" />
                    <span>Your verification applications ({myApps.length})</span>
                  </h2>
                  <Link
                    href="/organizations/new"
                    className="text-xs font-semibold text-[#9efc65] hover:underline inline-flex items-center gap-1"
                  >
                    <span>Manage all</span>
                    <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </Link>
                </div>
                <div className="space-y-2.5">
                  {myApps.map((app) => {
                    const editable = isEditableStatus(app.status);
                    const href = editable
                      ? `/organizations/new/${app.id}/${app.currentStep || "details"}`
                      : `/organizations/new/${app.id}/status`;
                    return (
                      <Link
                        key={app.id}
                        href={href}
                        className="flex items-center justify-between p-3.5 rounded-2xl bg-white/6 border border-white/10 hover:bg-white/10 transition-colors group gap-3"
                      >
                        <div className="min-w-0">
                          <div className="font-display text-sm font-semibold text-white truncate">
                            {app.displayName || "Untitled Organization Draft"}
                          </div>
                          <div className="text-xs text-white/65 mt-0.5 flex items-center gap-2 flex-wrap">
                            <span className="font-medium text-[#fde589]">
                              {formatStatusLabel(app.status)}
                            </span>
                            <span>·</span>
                            <span>Step {app.completedSteps.length}/5 completed</span>
                          </div>
                          {app.applicantMessage && (
                            <div className="text-xs text-[#fde589] mt-1 flex items-center gap-1">
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <span className="truncate">{app.applicantMessage}</span>
                            </div>
                          )}
                        </div>
                        <span className="px-3.5 py-1.5 rounded-full bg-[#9efc65] text-[#0b0b0c] text-xs font-display font-bold shrink-0 inline-flex items-center gap-1">
                          <span>{editable ? "Resume" : "Status"}</span>
                          <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </span>
                      </Link>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Two Bento Options */}
            <div className="grid md:grid-cols-2 gap-4 mb-5">
              {/* Option 1: Register & Verify Org (Dark Forest Anchor Card) */}
              <button
                type="button"
                onClick={() => router.push("/organizations/new")}
                disabled={!user?.walletAddress}
                className={`p-6 rounded-[24px] text-left transition-all group bg-[#122020] text-white border border-white/10 flex flex-col justify-between ${
                  !user?.walletAddress
                    ? "opacity-60 cursor-not-allowed"
                    : "hover:-translate-y-0.5 hover:shadow-xl cursor-pointer"
                }`}
              >
                <div>
                  <div className="flex items-center justify-between mb-4">
                    <div className="w-11 h-11 rounded-2xl bg-[#9efc65] text-[#0b0b0c] flex items-center justify-center">
                      <Building className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <span className="w-8 h-8 rounded-full bg-white/10 text-white inline-flex items-center justify-center group-hover:bg-[#9efc65] group-hover:text-[#0b0b0c] transition-colors">
                      <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
                    </span>
                  </div>
                  <h3 className="font-display text-lg font-semibold text-white mb-1.5">
                    Register organization
                  </h3>
                  <p className="text-xs text-white/70 leading-relaxed mb-4">
                    Submit Philippine 3-Pillar verification (Existence, Signatory Authority, KYC) to establish your on-chain treasury as{" "}
                    <strong className="text-white">Level 1 Founder</strong>.
                  </p>
                </div>

                {!user?.walletAddress ? (
                  <p className="text-xs font-semibold text-rose-300 bg-rose-500/20 p-2.5 rounded-xl border border-rose-400/30 inline-flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Link your MetaMask wallet first</span>
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-white/10 text-white/85">
                      10 categories
                    </span>
                    <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#9efc65] text-[#0b0b0c]">
                      Soulbound SBT
                    </span>
                  </div>
                )}
              </button>

              {/* Option 2: I Was Invited */}
              <div className="ot-card p-6 text-left flex flex-col justify-between">
                <div>
                  <div className="w-11 h-11 rounded-2xl bg-[#fde589] text-[#0b0b0c] flex items-center justify-center mb-4">
                    <Users className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <h3 className="font-display text-lg font-semibold text-[var(--color-text)] mb-1.5">
                    I was invited
                  </h3>
                  <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">
                    Your organization admin can add your connected wallet address directly to their team roster.
                  </p>

                  <div className="mt-4 p-3 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)]">
                    <div className="flex items-center justify-between text-[11px] text-[var(--color-text-muted)] mb-1.5">
                      <span>Your wallet address</span>
                      <button
                        type="button"
                        onClick={copyWallet}
                        className="text-[var(--color-text)] font-semibold inline-flex items-center gap-1 cursor-pointer hover:opacity-75"
                      >
                        {copied ? (
                          <Check className="w-3 h-3 text-[#15803d] dark:text-[#9efc65]" aria-hidden="true" />
                        ) : (
                          <Copy className="w-3 h-3" aria-hidden="true" />
                        )}
                        <span>{copied ? "Copied!" : "Copy"}</span>
                      </button>
                    </div>
                    <p className="text-xs font-mono text-[var(--color-text)] break-all select-all">
                      {user?.walletAddress || "No wallet linked"}
                    </p>
                  </div>
                </div>

                <p className="text-[11px] text-[var(--color-text-muted)] mt-3 leading-relaxed">
                  Once added by your admin, refresh this page to enter your dashboard.
                </p>
              </div>
            </div>

            {/* Public Explorer Banner */}
            <div className="ot-card p-4 sm:p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-[#ffbcfc] text-[#0b0b0c] flex items-center justify-center shrink-0">
                  <Globe className="w-4 h-4" aria-hidden="true" />
                </div>
                <div>
                  <p className="font-display text-sm font-semibold text-[var(--color-text)]">
                    Want to explore transparent organizations first?
                  </p>
                  <p className="text-xs text-[var(--color-text-muted)]">
                    Browse public budgets, verified transactions, and open ledgers.
                  </p>
                </div>
              </div>
              <Link
                href="/explorer"
                className="ot-btn-secondary w-full sm:w-auto text-xs shrink-0"
              >
                <span>Public Explorer</span>
                <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
