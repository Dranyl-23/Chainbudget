"use client";

import React, { useEffect } from "react";
import { useParams, usePathname, useRouter } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import {
  ArrowLeft,
  Check,
  AlertTriangle,
  Lock,
  ShieldAlert,
} from "lucide-react";
import {
  OrgRegistrationProvider,
  useOrgRegistration,
} from "@/context/OrgRegistrationContext";
import { useAuth } from "@/context/AuthContext";
import {
  formatStatusLabel,
  isEditableStatus,
  StepKey,
} from "@/lib/orgApplications";
import { ThemeToggle } from "@/components/ui/OvertakePrimitives";

const STEP_DISPLAY: Record<string, { label: string; subtitle: string }> = {
  details: {
    label: "Organization details",
    subtitle: "Identity & purpose",
  },
  representative: {
    label: "Your identity",
    subtitle: "Representative KYC",
  },
  documents: {
    label: "Documents",
    subtitle: "Evidence vault",
  },
  governance: {
    label: "Governance",
    subtitle: "Multi-sig rules",
  },
  review: {
    label: "Review & submit",
    subtitle: "Confirm & finalize",
  },
};

function RegistrationShell({ children }: { children: React.ReactNode }) {
  const { application, requirements, loading, error } = useOrgRegistration();
  const { user } = useAuth();
  const pathname = usePathname();
  const router = useRouter();

  const isStatusPage = pathname.endsWith("/status");

  useEffect(() => {
    if (!loading && application) {
      // If application is locked (submitted / under_review / approved / rejected / revoked),
      // redirect any step route to the read-only /status timeline page.
      if (!isEditableStatus(application.status) && !isStatusPage) {
        router.replace(`/organizations/new/${application.id}/status`);
      }
    }
  }, [loading, application, isStatusPage, router]);

  if (loading) {
    return (
      <div className="min-h-screen bg-[var(--color-bg)] text-[var(--color-text-primary)] flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 rounded-full border-2 border-[#122020] dark:border-[#9efc65] border-t-transparent animate-spin" />
          <p className="text-xs text-[var(--color-text-secondary)]">Loading your application...</p>
        </div>
      </div>
    );
  }

  if (error || !application || !requirements) {
    return (
      <div className="min-h-screen bg-[var(--color-bg)] text-[var(--color-text-primary)] flex items-center justify-center p-6">
        <div className="max-w-md w-full ot-card rounded-3xl p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-rose-500/15 text-rose-500 flex items-center justify-center mx-auto">
            <ShieldAlert className="w-6 h-6" aria-hidden="true" />
          </div>
          <h2 className="text-lg font-bold text-[var(--color-text-primary)]">Application Not Found</h2>
          <p className="text-xs text-[var(--color-text-secondary)] leading-relaxed">
            {error || "We could not load this organization verification draft."}
          </p>
          <Link
            href="/organizations/new"
            className="ot-btn-primary inline-flex items-center gap-2 text-xs"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            Back to Applications
          </Link>
        </div>
      </div>
    );
  }

  const editable = isEditableStatus(application.status);
  const steps = requirements.steps;

  return (
    <div className="min-h-screen bg-[var(--color-bg)] text-[var(--color-text-primary)] flex flex-col">
      {/* Sticky Top Header */}
      <header className="border-b border-[var(--color-border)] bg-[var(--color-surface-card)]/95 backdrop-blur-md sticky top-0 z-20">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {user?.memberships && user.memberships.length > 0 && (
              <>
                <Link
                  href="/dashboard"
                  className="hidden sm:inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] px-3 py-1.5 rounded-full bg-[var(--color-surface)] border border-[var(--color-border)] hover:border-[#122020] dark:hover:border-[#9efc65] shrink-0 transition-colors"
                >
                  Dashboard
                </Link>
                <div className="hidden sm:block h-4 w-px bg-[var(--color-border)] shrink-0" />
              </>
            )}
            <Link
              href="/organizations/new"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] px-3 py-1.5 rounded-full bg-[var(--color-surface)] border border-[var(--color-border)] hover:border-[#122020] dark:hover:border-[#9efc65] shrink-0 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">All Applications</span>
              <span className="sm:hidden">Apps</span>
            </Link>
            <div className="h-4 w-px bg-[var(--color-border)] shrink-0" />
            <div className="flex items-center gap-2 min-w-0">
              <Image
                src="/3D-Chainbudget.png"
                alt="ChainBudget"
                width={22}
                height={22}
                unoptimized
                className="w-5 h-5 rounded shrink-0 object-contain"
              />
              <span className="text-sm font-bold text-[var(--color-text-primary)] truncate">
                {application.basics.displayName || requirements.label}
              </span>
              <span className="hidden md:inline-block text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-[var(--color-surface)] border border-[var(--color-border)] text-[var(--color-text-secondary)] shrink-0">
                {requirements.label}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span
              className={`text-[11px] font-semibold px-3 py-1 rounded-full border ${
                application.status === "approved"
                  ? "bg-[#122020] text-[#9efc65] border-[#122020] dark:bg-[#9efc65]/15 dark:border-[#9efc65]/35"
                  : application.status === "needs_info"
                  ? "bg-[#fde589]/45 text-[#122020] border-[#f8c74a] dark:bg-[#fde589]/15 dark:text-[#fde589] dark:border-[#fde589]/30"
                  : application.status === "rejected" || application.status === "revoked"
                  ? "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30"
                  : "bg-[var(--color-surface)] text-[var(--color-text-primary)] border-[var(--color-border)]"
              }`}
            >
              {formatStatusLabel(application.status)} · v{application.revision}
            </span>
            <ThemeToggle />
          </div>
        </div>

        {/* Multi-Step Progress Navigation Bar */}
        {editable && (
          <nav aria-label="Registration Progress" className="border-t border-[var(--color-border)] bg-[var(--color-surface)]">
            <div className="max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-8 py-2.5">
              <ol className="grid grid-cols-5 gap-1.5 sm:gap-2">
                {steps.map((step, idx) => {
                  const stepHref = `/organizations/new/${application.id}/${step.key}`;
                  const isActive = pathname.endsWith(`/${step.key}`);
                  const isDone = application.completedSteps.includes(step.key as StepKey);
                  const display = STEP_DISPLAY[step.key] || {
                    label: step.title,
                    subtitle: step.description,
                  };

                  return (
                    <li key={step.key} className="min-w-0">
                      <Link
                        href={stepHref}
                        className={`flex items-center gap-2 sm:gap-2.5 px-2.5 sm:px-3 py-2 rounded-2xl border transition-all h-full ${
                          isActive
                            ? "border-[#122020] bg-[#122020] text-white dark:border-[#9efc65] dark:bg-[#1e2b2b] shadow-sm"
                            : "border-transparent hover:border-[var(--color-border)] hover:bg-[var(--color-surface-card)] text-[var(--color-text-secondary)]"
                        }`}
                      >
                        <div
                          className={`w-6 h-6 sm:w-7 sm:h-7 rounded-full text-xs font-bold flex items-center justify-center shrink-0 transition-colors ${
                            isDone
                              ? "bg-[#9efc65] text-[#0b0b0c]"
                              : isActive
                              ? "bg-[#9efc65] text-[#0b0b0c] shadow-sm"
                              : "bg-[var(--color-surface-card)] border border-[var(--color-border)] text-[var(--color-text-secondary)]"
                          }`}
                        >
                          {isDone ? <Check className="w-3.5 h-3.5 stroke-[2.5]" aria-hidden="true" /> : idx + 1}
                        </div>
                        <div className="min-w-0 flex-1 text-left">
                          <div
                            className={`text-xs sm:text-sm font-bold tracking-tight truncate leading-tight ${
                              isActive
                                ? "text-white"
                                : isDone
                                ? "text-[var(--color-text-primary)]"
                                : "text-[var(--color-text-secondary)]"
                            }`}
                          >
                            {display.label}
                          </div>
                          <div
                            className={`text-[10px] sm:text-[11px] leading-tight truncate mt-0.5 hidden md:block ${
                              isActive ? "text-[#9efc65]/90" : "text-[var(--color-text-muted)]"
                            }`}
                          >
                            {display.subtitle}
                          </div>
                        </div>
                      </Link>
                    </li>
                  );
                })}
              </ol>
            </div>
          </nav>
        )}
      </header>

      {/* Reviewer Action-Required Banner */}
      {application.status === "needs_info" && application.review.applicantMessage && (
        <div className="max-w-4xl w-full mx-auto px-4 sm:px-6 pt-6">
          <div className="p-4 rounded-2xl bg-[#fde589]/35 dark:bg-[#fde589]/10 border border-[#f8c74a] dark:border-[#fde589]/30 flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-[#122020] dark:text-[#fde589] shrink-0 mt-0.5" aria-hidden="true" />
            <div className="text-xs space-y-1">
              <div className="font-bold text-[#122020] dark:text-[#fde589]">
                Reviewer Requested Additional Information (Revision v{application.revision})
              </div>
              <p className="text-[#122020]/85 dark:text-white/85 leading-relaxed">
                {application.review.applicantMessage}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Main Step Content */}
      <main className="max-w-[1280px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 flex-1">
        {children}
      </main>

      {/* Footer */}
      <footer className="border-t border-[var(--color-border)] bg-[var(--color-surface-card)] py-4 px-6 text-center text-[11px] text-[var(--color-text-muted)] flex items-center justify-center gap-2">
        <Lock className="w-3 h-3 text-emerald-600 dark:text-[#9efc65]" aria-hidden="true" />
        <span>
          Draft progress is saved automatically per step on the server. You can safely continue on Web or Mobile.
        </span>
      </footer>
    </div>
  );
}

export default function OrgApplicationLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const params = useParams<{ applicationId: string }>();
  const applicationId = params?.applicationId || "";

  return (
    <OrgRegistrationProvider applicationId={applicationId}>
      <RegistrationShell>{children}</RegistrationShell>
    </OrgRegistrationProvider>
  );
}
