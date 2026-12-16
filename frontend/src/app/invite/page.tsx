"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { Check, Copy, Mail } from "lucide-react";
import PublicNavbar from "@/components/PublicNavbar";
import { EyebrowPill, OvertakeLink } from "@/components/ui/OvertakePrimitives";

export default function InvitePage() {
  const [token, setToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const value = hash.get("token");
    const valid = value && /^[a-f0-9]{64}$/.test(value) ? value : null;
    window.history.replaceState(null, "", window.location.pathname);
    const timer = window.setTimeout(() => setToken(valid), 0);
    return () => window.clearTimeout(timer);
  }, []);

  const appLink = token ? `chainbudget://invite?token=${token}` : null;

  const copyToken = async () => {
    if (!token) return;
    await navigator.clipboard.writeText(token);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[var(--color-bg)] text-[var(--color-text)]">
      <PublicNavbar />

      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-md rounded-[30px] bg-[#122020] text-white border border-white/10 p-8 sm:p-10 text-center shadow-2xl ot-dot-matrix">
          <div className="flex justify-center mb-5">
            <EyebrowPill variant="dark">Organization invite</EyebrowPill>
          </div>

          <div className="w-16 h-16 rounded-2xl bg-white/10 border border-white/15 flex items-center justify-center mx-auto mb-5">
            <Image
              src="/3D-Chainbudget.png"
              alt="ChainBudget"
              width={44}
              height={44}
              className="w-10 h-10 object-contain"
            />
          </div>

          <h1 className="font-display text-3xl font-semibold tracking-[-0.025em] text-white">
            You&apos;ve been invited.
          </h1>

          {token ? (
            <>
              <p className="mt-3 text-sm text-white/70 leading-relaxed">
                Open the ChainBudget mobile app to accept your invitation. Use the same email address where you received this invite.
              </p>

              <div className="mt-7">
                <a
                  href={appLink ?? "#"}
                  className="ot-pill-btn ot-pill-lime-glow w-full py-3.5 px-6 text-sm font-display font-bold"
                >
                  Open in ChainBudget app
                </a>
              </div>

              <p className="mt-5 text-xs text-white/55 leading-relaxed">
                Don&apos;t have the app yet? Install ChainBudget on your phone, then reopen this invitation link.
              </p>

              <button
                type="button"
                onClick={copyToken}
                className="mt-5 inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-white/8 hover:bg-white/14 border border-white/10 text-xs font-medium text-white/85 transition-colors cursor-pointer"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#9efc65]" aria-hidden="true" />
                    Invitation code copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    Copy invitation code instead
                  </>
                )}
              </button>
            </>
          ) : (
            <div className="mt-4 space-y-5">
              <div className="w-10 h-10 rounded-full bg-white/10 text-[#fde589] flex items-center justify-center mx-auto">
                <Mail className="w-5 h-5" aria-hidden="true" />
              </div>
              <p className="text-sm text-white/70 leading-relaxed">
                This invitation link is incomplete or expired. Ask your organization administrator to send a fresh invite.
              </p>
              <OvertakeLink href="/" variant="light" size="sm">
                Return to home
              </OvertakeLink>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
