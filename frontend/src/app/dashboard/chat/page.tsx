"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { MessageSquare, ArrowUpRight, ArrowLeft } from "lucide-react";

export default function DashboardChatRedirect() {
  const router = useRouter();

  useEffect(() => {
    router.replace("/chat");
  }, [router]);

  return (
    <div className="ot-card flex flex-col items-center justify-center min-h-[60vh] p-8 text-center select-none animate-fade-in">
      <div className="w-14 h-14 rounded-2xl bg-[#122020] text-[#9efc65] flex items-center justify-center mb-4">
        <MessageSquare className="w-6 h-6 animate-pulse" aria-hidden="true" />
      </div>
      <h1 className="font-display text-lg font-semibold text-[var(--color-text)] mb-1.5">
        Opening organization chat...
      </h1>
      <p className="text-xs sm:text-sm text-[var(--color-text-muted)] max-w-sm mb-6 leading-relaxed">
        Redirecting you to the standalone fullscreen chat workspace.
      </p>
      <div className="flex items-center gap-3 flex-wrap justify-center">
        <Link href="/dashboard" className="ot-btn-secondary">
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Back to dashboard</span>
        </Link>
        <Link href="/chat" className="ot-btn-primary">
          <span>Open chat now</span>
          <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}
