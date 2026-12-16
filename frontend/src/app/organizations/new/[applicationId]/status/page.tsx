"use client";

import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  Clock,
  AlertTriangle,
  XCircle,
  ArrowRight,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { useOrgRegistration } from "@/context/OrgRegistrationContext";
import { useAuth } from "@/context/AuthContext";
import { getExplorerTxUrl } from "@/lib/config";
import { formatStatusLabel } from "@/lib/orgApplications";

export default function ApplicationStatusPage() {
  const { application, requirements, reload } = useOrgRegistration();
  const { setActiveOrgId, refreshUser } = useAuth();
  const router = useRouter();

  if (!application || !requirements) return null;

  const handleOpenDashboard = async () => {
    if (application.organization) {
      await refreshUser();
      setActiveOrgId(application.organization);
    }
    router.push("/dashboard");
  };

  return (
    <div className="space-y-6">
      {/* Status Banner Card */}
      <div className="ot-card rounded-3xl p-6 sm:p-8 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[var(--color-border)] pb-5">
          <div className="flex items-start gap-4">
            <div
              className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${
                application.status === "approved"
                  ? "bg-[#122020] text-[#9efc65]"
                  : application.status === "needs_info"
                  ? "bg-[#fde589]/50 text-[#122020] dark:bg-[#fde589]/15 dark:text-[#fde589] border border-[#f8c74a]"
                  : application.status === "rejected" ||
                    application.status === "revoked"
                  ? "bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30"
                  : "bg-[#122020] text-[#fde589]"
              }`}
            >
              {application.status === "approved" ? (
                <CheckCircle2 className="w-6 h-6" aria-hidden="true" />
              ) : application.status === "needs_info" ? (
                <AlertTriangle className="w-6 h-6" aria-hidden="true" />
              ) : application.status === "rejected" ||
                application.status === "revoked" ? (
                <XCircle className="w-6 h-6" aria-hidden="true" />
              ) : (
                <Clock className="w-6 h-6" aria-hidden="true" />
              )}
            </div>

            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-[var(--color-text-muted)]">
                {requirements.label} · Revision v{application.revision}
              </div>
              <h1 className="text-xl sm:text-2xl font-bold text-[var(--color-text-primary)] tracking-tight mt-0.5">
                {application.basics.displayName || "Organization Application"}
              </h1>
              <p className="text-xs text-[var(--color-text-secondary)] mt-1">
                Current Status:{" "}
                <strong className="text-[var(--color-text-primary)]">
                  {formatStatusLabel(application.status)}
                </strong>
                {application.submittedAt &&
                  ` · Submitted ${new Date(
                    application.submittedAt
                  ).toLocaleString()}`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void reload()}
            className="ot-btn-secondary self-start sm:self-center inline-flex items-center gap-1.5 px-3.5 py-2 text-xs cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            Refresh Status
          </button>
        </div>

        {/* Status-Specific Explanation & Call to Action */}
        {(application.status === "submitted" ||
          application.status === "under_review") && (
          <div className="p-4 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)] text-xs text-[var(--color-text-secondary)] space-y-1.5 leading-relaxed">
            <div className="font-bold text-[var(--color-text-primary)]">
              Your verification dossier is in the review queue
            </div>
            <p>
              A platform verifier will inspect your registration certificates,
              representative ID, and authorization resolution. Once approved,
              your organization workspace will be provisioned automatically and
              anchored on Polygon Amoy.
            </p>
          </div>
        )}

        {application.status === "needs_info" && (
          <div className="p-5 rounded-2xl bg-[#fde589]/35 dark:bg-[#fde589]/10 border border-[#f8c74a] dark:border-[#fde589]/30 space-y-3">
            <div className="text-xs font-bold text-[#122020] dark:text-[#fde589]">
              Action Required from Reviewer:
            </div>
            <p className="text-xs text-[#122020]/90 dark:text-white/85 leading-relaxed">
              {application.review.applicantMessage ||
                "Please update the highlighted fields or documents and resubmit."}
            </p>
            <Link
              href={`/organizations/new/${application.id}/details`}
              className="ot-btn-primary inline-flex items-center gap-2 px-4 py-2 text-xs"
            >
              <span>Edit & Resubmit Application</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </Link>
          </div>
        )}

        {application.status === "approved" && (
          <div className="ot-anchor-dark ot-dot-matrix p-6 rounded-2xl space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="text-base font-bold text-[#9efc65] flex items-center gap-2">
                  <CheckCircle2 className="w-5 h-5 text-[#9efc65] shrink-0" aria-hidden="true" />
                  <span>Verified Entity · Legitimacy Confirmed</span>
                </div>
                <p className="text-xs text-white/80 leading-relaxed">
                  Your organization has passed all 3 verification pillars (Institutional Existence, Signatory Authority, KYC). Your workspace has been provisioned and your Soulbound Token (CB-SBT) is active.
                </p>
              </div>
              <button
                type="button"
                onClick={handleOpenDashboard}
                className="px-5 py-2.5 rounded-full bg-[#9efc65] hover:bg-[#b8fd8c] text-[#0b0b0c] font-bold text-xs inline-flex items-center gap-2 shrink-0 cursor-pointer shadow-lg transition-colors"
              >
                <span>Open Organization Dashboard</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {application.anchor?.txHash && (
              <div className="p-3.5 rounded-xl bg-white/5 border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <ShieldCheck className="w-4 h-4 text-[#9efc65] shrink-0" aria-hidden="true" />
                  <span className="text-white/65 shrink-0">Polygon Amoy Attestation:</span>
                  <span className="font-mono text-white truncate">{application.anchor.txHash}</span>
                </div>
                <a
                  href={getExplorerTxUrl(application.anchor.txHash)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-[#9efc65] hover:underline transition-colors shrink-0"
                >
                  <span>View on PolygonScan ↗</span>
                </a>
              </div>
            )}
          </div>
        )}

        {(application.status === "rejected" ||
          application.status === "revoked") && (
          <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 space-y-2 text-xs">
            <div className="font-bold text-rose-700 dark:text-rose-300">
              Reviewer Decision Notice:
            </div>
            <p className="text-rose-800/90 dark:text-rose-100/90 leading-relaxed">
              {application.review.applicantMessage ||
                "This application did not pass verification review."}
            </p>
          </div>
        )}
      </div>

      {/* Submitted Dossier Snapshot */}
      <div className="ot-card rounded-3xl p-6 space-y-4">
        <h2 className="text-sm font-bold text-[var(--color-text-primary)]">
          Submitted Dossier Snapshot
        </h2>
        <div className="grid sm:grid-cols-2 gap-4 text-xs">
          <div className="p-4 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)] space-y-1">
            <div className="text-[var(--color-text-muted)]">Legal Name</div>
            <div className="text-[var(--color-text-primary)] font-semibold">
              {application.basics.legalName || "—"}
            </div>
          </div>
          <div className="p-4 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)] space-y-1">
            <div className="text-[var(--color-text-muted)]">Registration Number</div>
            <div className="text-[var(--color-text-primary)] font-mono font-semibold">
              {application.basics.registrationNumber || "N/A"}
            </div>
          </div>
          <div className="p-4 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)] space-y-1">
            <div className="text-[var(--color-text-muted)]">Representative</div>
            <div className="text-[var(--color-text-primary)] font-semibold">
              {application.representative.fullName || "—"} (
              {application.representative.position || "—"})
            </div>
          </div>
          <div className="p-4 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)] space-y-1">
            <div className="text-[var(--color-text-muted)]">Encrypted Evidence Files</div>
            <div className="text-[var(--color-text-primary)] font-semibold">
              {application.documents.length} attached & verified
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
