"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { ShieldCheck, X } from "lucide-react";

export default function CookiePrivacyBanner() {
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    try {
      const consent = localStorage.getItem("chainbudget_privacy_consent_v1");
      if (!consent) {
        // Show after a brief delay for smooth appearance
        const timer = setTimeout(() => setIsVisible(true), 1200);
        return () => clearTimeout(timer);
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  const handleAccept = () => {
    try {
      localStorage.setItem("chainbudget_privacy_consent_v1", JSON.stringify({
        acceptedAt: new Date().toISOString(),
        version: "2.0-RA10173",
      }));
    } catch {
      // Ignore
    }
    setIsVisible(false);
  };

  if (!isVisible) return null;

  return (
    <aside
      aria-label="Privacy and Cookie Notice"
      className="fixed bottom-4 left-4 right-4 md:left-6 md:right-auto md:max-w-md z-50 animate-fade-in"
    >
      <div className="bg-[#122020] border border-white/12 rounded-[24px] p-4 sm:p-5 shadow-2xl text-white">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-full bg-[#9efc65]/15 border border-[#9efc65]/30 flex items-center justify-center shrink-0 mt-0.5">
            <ShieldCheck className="w-4 h-4 text-[#9efc65]" aria-hidden="true" />
          </div>
          <div className="flex-1 text-xs leading-relaxed text-white/75">
            <div className="font-display font-semibold text-white text-sm mb-1">
              Data privacy &amp; security notice
            </div>
            We process minimal data strictly necessary for Web3 authentication and multi-signature budget management under the{" "}
            <Link href="/privacy" className="text-[#9efc65] font-medium underline underline-offset-2 hover:text-white">
              Philippine Data Privacy Act (RA 10173)
            </Link>{" "}
            and{" "}
            <Link href="/help" className="text-[#9efc65] font-medium underline underline-offset-2 hover:text-white">
              RA 10175
            </Link>
            . No private keys are ever stored.
          </div>
          <button
            type="button"
            onClick={() => setIsVisible(false)}
            aria-label="Dismiss notice"
            className="text-white/55 hover:text-white transition-colors p-1.5 rounded-full hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-4 pt-3 border-t border-white/10 flex items-center justify-between gap-3">
          <Link
            href="/privacy"
            className="text-xs text-white/65 hover:text-white transition-colors underline underline-offset-2"
          >
            Read privacy notice
          </Link>
          <button
            type="button"
            onClick={handleAccept}
            className="px-4 py-2 rounded-full bg-[#9efc65] hover:bg-[#b1ff80] text-[#0b0b0c] font-display font-semibold text-xs transition-colors cursor-pointer"
          >
            Acknowledge &amp; accept
          </button>
        </div>
      </div>
    </aside>
  );
}
