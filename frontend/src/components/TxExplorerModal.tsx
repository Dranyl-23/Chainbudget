"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  X,
  ExternalLink,
  Copy,
  CheckCircle2,
  Activity,
  Box,
  Clock,
  ShieldCheck,
  AlertCircle,
  RotateCcw,
} from "lucide-react";
import { fetchTxWithFallback, TxDetails } from "@/lib/rpcProvider";
import { getExplorerTxUrl } from "@/lib/config";
import Portal from "@/components/Portal";

interface TxExplorerModalProps {
  isOpen: boolean;
  onClose: () => void;
  txHash: string;
}

export default function TxExplorerModal({ isOpen, onClose, txHash }: TxExplorerModalProps) {
  const [copied, setCopied] = useState(false);
  const [currentHash, setCurrentHash] = useState<string | null>(null);
  const [txData, setTxData] = useState<TxDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [retryKey, setRetryKey] = useState(0);

  const isScanning = isLoading || (isOpen && Boolean(txHash) && currentHash !== txHash);
  const displayTxData = currentHash === txHash ? txData : null;
  const displayError = currentHash === txHash ? error : null;

  const handleRetry = useCallback(() => {
    setError(null);
    setCurrentHash(null);
    setRetryKey((prev) => prev + 1);
  }, []);

  useEffect(() => {
    if (!isOpen || !txHash) return;

    let isCancelled = false;

    const runFetch = async () => {
      try {
        setIsLoading(true);
        setError(null);

        const data = await fetchTxWithFallback(txHash);

        if (isCancelled) return;

        setTxData(data);
        setError(null);
        setCurrentHash(txHash);
        setIsLoading(false);
      } catch (err: unknown) {
        console.error("Error fetching tx data:", err);
        if (!isCancelled) {
          setError(
            "Public RPC nodes are congested or rate-limited. You can retry with a different node or inspect directly on Polygonscan."
          );
          setCurrentHash(txHash);
          setIsLoading(false);
        }
      }
    };

    void runFetch();

    return () => {
      isCancelled = true;
    };
  }, [isOpen, txHash, retryKey]);

  const handleCopy = () => {
    navigator.clipboard.writeText(txHash);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  if (!isOpen) return null;

  return (
    <Portal>
      <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 ot-modal-backdrop animate-fade-in overflow-y-auto">
        <div className="absolute inset-0" onClick={onClose} aria-hidden="true" />

        <div className="relative w-full max-w-lg max-h-[90vh] overflow-y-auto bg-[#122020] text-white rounded-[28px] p-6 shadow-2xl border border-white/10 my-auto ot-dot-matrix">
          {/* Header */}
          <div className="flex items-center justify-between mb-5">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-[#9efc65] text-[#0b0b0c] flex items-center justify-center shrink-0">
                <Activity className="w-5 h-5" aria-hidden="true" />
              </div>
              <div>
                <h2 className="font-display text-base font-semibold text-white">
                  Blockchain explorer
                </h2>
                <p className="text-[11px] text-[#9efc65] font-mono">Polygon Amoy Testnet</p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-full inline-flex items-center justify-center bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
              aria-label="Close modal"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          {/* Content Area */}
          <div>
            {isScanning ? (
              <div className="flex flex-col items-center justify-center py-10">
                <div className="w-10 h-10 border-2 border-white/20 border-t-[#9efc65] rounded-full animate-spin mb-4" />
                <h3 className="font-display text-sm font-semibold text-white mb-1">
                  Scanning blockchain
                </h3>
                <p className="text-xs text-white/65 font-mono text-center">
                  Fetching live data for {txHash.slice(0, 8)}...{txHash.slice(-8)}
                </p>
              </div>
            ) : displayError ? (
              <div className="py-6 text-center">
                <div className="w-12 h-12 mx-auto rounded-2xl bg-rose-500/20 border border-rose-400/30 flex items-center justify-center mb-3">
                  <AlertCircle className="w-6 h-6 text-rose-300" aria-hidden="true" />
                </div>
                <h3 className="font-display text-sm font-semibold text-rose-300 mb-1">
                  Connection error
                </h3>
                <p className="text-xs text-white/70 mb-5 max-w-sm mx-auto leading-relaxed">
                  {displayError}
                </p>

                <div className="flex flex-col sm:flex-row items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={handleRetry}
                    className="w-full sm:w-auto px-4 py-2 bg-[#9efc65] hover:bg-[#b1ff80] rounded-full text-xs font-display font-semibold text-[#0b0b0c] transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    Try again
                  </button>
                  <a
                    href={getExplorerTxUrl(txHash)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full sm:w-auto px-4 py-2 bg-white/10 hover:bg-white/20 border border-white/15 rounded-full text-xs font-semibold text-white transition-colors inline-flex items-center justify-center gap-1.5"
                  >
                    PolygonScan <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  </a>
                  <button
                    type="button"
                    onClick={onClose}
                    className="w-full sm:w-auto px-4 py-2 bg-transparent hover:bg-white/10 border border-white/15 rounded-full text-xs font-medium text-white/75 transition-colors cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </div>
            ) : displayTxData ? (
              <div className="space-y-3.5">
                {/* Hash & Status Row */}
                <div className="p-4 rounded-2xl bg-[#0b0b0c]/70 border border-white/10">
                  <div className="flex justify-between items-center mb-2">
                    <span className="text-[11px] font-medium text-white/60">Transaction hash</span>
                    <div
                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold capitalize ${
                        displayTxData.status === "success"
                          ? "bg-[#9efc65] text-[#0b0b0c]"
                          : displayTxData.status === "failed"
                          ? "bg-rose-500/20 text-rose-300 border border-rose-400/30"
                          : "bg-[#fde589] text-[#0b0b0c]"
                      }`}
                    >
                      {displayTxData.status === "success" && (
                        <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                      )}
                      {displayTxData.status === "pending" && (
                        <Clock className="w-3 h-3 animate-spin" aria-hidden="true" />
                      )}
                      {displayTxData.status === "failed" && (
                        <AlertCircle className="w-3 h-3" aria-hidden="true" />
                      )}
                      <span>{displayTxData.status}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs text-white/90 break-all">{txHash}</span>
                    <button
                      type="button"
                      onClick={handleCopy}
                      className="p-1.5 rounded-full hover:bg-white/10 text-white/70 hover:text-white transition-colors shrink-0 cursor-pointer"
                      aria-label="Copy transaction hash"
                    >
                      {copied ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#9efc65]" aria-hidden="true" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                {displayTxData.status !== "pending" && (
                  <>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="p-3.5 rounded-2xl bg-white/6 border border-white/10">
                        <div className="flex items-center gap-1.5 mb-1">
                          <Box className="w-3.5 h-3.5 text-[#9efc65]" aria-hidden="true" />
                          <span className="text-[11px] text-white/60">Block</span>
                        </div>
                        <span className="text-sm font-semibold text-white font-mono">
                          {displayTxData.blockNumber}
                        </span>
                      </div>
                      <div className="p-3.5 rounded-2xl bg-white/6 border border-white/10">
                        <div className="flex items-center gap-1.5 mb-1">
                          <Clock className="w-3.5 h-3.5 text-[#fde589]" aria-hidden="true" />
                          <span className="text-[11px] text-white/60">Timestamp</span>
                        </div>
                        <span className="text-xs text-white/90 leading-tight">
                          {displayTxData.timestamp}
                        </span>
                      </div>
                    </div>

                    <div className="space-y-2.5 p-4 rounded-2xl bg-white/6 border border-white/10 text-xs">
                      <div className="flex justify-between items-center pb-2.5 border-b border-white/10">
                        <span className="text-white/60">Gas fee</span>
                        <span className="font-mono text-[#9efc65] font-semibold">
                          {(displayTxData.gasFee || "0.000000").replace(/\s*POL$/i, "")} POL
                        </span>
                      </div>
                      <div className="flex justify-between items-center pb-2.5 border-b border-white/10">
                        <span className="text-white/60">From</span>
                        <span className="font-mono text-white/90">
                          {displayTxData.from
                            ? `${displayTxData.from.slice(0, 6)}...${displayTxData.from.slice(-4)}`
                            : "—"}
                        </span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-white/60">To</span>
                        <span className="font-mono text-white/90">
                          {displayTxData.to
                            ? `${displayTxData.to.slice(0, 6)}...${displayTxData.to.slice(-4)}`
                            : "—"}
                        </span>
                      </div>
                    </div>
                  </>
                )}

                <div className="pt-2">
                  <a
                    href={getExplorerTxUrl(txHash)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="ot-pill-btn ot-pill-lime-glow w-full py-3 px-5 text-xs font-display font-bold"
                  >
                    <span>View on PolygonScan (Amoy)</span>
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  </a>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </Portal>
  );
}
