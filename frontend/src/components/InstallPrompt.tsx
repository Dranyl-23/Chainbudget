"use client";

import { useState, useEffect, useRef } from "react";
import Image from "next/image";
import { Download, X, Share } from "lucide-react";

// ── Types ────────────────────────────────────────────────────────────────────
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{
    outcome: "accepted" | "dismissed";
    platform: string;
  }>;
}

interface NavigatorWithStandalone extends Navigator {
  standalone?: boolean;
}

export default function InstallPrompt() {
  const [showPrompt, setShowPrompt] = useState(false);
  const deferredPromptRef = useRef<BeforeInstallPromptEvent | null>(null);

  const isIOS = typeof window !== "undefined"
    ? /iphone|ipad|ipod/.test(window.navigator.userAgent.toLowerCase())
    : false;

  useEffect(() => {
    if (typeof window === "undefined") return;

    // Check if already installed
    const nav = window.navigator as NavigatorWithStandalone;
    const isStandalone = window.matchMedia("(display-mode: standalone)").matches || Boolean(nav.standalone);
    
    // Check if dismissed before
    const isDismissed = localStorage.getItem("pwa_prompt_dismissed");
    
    if (isStandalone || isDismissed) {
      return;
    }

    let timerId: NodeJS.Timeout | null = null;

    if (isIOS) {
      // iOS doesn't support beforeinstallprompt, show custom instruction modal
      timerId = setTimeout(() => setShowPrompt(true), 2000);
    } else {
      // Listen for Chrome/Android native install prompt
      const handleBeforeInstallPrompt = (e: Event) => {
        e.preventDefault();
        deferredPromptRef.current = e as BeforeInstallPromptEvent;
        timerId = setTimeout(() => setShowPrompt(true), 2000);
      };

      window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);

      return () => {
        if (timerId) clearTimeout(timerId);
        window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
      };
    }

    return () => {
      if (timerId) clearTimeout(timerId);
    };
  }, [isIOS]);

  const handleInstall = async () => {
    const promptEvent = deferredPromptRef.current;
    if (promptEvent) {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      if (outcome === "accepted") {
        setShowPrompt(false);
      }
      deferredPromptRef.current = null;
    }
  };

  const handleDismiss = () => {
    setShowPrompt(false);
    if (typeof window !== "undefined") {
      localStorage.setItem("pwa_prompt_dismissed", "true");
    }
  };

  if (!showPrompt) return null;

  return (
    <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 w-[92%] max-w-sm animate-fade-in">
      <div className="bg-[#122020] rounded-[24px] shadow-2xl border border-white/12 p-4 relative overflow-hidden text-white">
        <button
          type="button"
          onClick={handleDismiss}
          className="absolute top-3 right-3 text-white/55 hover:text-white transition-colors p-1.5 rounded-full hover:bg-white/10 cursor-pointer"
          aria-label="Dismiss install prompt"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>

        <div className="flex items-start gap-3.5 pr-7">
          <div className="w-10 h-10 rounded-2xl bg-white/10 border border-white/15 flex items-center justify-center shrink-0 mt-0.5">
            <Image src="/icon.png" alt="App Icon" width={24} height={24} className="w-6 h-6 object-contain" />
          </div>

          <div className="flex-1">
            <h3 className="font-display font-semibold text-white text-sm mb-1">Install ChainBudget</h3>

            {isIOS ? (
              <div className="text-xs text-white/70 mb-3 leading-relaxed">
                Install this app on your iPhone: tap <Share className="w-3 h-3 inline mx-1 text-[#9efc65]" aria-hidden="true" /> and select <strong className="text-white">Add to Home Screen</strong>.
              </div>
            ) : (
              <div className="text-xs text-white/70 mb-3 leading-relaxed">
                Add to your home screen for instant institutional access, offline caching, and alerts.
              </div>
            )}

            {!isIOS && (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handleDismiss}
                  className="flex-1 py-2 px-3 rounded-full text-xs font-medium text-white/75 hover:text-white bg-white/8 hover:bg-white/12 transition-colors border border-white/10 cursor-pointer"
                >
                  Not now
                </button>
                <button
                  type="button"
                  onClick={handleInstall}
                  className="flex-1 py-2 px-3 rounded-full text-xs font-display font-semibold bg-[#9efc65] hover:bg-[#b1ff80] text-[#0b0b0c] transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" /> Install
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
