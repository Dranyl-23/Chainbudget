"use client";

import { useEffect } from "react";
import Link from "next/link";
import { AlertTriangle, RotateCcw, LayoutDashboard } from "lucide-react";

export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[DashboardErrorBoundary]", error);
  }, [error]);

  return (
    <div className="min-h-[60vh] w-full flex items-center justify-center p-6">
      <div className="ot-card max-w-md w-full p-8 text-center space-y-5">
        <div className="w-12 h-12 mx-auto rounded-2xl bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center">
          <AlertTriangle className="w-6 h-6" aria-hidden="true" />
        </div>
        <div className="space-y-1.5">
          <h2 className="font-display text-xl font-semibold text-[var(--color-text)]">
            Workspace view failed to load
          </h2>
          <p className="text-xs sm:text-sm text-[var(--color-text-muted)] leading-relaxed">
            We hit an unexpected rendering error in this dashboard section. Retry below or return to Overview.
          </p>
        </div>
        <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={() => reset()}
            className="ot-btn-primary w-full sm:w-auto"
          >
            <RotateCcw className="w-4 h-4" aria-hidden="true" />
            <span>Reload view</span>
          </button>
          <Link href="/dashboard" className="ot-btn-secondary w-full sm:w-auto">
            <LayoutDashboard className="w-4 h-4" aria-hidden="true" />
            <span>Overview</span>
          </Link>
        </div>
      </div>
    </div>
  );
}
