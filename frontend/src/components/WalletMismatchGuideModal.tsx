"use client";

import React, { useState } from "react";
import {
  Wallet,
  AlertTriangle,
  CheckCircle2,
  Copy,
  Check,
  RefreshCw,
  X,
  Key,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";
import toast from "react-hot-toast";
import Portal from "@/components/Portal";

interface WalletMismatchGuideModalProps {
  isOpen: boolean;
  onClose: () => void;
  expectedAddress: string;
  activeAddress: string;
  onRetry?: () => void;
}

export default function WalletMismatchGuideModal({
  isOpen,
  onClose,
  expectedAddress,
  activeAddress,
  onRetry,
}: WalletMismatchGuideModalProps) {
  const [activeTab, setActiveTab] = useState<"switch" | "import">("switch");
  const [copiedExpected, setCopiedExpected] = useState(false);
  const [copiedActive, setCopiedActive] = useState(false);

  if (!isOpen) return null;

  const handleCopy = (text: string, isExpected: boolean) => {
    navigator.clipboard.writeText(text);
    if (isExpected) {
      setCopiedExpected(true);
      setTimeout(() => setCopiedExpected(false), 2000);
    } else {
      setCopiedActive(true);
      setTimeout(() => setCopiedActive(false), 2000);
    }
    toast.success("Address copied to clipboard!");
  };

  return (
    <Portal>
      <div
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
        className="fixed inset-0 z-[9999] flex items-center justify-center p-4 ot-modal-backdrop animate-fade-in overflow-y-auto"
      >
        <div className="relative ot-modal-card w-full max-w-xl max-h-[90vh] overflow-y-auto p-6 my-auto">
          <button
            type="button"
            onClick={onClose}
            className="absolute top-5 right-5 w-8 h-8 rounded-full bg-[var(--color-surface)] border border-[var(--color-border)] text-[var(--color-text-muted)] hover:text-[var(--color-text)] flex items-center justify-center transition-colors cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>

          {/* Header */}
          <div className="flex items-center gap-3.5 mb-5 pr-8">
            <div className="w-10 h-10 rounded-2xl bg-[#fde589] text-[#0b0b0c] flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h3 className="font-display text-base font-semibold text-[var(--color-text)] tracking-[-0.02em]">
                MetaMask wallet mismatch
              </h3>
              <p className="text-xs text-[var(--color-text-muted)]">
                Align your signing wallet with your ChainBudget officer account.
              </p>
            </div>
          </div>

          {/* Comparison Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
            <div className="p-3.5 rounded-2xl bg-[#122020] text-white border border-white/10">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[11px] font-semibold text-[#9efc65] flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" /> Logged-in account
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy(expectedAddress, true)}
                  className="text-white/60 hover:text-white cursor-pointer"
                  aria-label="Copy expected address"
                >
                  {copiedExpected ? (
                    <Check className="w-3.5 h-3.5 text-[#9efc65]" aria-hidden="true" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                </button>
              </div>
              <p className="text-xs font-mono font-medium text-white break-all">
                {expectedAddress || "0x..."}
              </p>
              <span className="inline-block text-[10px] text-white/60 mt-1">
                Required signer
              </span>
            </div>

            <div className="p-3.5 rounded-2xl bg-[var(--color-surface)] border border-rose-500/30">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 flex items-center gap-1">
                  <Wallet className="w-3.5 h-3.5" aria-hidden="true" /> Active in MetaMask
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy(activeAddress, false)}
                  className="text-[var(--color-text-muted)] hover:text-[var(--color-text)] cursor-pointer"
                  aria-label="Copy active MetaMask address"
                >
                  {copiedActive ? (
                    <Check className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" aria-hidden="true" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                </button>
              </div>
              <p className="text-xs font-mono font-medium text-[var(--color-text)] break-all">
                {activeAddress || "0x..."}
              </p>
              <span className="inline-block text-[10px] font-medium text-rose-600 dark:text-rose-400 mt-1">
                Mismatch — not authorized
              </span>
            </div>
          </div>

          {/* Info Banner */}
          <div className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)] mb-4">
            <ShieldCheck
              className="w-4 h-4 text-[var(--color-text)] shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">
              <strong className="text-[var(--color-text)]">Why does this happen?</strong>{" "}
              ChainBudget multi-sig contracts require cryptographic signatures to match your registered officer wallet.
            </p>
          </div>

          {/* Method Switcher Pill Tabs */}
          <div
            role="tablist"
            className="flex p-1 bg-[var(--color-surface)] border border-[var(--color-border)] rounded-full mb-4"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "switch"}
              onClick={() => setActiveTab("switch")}
              className={`flex-1 py-2 px-3 rounded-full text-xs font-display font-semibold transition-all cursor-pointer ${
                activeTab === "switch"
                  ? "bg-[var(--color-primary)] text-[var(--color-primary-fg)]"
                  : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
              }`}
            >
              Option A: Switch account
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "import"}
              onClick={() => setActiveTab("import")}
              className={`flex-1 py-2 px-3 rounded-full text-xs font-display font-semibold transition-all cursor-pointer ${
                activeTab === "import"
                  ? "bg-[var(--color-primary)] text-[var(--color-primary-fg)]"
                  : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
              }`}
            >
              Option B: Link active wallet
            </button>
          </div>

          {/* Tab Content */}
          {activeTab === "switch" ? (
            <div className="space-y-3 bg-[var(--color-surface)] p-4 rounded-2xl border border-[var(--color-border)] mb-5">
              {[
                <>
                  Open your <strong className="text-[var(--color-text)]">MetaMask browser extension</strong>.
                </>,
                <>
                  Click the <strong className="text-[var(--color-text)]">Account Selector</strong> at the top of MetaMask.
                </>,
                <>
                  Select your account ending in{" "}
                  <strong className="text-[#15803d] dark:text-[#9efc65] font-mono">
                    {expectedAddress
                      ? `${expectedAddress.slice(0, 6)}...${expectedAddress.slice(-4)}`
                      : ""}
                  </strong>
                  .
                </>,
              ].map((step, i) => (
                <div key={i} className="flex items-start gap-2.5">
                  <div className="w-5 h-5 rounded-full bg-[#122020] text-[#9efc65] font-mono font-bold text-[10px] flex items-center justify-center shrink-0">
                    {i + 1}
                  </div>
                  <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">{step}</p>
                </div>
              ))}
            </div>
          ) : (
            <div className="space-y-3 bg-[var(--color-surface)] p-4 rounded-2xl border border-[var(--color-border)] mb-5">
              {[
                <>
                  Go to{" "}
                  <Link
                    href="/dashboard/settings"
                    target="_blank"
                    className="text-[var(--color-text)] underline font-semibold"
                  >
                    Profile &amp; Settings
                  </Link>{" "}
                  to verify your registered signing wallet address.
                </>,
                <>
                  Open your <strong className="text-[var(--color-text)]">MetaMask</strong> or mobile wallet app on the device where your key was created.
                </>,
                <>
                  Connect or approve using that matching non-custodial wallet, or link a new MetaMask wallet in Settings.
                </>,
              ].map((step, i) => (
                <div key={i} className="flex items-start gap-2.5">
                  <div className="w-5 h-5 rounded-full bg-[#122020] text-[#9efc65] font-mono font-bold text-[10px] flex items-center justify-center shrink-0">
                    {i + 1}
                  </div>
                  <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">{step}</p>
                </div>
              ))}
            </div>
          )}

          {/* Footer Actions */}
          <div className="flex flex-col sm:flex-row gap-2.5">
            <button type="button" onClick={onClose} className="ot-btn-secondary flex-1">
              I&apos;ll switch later
            </button>

            {onRetry && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onRetry();
                }}
                className="ot-btn-primary flex-1"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Check &amp; retry approval</span>
              </button>
            )}

            {activeTab === "import" && (
              <Link href="/dashboard/settings" onClick={onClose} className="ot-btn-secondary">
                <Key className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Wallet settings</span>
              </Link>
            )}
          </div>
        </div>
      </div>
    </Portal>
  );
}
