"use client";

import { useState, useEffect } from "react";
import { Search, ShieldCheck, ExternalLink, Calendar, Building, Activity } from "lucide-react";
import axios from "axios";
import api from "@/lib/api";
import toast from "react-hot-toast";
import { getExplorerTxUrl } from "@/lib/config";
import PublicNavbar from "@/components/PublicNavbar";
import PublicFooter from "@/components/PublicFooter";
import { EyebrowPill, OvertakeButton, OvertakeLink } from "@/components/ui/OvertakePrimitives";
import { GsapReveal } from "@/components/ui/GsapMotion";

interface PublicTx {
  txHash: string;
  amount: number;
  description: string;
  category: string;
  status: string;
  organization: string;
  date: string;
}

interface OverviewStats {
  totalVerified?: number;
  totalVolume?: number;
  activeOrganizations?: number;
  [key: string]: unknown;
}

interface OverviewData {
  stats: OverviewStats;
  recent: PublicTx[];
}

export default function VerifyPage() {
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<PublicTx | null>(null);
  const [overviewData, setOverviewData] = useState<OverviewData | null>(null);

  useEffect(() => {
    const fetchOverview = async () => {
      try {
        const res = await api.get("/transactions/public-overview");
        setOverviewData(res.data);
      } catch (error) {
        console.error("Failed to fetch overview", error);
      }
    };
    fetchOverview();
  }, []);

  const handleSearch = async (e?: React.FormEvent, directQuery?: string) => {
    if (e) e.preventDefault();
    const q = directQuery || query.trim();
    if (!q) return;

    setQuery(q);
    setLoading(true);
    setResult(null);
    try {
      const res = await api.get(`/transactions/public/${encodeURIComponent(q)}`);
      setResult(res.data);
    } catch (err: unknown) {
      if (axios.isAxiosError(err) && err.response?.status === 404) {
        toast.error("Transaction not found on ChainBudget.");
      } else {
        toast.error("An error occurred while verifying the transaction.");
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[var(--color-bg)] text-[var(--color-text)] overflow-x-clip">
      <PublicNavbar />

      <main className="flex-1 px-3 sm:px-5 lg:px-6 pt-3 sm:pt-4 pb-8 max-w-[1920px] mx-auto w-full flex flex-col justify-center">
        <GsapReveal immediate y={20}>
          <div className="ot-section-shell ot-grid-lines px-5 sm:px-10 py-12 sm:py-16">
          <div className="max-w-2xl mx-auto">
            <div className="text-center mb-8">
              <EyebrowPill variant="surface">Cryptographic verification</EyebrowPill>
              <h1 className="mt-5 font-display text-3xl sm:text-5xl font-semibold tracking-[-0.03em] text-[var(--color-text)]">
                Verify any transaction.
              </h1>
              <p className="mt-3 text-sm sm:text-base text-[var(--color-text-muted)] max-w-lg mx-auto leading-relaxed">
                Enter a ChainBudget receipt reference or Polygon transaction hash to confirm its authenticity directly against the ledger.
              </p>
            </div>

            <form
              onSubmit={handleSearch}
              className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 bg-[var(--color-surface-card)] border border-[var(--color-border)] p-2 rounded-[26px] sm:rounded-full shadow-xs"
            >
              <div className="relative flex-1 flex items-center">
                <Search
                  className="absolute left-4 text-[var(--color-text-muted)] w-4 h-4 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  aria-label="Receipt number or Polygon transaction hash"
                  placeholder="e.g. 0xabc123... or CB-12345"
                  className="w-full pl-11 pr-4 py-2.5 bg-transparent text-[var(--color-text)] placeholder:text-[var(--color-text-subtle)] focus:outline-none text-sm font-mono"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
              <OvertakeButton
                type="submit"
                disabled={loading || !query.trim()}
                variant="primary"
                size="md"
              >
                {loading ? "Scanning..." : "Verify proof"}
              </OvertakeButton>
            </form>

            {overviewData && overviewData.recent.length > 0 && !result && (
              <div className="text-center mt-4">
                <button
                  type="button"
                  onClick={() => handleSearch(undefined, overviewData.recent[0].txHash)}
                  className="text-xs font-medium text-[var(--color-text-muted)] hover:text-[var(--color-text)] underline underline-offset-4 transition-colors cursor-pointer"
                >
                  Try recent sample: {overviewData.recent[0].txHash.slice(0, 12)}...
                </button>
              </div>
            )}

            {loading && (
              <div className="mt-8 rounded-[24px] bg-[var(--color-surface-card)] border border-[var(--color-border)] p-10 text-center">
                <div className="w-8 h-8 border-2 border-[var(--color-border-strong)] border-t-[var(--color-text)] rounded-full animate-spin mx-auto mb-3" />
                <p className="text-sm text-[var(--color-text-muted)]">
                  Scanning Polygon Amoy and ChainBudget ledger...
                </p>
              </div>
            )}

            {result && (
              <GsapReveal immediate y={16} scale={0.98}>
                <div className="mt-8 rounded-[26px] bg-[#122020] text-white border border-white/10 p-6 sm:p-8 shadow-xl">
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-5 mb-5">
                  <div>
                    <span className="text-xs text-white/60 block mb-1.5">Verification status</span>
                    <span className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-[#9efc65] text-[#0b0b0c] text-xs font-display font-bold">
                      <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                      {result.status || "Verified on-chain"}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-xs text-white/60 block mb-1">Disbursed amount</span>
                    <span className="font-display text-3xl sm:text-4xl font-semibold text-[#9efc65] tabular-nums">
                      ₱{result.amount.toLocaleString()}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
                  <div className="rounded-2xl bg-white/6 border border-white/10 p-4">
                    <div className="flex items-center gap-1.5 text-white/60 text-xs mb-1">
                      <Building className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Organization</span>
                    </div>
                    <p className="font-display font-semibold text-base text-white truncate">
                      {result.organization}
                    </p>
                  </div>

                  <div className="rounded-2xl bg-white/6 border border-white/10 p-4">
                    <div className="flex items-center gap-1.5 text-white/60 text-xs mb-1">
                      <Calendar className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Anchored date</span>
                    </div>
                    <p className="font-display font-semibold text-base text-white">
                      {result.date
                        ? new Date(result.date).toLocaleDateString(undefined, {
                            year: "numeric",
                            month: "short",
                            day: "numeric",
                          })
                        : "N/A"}
                    </p>
                  </div>

                  <div className="rounded-2xl bg-white/6 border border-white/10 p-4 sm:col-span-2">
                    <div className="flex items-center gap-1.5 text-white/60 text-xs mb-1">
                      <Activity className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Description &amp; category</span>
                    </div>
                    <p className="font-medium text-sm text-white">{result.description}</p>
                    <span className="inline-block mt-2 px-2.5 py-0.5 rounded-full bg-[#ffbcfc] text-[#0b0b0c] text-xs font-semibold">
                      {result.category}
                    </span>
                  </div>
                </div>

                {result.txHash && (
                  <div className="rounded-2xl bg-[#0b0b0c] border border-white/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[11px] text-white/50 mb-1">Polygon transaction hash</p>
                      <p className="font-mono text-xs text-white/85 truncate">{result.txHash}</p>
                    </div>
                    <OvertakeLink
                      href={getExplorerTxUrl(result.txHash)}
                      external
                      variant="light"
                      size="sm"
                      icon={<ExternalLink className="w-3.5 h-3.5" />}
                    >
                      PolygonScan
                    </OvertakeLink>
                  </div>
                )}
                </div>
              </GsapReveal>
            )}
          </div>
          </div>
        </GsapReveal>
      </main>

      <PublicFooter showHeroCta={false} />
    </div>
  );
}
