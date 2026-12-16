"use client";

import React from "react";
import Portal from "@/components/Portal";
import { AlertTriangle, Info, Trash2, X, CheckCircle2 } from "lucide-react";

interface ConfirmModalProps {
  isOpen: boolean;
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  variant?: "danger" | "warning" | "primary" | "success";
  isLoading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export default function ConfirmModal({
  isOpen,
  title,
  message,
  confirmText = "Confirm",
  cancelText = "Cancel",
  variant = "danger",
  isLoading = false,
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  if (!isOpen) return null;

  return (
    <Portal>
      <div
        className="fixed inset-0 z-[99999] flex items-center justify-center p-4 ot-modal-backdrop animate-fade-in"
        onClick={(e) => {
          if (e.target === e.currentTarget && !isLoading) onCancel();
        }}
      >
        <div className="relative ot-modal-card w-full max-w-sm p-6 text-center">
          <button
            type="button"
            onClick={onCancel}
            disabled={isLoading}
            className="absolute top-4 right-4 w-8 h-8 rounded-full inline-flex items-center justify-center text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface)] transition-colors cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>

          <div className="mx-auto flex items-center justify-center w-12 h-12 rounded-2xl mb-4">
            {variant === "danger" ? (
              <div className="w-full h-full rounded-2xl bg-rose-500/15 border border-rose-500/25 flex items-center justify-center text-rose-600 dark:text-rose-400">
                <Trash2 className="w-5 h-5" aria-hidden="true" />
              </div>
            ) : variant === "warning" ? (
              <div className="w-full h-full rounded-2xl bg-[#fde589] flex items-center justify-center text-[#0b0b0c]">
                <AlertTriangle className="w-5 h-5" aria-hidden="true" />
              </div>
            ) : variant === "success" ? (
              <div className="w-full h-full rounded-2xl bg-[#9efc65] flex items-center justify-center text-[#0b0b0c]">
                <CheckCircle2 className="w-5 h-5" aria-hidden="true" />
              </div>
            ) : (
              <div className="w-full h-full rounded-2xl bg-[#122020] text-[#9efc65] flex items-center justify-center">
                <Info className="w-5 h-5" aria-hidden="true" />
              </div>
            )}
          </div>

          <h3 className="font-display text-base font-semibold text-[var(--color-text)] tracking-[-0.02em] mb-1.5">
            {title}
          </h3>
          <p className="text-sm text-[var(--color-text-muted)] leading-relaxed mb-6 px-1">
            {message}
          </p>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onCancel}
              disabled={isLoading}
              className="ot-btn-secondary flex-1"
            >
              {cancelText}
            </button>
            <button
              type="button"
              onClick={onConfirm}
              disabled={isLoading}
              className={`flex-1 py-2.5 px-4 rounded-full font-display text-xs font-semibold transition-all cursor-pointer disabled:opacity-50 flex items-center justify-center gap-1.5 ${
                variant === "danger"
                  ? "bg-rose-600 hover:bg-rose-700 text-white"
                  : variant === "warning"
                  ? "bg-[#fde589] hover:bg-[#f8c74a] text-[#0b0b0c]"
                  : variant === "success"
                  ? "bg-[#9efc65] hover:bg-[#b1ff80] text-[#0b0b0c]"
                  : "bg-[var(--color-primary)] text-[var(--color-primary-fg)] hover:opacity-90"
              }`}
            >
              {isLoading ? "Processing..." : confirmText}
            </button>
          </div>
        </div>
      </div>
    </Portal>
  );
}
