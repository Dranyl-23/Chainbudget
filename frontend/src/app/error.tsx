"use client";

import { useEffect } from "react";
import Link from "next/link";
import { AlertTriangle, RotateCcw, Home } from "lucide-react";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[GlobalErrorBoundary]", error);
  }, [error]);

  return (
    <div className="min-h-screen w-full bg-[var(--color-bg)] text-[var(--color-text)] flex items-center justify-center p-6">
      <div className="ot-card max-w-md w-full p-8 text-center space-y-5">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-[#122020] text-[#9efc65] flex items-center justify-center">
          <AlertTriangle className="w-7 h-7" aria-hidden="true" />
        </div>
        <div className="space-y-2">
          <h1 className="font-display text-2xl font-semibold tracking-[-0.02em]">
            Something went wrong
          </h1>
          <p className="text-sm text-[var(--color-text-muted)] leading-relaxed">
            An unexpected error interrupted this page. Your session and wallet remain safe.
          </p>
        </div>
        <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-2">
          <button
            type="button"
            onClick={() => reset()}
            className="ot-btn-primary w-full sm:w-auto"
          >
            <RotateCcw className="w-4 h-4" aria-hidden="true" />
            <span>Try again</span>
          </button>
          <Link href="/" className="ot-btn-secondary w-full sm:w-auto">
            <Home className="w-4 h-4" aria-hidden="true" />
            <span>Go home</span>
          </Link>
        </div>
      </div>
    </div>
  );
}
