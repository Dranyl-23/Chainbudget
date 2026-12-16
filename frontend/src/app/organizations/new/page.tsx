"use client";

import React, { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import toast from "react-hot-toast";
import {
  Building2,
  ShieldCheck,
  FileCheck2,
  ArrowRight,
  ArrowLeft,
  Trash2,
  Clock,
  AlertTriangle,
  CheckCircle2,
  Lock,
  Sparkles,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import api from "@/lib/api";
import {
  OrgTypeSummary,
  OrgRequirements,
  MyOrgApplicationSummary,
  OrgApplicationView,
  formatStatusLabel,
  isEditableStatus,
  PHILIPPINE_ORG_CATEGORIES,
} from "@/lib/orgApplications";
import { ThemeToggle } from "@/components/ui/OvertakePrimitives";

interface RequirementsOverviewResponse {
  version: string;
  types: OrgTypeSummary[];
}

export default function NewOrganizationStartPage() {
  const { user, isConnected, isLoading: authLoading } = useAuth();
  const router = useRouter();

  const [types, setTypes] = useState<OrgTypeSummary[]>([]);
  const [myApps, setMyApps] = useState<MyOrgApplicationSummary[]>([]);
  const [selectedType, setSelectedType] = useState<string>("student_org");
  const [activeCategory, setActiveCategory] = useState<string>("all");
  const [previewReq, setPreviewReq] = useState<OrgRequirements | null>(null);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [discardingId, setDiscardingId] = useState<string | null>(null);

  useEffect(() => {
    if (!authLoading && !isConnected) {
      router.push("/");
    }
  }, [authLoading, isConnected, router]);

  useEffect(() => {
    if (!isConnected) return;
    let cancelled = false;

    Promise.all([
      api.get<RequirementsOverviewResponse>("/org-applications/requirements"),
      api.get<MyOrgApplicationSummary[]>("/org-applications/mine"),
    ])
      .then(([reqRes, mineRes]) => {
        if (cancelled) return;
        const loadedTypes = reqRes.data.types || [];
        setTypes(loadedTypes);
        setMyApps(mineRes.data || []);
        if (loadedTypes.length > 0) {
          setSelectedType((prev) => prev || loadedTypes[0].type);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        console.error("Failed to load organization requirements:", err);
        toast.error("Failed to load registration requirements.");
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isConnected]);

  useEffect(() => {
    if (!selectedType || !isConnected) return;
    let cancelled = false;
    api
      .get<OrgRequirements>(
        `/org-applications/requirements?type=${encodeURIComponent(selectedType)}`
      )
      .then((res) => {
        if (!cancelled) setPreviewReq(res.data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [selectedType, isConnected]);

  const handleStartApplication = async () => {
    if (!user?.walletAddress) {
      toast.error("Please link your wallet before registering an organization.");
      return;
    }
    setStarting(true);
    try {
      const res = await api.post<OrgApplicationView>("/org-applications", {
        type: selectedType,
      });
      toast.success("Draft application created.");
      router.push(`/organizations/new/${res.data.id}/details`);
    } catch (err: unknown) {
      const apiErr = err as {
        response?: {
          status?: number;
          data?: { error?: string; applicationId?: string };
        };
      };
      if (apiErr.response?.status === 409 && apiErr.response.data?.applicationId) {
        toast("Resuming your existing application for this type.");
        router.push(`/organizations/new/${apiErr.response.data.applicationId}`);
        return;
      }
      toast.error(
        apiErr.response?.data?.error || "Could not start application."
      );
      setStarting(false);
    }
  };

  const handleDiscardDraft = async (id: string) => {
    setDiscardingId(id);
    try {
      await api.delete(`/org-applications/${id}`);
      setMyApps((prev) => prev.filter((a) => a.id !== id));
      toast.success("Draft discarded.");
    } catch (err: unknown) {
      const apiErr = err as { response?: { data?: { error?: string } } };
      toast.error(apiErr.response?.data?.error || "Failed to discard draft.");
    } finally {
      setDiscardingId(null);
    }
  };

  if (authLoading || loading) {
    return (
      <div className="min-h-screen bg-[var(--color-bg)] text-[var(--color-text-primary)] flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 rounded-full border-2 border-[#122020] dark:border-[#9efc65] border-t-transparent animate-spin" />
          <p className="text-xs text-[var(--color-text-secondary)]">Loading verification portal...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--color-bg)] text-[var(--color-text-primary)]">
      {/* Top Bar */}
      <header className="border-b border-[var(--color-border)] bg-[var(--color-surface-card)]/90 backdrop-blur-md sticky top-0 z-20">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors px-3 py-1.5 rounded-full bg-[var(--color-surface)] border border-[var(--color-border)] hover:border-[#122020] dark:hover:border-[#9efc65] shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Back to Dashboard</span>
              <span className="sm:hidden">Back</span>
            </Link>
            <div className="h-4 w-px bg-[var(--color-border)] shrink-0" />
            <div className="flex items-center gap-2 min-w-0">
              <Image
                src="/2D-Chainbudget.png"
                alt="ChainBudget"
                width={24}
                height={24}
                unoptimized
                className="w-6 h-6 rounded-md shrink-0"
              />
              <span className="text-sm font-bold text-[var(--color-text-primary)] tracking-tight truncate">
                Organization Verification & Registration
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <div className="hidden md:flex items-center gap-1.5 text-xs font-semibold text-[#9efc65] bg-[#122020] border border-[#1e2b2b] px-3 py-1.5 rounded-full">
              <Lock className="w-3.5 h-3.5" aria-hidden="true" />
              <span>AES-256-GCM Private Document Vault</span>
            </div>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-10">
        {/* Existing Applications Section */}
        {myApps.length > 0 && (
          <section className="ot-card rounded-3xl p-5 sm:p-6">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-base font-bold text-[var(--color-text-primary)] flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[var(--color-text-primary)]" aria-hidden="true" />
                  Your Organization Applications
                </h2>
                <p className="text-xs text-[var(--color-text-secondary)] mt-0.5">
                  Resume an in-progress draft or check the verification status of submitted applications.
                </p>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              {myApps.map((app) => {
                const editable = isEditableStatus(app.status);
                const typeLabel =
                  types.find((t) => t.type === app.type)?.label || app.type;
                const targetHref = editable
                  ? `/organizations/new/${app.id}/${app.currentStep || "details"}`
                  : `/organizations/new/${app.id}/status`;

                return (
                  <div
                    key={app.id}
                    className="p-4 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)] flex flex-col justify-between gap-3"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <span className="text-xs font-medium text-[var(--color-text-secondary)]">
                          {typeLabel}
                        </span>
                        <span
                          className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${
                            app.status === "approved"
                              ? "bg-[#122020] text-[#9efc65] border-[#122020] dark:bg-[#9efc65]/15 dark:border-[#9efc65]/35"
                              : app.status === "needs_info"
                              ? "bg-[#fde589]/45 text-[#122020] border-[#f8c74a] dark:bg-[#fde589]/15 dark:text-[#fde589] dark:border-[#fde589]/30"
                              : app.status === "rejected" || app.status === "revoked"
                              ? "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30"
                              : "bg-[var(--color-surface-card)] text-[var(--color-text-primary)] border-[var(--color-border)]"
                          }`}
                        >
                          {formatStatusLabel(app.status)}
                        </span>
                      </div>

                      <h3 className="text-sm font-bold text-[var(--color-text-primary)] truncate">
                        {app.displayName || "Untitled Organization Draft"}
                      </h3>

                      <p className="text-[11px] text-[var(--color-text-muted)] mt-1">
                        Steps completed: {app.completedSteps.length} / 5 · Revision v{app.revision}
                      </p>

                      {app.applicantMessage && (
                        <div className="mt-2.5 p-2.5 rounded-xl bg-[#fde589]/30 dark:bg-[#fde589]/10 border border-[#f8c74a]/60 dark:border-[#fde589]/25 text-xs text-[#122020] dark:text-[#fde589] flex items-start gap-2">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                          <span className="line-clamp-2">{app.applicantMessage}</span>
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-[var(--color-border)]">
                      <Link
                        href={targetHref}
                        className="ot-btn-primary inline-flex items-center gap-1.5 text-xs py-1.5 px-3.5"
                      >
                        {editable ? "Resume Application" : "View Status"}
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                      </Link>

                      {app.status === "draft" && (
                        <button
                          type="button"
                          disabled={discardingId === app.id}
                          onClick={() => handleDiscardDraft(app.id)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[var(--color-text-muted)] hover:text-rose-600 dark:hover:text-rose-400 px-2.5 py-1.5 rounded-full hover:bg-rose-500/10 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          {discardingId === app.id ? "Discarding..." : "Discard"}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Hero & Category Picker */}
        <section className="grid lg:grid-cols-12 gap-8 items-start">
          {/* Left: Organization Type Selection */}
          <div className="lg:col-span-7 space-y-5">
            <div>
              <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider px-3 py-1 rounded-full bg-[#122020] text-[#9efc65] mb-3">
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                Step 0 · Philippine Legitimacy Framework
              </div>
              <h1 className="text-2xl sm:text-4xl font-bold text-[var(--color-text-primary)] tracking-tight leading-tight">
                Register & Verify Your Organization
              </h1>
              <p className="text-sm text-[var(--color-text-secondary)] mt-2.5 leading-relaxed">
                Verification is anchored on three core pillars: <strong className="text-[var(--color-text-primary)]">Proof of Institutional Existence</strong>, <strong className="text-[var(--color-text-primary)]">Proof of Signatory Authority</strong>, and <strong className="text-[var(--color-text-primary)]">Signatory Identity (KYC)</strong>. Select your entity category below to review requirements.
              </p>
            </div>

            {/* Category Filter Pills */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setActiveCategory("all")}
                className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer border ${
                  activeCategory === "all"
                    ? "bg-[#122020] text-[#9efc65] border-[#122020] dark:bg-[#9efc65] dark:text-[#0b0b0c] dark:border-[#9efc65] shadow-xs"
                    : "bg-[var(--color-surface-card)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] border-[var(--color-border)]"
                }`}
              >
                All Categories (10)
              </button>
              {PHILIPPINE_ORG_CATEGORIES.map((cat) => (
                <button
                  key={cat.key}
                  type="button"
                  onClick={() => setActiveCategory(cat.key)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all cursor-pointer border ${
                    activeCategory === cat.key
                      ? "bg-[#122020] text-[#9efc65] border-[#122020] dark:bg-[#9efc65] dark:text-[#0b0b0c] dark:border-[#9efc65] shadow-xs"
                      : "bg-[var(--color-surface-card)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] border-[var(--color-border)]"
                  }`}
                >
                  {cat.title}
                </button>
              ))}
            </div>

            {!user?.walletAddress && (
              <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2.5">
                <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0" aria-hidden="true" />
                <span>
                  You must link a wallet to your account before creating an organization application.
                </span>
              </div>
            )}

            <div className="grid sm:grid-cols-2 gap-3.5">
              {types
                .filter((t) => {
                  if (activeCategory === "all") return true;
                  const catMatch = PHILIPPINE_ORG_CATEGORIES.find((c) => c.key === activeCategory);
                  return catMatch ? catMatch.types.includes(t.type) : true;
                })
                .map((t) => {
                  const isSelected = selectedType === t.type;
                  return (
                    <button
                      key={t.type}
                      type="button"
                      onClick={() => setSelectedType(t.type)}
                      className={`text-left p-4 rounded-2xl border transition-all cursor-pointer flex flex-col justify-between ${
                        isSelected
                          ? "bg-[var(--color-surface-card)] border-[#122020] dark:border-[#9efc65] ring-2 ring-[#122020]/15 dark:ring-[#9efc65]/25 shadow-sm"
                          : "bg-[var(--color-surface-card)] border-[var(--color-border)] hover:border-[#122020]/50 dark:hover:border-[#9efc65]/50"
                      }`}
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2 mb-2.5">
                          <div
                            className={`w-9 h-9 rounded-xl flex items-center justify-center transition-colors ${
                              isSelected
                                ? "bg-[#122020] text-[#9efc65]"
                                : "bg-[var(--color-surface)] border border-[var(--color-border)] text-[var(--color-text-secondary)]"
                            }`}
                          >
                            <Building2 className="w-4 h-4" aria-hidden="true" />
                          </div>
                          <span
                            className={`text-[10px] uppercase tracking-wider font-bold px-2.5 py-0.5 rounded-full border ${
                              t.tier === "standard"
                                ? "bg-[#fde589]/45 text-[#122020] border-[#f8c74a] dark:bg-[#fde589]/15 dark:text-[#fde589] dark:border-[#fde589]/30"
                                : "bg-[var(--color-surface)] text-[var(--color-text-secondary)] border-[var(--color-border)]"
                            }`}
                          >
                            {t.tier === "standard" ? "Standard" : "Light"}
                          </span>
                        </div>
                        <h3 className="text-sm font-bold text-[var(--color-text-primary)]">{t.label}</h3>
                        {t.governingBody && (
                          <p className="text-[11px] text-[var(--color-text-secondary)] mt-1 line-clamp-1">
                            {t.governingBody}
                          </p>
                        )}
                      </div>
                      <p className="text-[11px] text-[var(--color-text-muted)] mt-3 pt-2.5 border-t border-[var(--color-border)]">
                        {t.requiredDocumentCount} required document {t.requiredDocumentCount === 1 ? "group" : "groups"}
                        {t.registrationRequired ? " · Reg. ID required" : ""}
                      </p>
                    </button>
                  );
                })}
            </div>
          </div>

          {/* Right: Live Requirements Preview Anchor Card */}
          <div className="lg:col-span-5 ot-anchor-dark ot-dot-matrix rounded-3xl p-6 sticky top-24 space-y-5 shadow-xl">
            <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-4">
              <div>
                <span className="text-[10px] uppercase tracking-wider text-[#9efc65] font-bold">
                  3-Pillar Verification Preview
                </span>
                <h2 className="text-xl font-bold text-white mt-0.5 tracking-tight">
                  {previewReq?.label || "Loading..."}
                </h2>
                {previewReq?.governingBody && (
                  <p className="text-xs text-white/65 mt-1 font-medium">
                    Governing Body: <span className="text-white">{previewReq.governingBody}</span>
                  </p>
                )}
              </div>
              <div className="w-10 h-10 rounded-xl bg-white/10 border border-white/10 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5 text-[#9efc65]" aria-hidden="true" />
              </div>
            </div>

            {previewReq && (
              <>
                <div className="space-y-3.5 text-xs">
                  {/* Pillar 1 & Legal Registration */}
                  <div className="p-3.5 rounded-2xl bg-white/5 border border-white/10 space-y-1.5">
                    <div className="font-bold text-white flex items-center justify-between">
                      <span>Pillar 1: Institutional Existence</span>
                      <span className="text-[10px] text-[#9efc65] font-mono uppercase">Accreditation</span>
                    </div>
                    <p className="text-white/75">
                      {previewReq.details.registrationRequired ? (
                        <>
                          Mandatory:{" "}
                          <strong className="text-white">
                            {previewReq.details.registrationLabel}
                          </strong>
                        </>
                      ) : (
                        <>
                          Reference:{" "}
                          <span className="text-white/90">
                            {previewReq.details.registrationLabel}
                          </span>
                        </>
                      )}
                    </p>
                    {previewReq.representative.emailDomainSuffixes.length > 0 && (
                      <p className="text-[#fde589] pt-1 font-medium">
                        Official email must end with{" "}
                        <strong>
                          {previewReq.representative.emailDomainSuffixes.join(
                            " or "
                          )}
                        </strong>
                      </p>
                    )}
                  </div>

                  {/* Pillars 2 & 3: Evidence Checklist */}
                  <div>
                    <div className="font-bold text-white mb-2 flex items-center gap-1.5">
                      <FileCheck2 className="w-4 h-4 text-[#9efc65]" aria-hidden="true" />
                      Required Verification Dossier ({previewReq.documents.groups.length} groups)
                    </div>
                    <ul className="space-y-2 max-h-56 overflow-y-auto pr-1 custom-scrollbar">
                      {previewReq.documents.groups.map((g) => (
                        <li
                          key={g.id}
                          className="flex items-start gap-2.5 p-2.5 rounded-xl bg-white/5 border border-white/10"
                        >
                          <CheckCircle2 className="w-4 h-4 text-[#9efc65] shrink-0 mt-0.5" aria-hidden="true" />
                          <div>
                            <div className="text-white font-semibold">
                              {g.label}
                            </div>
                            <div className="text-[11px] text-white/60">
                              {g.kinds.length > 1
                                ? "Accepted official certificates or resolutions"
                                : "Mandatory upload (PDF, PNG, JPEG, WebP · max 5 MB)"}
                            </div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                <div className="p-3.5 rounded-2xl bg-white/5 border border-[#9efc65]/25 text-[11px] text-white/80 leading-relaxed space-y-1">
                  <div className="text-[#9efc65] font-bold flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>IPFS Provenance & Soulbound Token (SBT)</span>
                  </div>
                  <p>
                    Evidence is encrypted at rest in your private vault and pinned to Pinata IPFS for immutable provenance. Approved organizations earn the <strong className="text-white">✓ Verified Entity</strong> badge, on-chain <strong className="text-white">OrgRegistry</strong> attestation, and a non-transferable <strong className="text-white">Soulbound Token (SBT)</strong>.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleStartApplication}
                  disabled={starting || !user?.walletAddress}
                  className="w-full py-3.5 px-5 rounded-full bg-[#9efc65] hover:bg-[#b8fd8c] text-[#0b0b0c] font-bold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer shadow-lg"
                >
                  {starting ? (
                    "Creating Draft..."
                  ) : (
                    <>
                      <span>Continue with {previewReq.label}</span>
                      <ArrowRight className="w-4 h-4" aria-hidden="true" />
                    </>
                  )}
                </button>
              </>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
