"use client";

import { useEffect, useState } from "react";
import { LogOut, AlertTriangle } from "lucide-react";
import Portal from "@/components/Portal";
import { clearAllCbStorage } from "@/lib/cache";

export default function SessionExpiredModal() {
  const [show, setShow] = useState(false);

  useEffect(() => {
    const handleSessionExpired = () => {
      setShow(true);
    };

    window.addEventListener("cb_session_expired", handleSessionExpired);
    return () => window.removeEventListener("cb_session_expired", handleSessionExpired);
  }, []);

  if (!show) return null;

  const handleLogin = () => {
    clearAllCbStorage();
    window.location.href = "/";
  };

  return (
    <Portal>
      <div className="fixed inset-0 z-[99999] flex items-center justify-center p-4 ot-modal-backdrop animate-fade-in">
        <div className="relative ot-modal-card w-full max-w-sm p-6 text-center">
          <div className="mx-auto flex items-center justify-center w-12 h-12 rounded-2xl bg-[#fde589] text-[#0b0b0c] mb-4">
            <AlertTriangle className="w-5 h-5" aria-hidden="true" />
          </div>

          <div className="space-y-1.5 mb-6">
            <h3 className="font-display text-lg font-semibold text-[var(--color-text)]">
              Session expired
            </h3>
            <p className="text-sm text-[var(--color-text-muted)] leading-relaxed">
              Your security session has timed out. Please sign in again to continue accessing your organization dashboard.
            </p>
          </div>

          <button type="button" onClick={handleLogin} className="ot-btn-primary w-full py-3">
            <LogOut className="w-4 h-4" aria-hidden="true" />
            <span>Return to login</span>
          </button>
        </div>
      </div>
    </Portal>
  );
}
