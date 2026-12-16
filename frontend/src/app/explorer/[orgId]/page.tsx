"use client";

import React, { useState, useEffect } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  ShieldCheck,
  Activity,
  Link as LinkIcon,
  AlertTriangle,
  ExternalLink,
  Lock,
} from "lucide-react";
import api from "@/lib/api";
import { ethers } from "ethers";
import { fetchAmoyBalance } from "@/lib/rpcProvider";
import { BACKEND_URL, getExplorerAddressUrl, getExplorerTxUrl } from "@/lib/config";
import PublicNavbar from "@/components/PublicNavbar";
import PublicFooter from "@/components/PublicFooter";
import { OvertakeLink } from "@/components/ui/OvertakePrimitives";

interface Organization {
  _id: string;
  name: string;
  legalName?: string;
  registrationNumber?: string;
  yearEstablished?: number;
  type: string;
  description: string;
  logoUrl?: string;
  contractAddress: string;
  transparencyScore: number;
  isPrivate?: boolean;
  verification?: {
    status: "legacy_unverified" | "pending" | "verified" | "revoked";
    tier?: string;
    verifiedAt?: string;
    dossierHash?: string;
    attestationTxHash?: string;
  };
}

function DetailOrgLogo({ logoUrl, name }: { logoUrl?: string; name?: string }) {
  const [error, setError] = useState(false);

  let src = "/2D-Chainbudget.png";
  if (logoUrl && !error) {
    if (logoUrl.startsWith("http") || logoUrl.startsWith("data:")) {
      src = logoUrl;
    } else if (logoUrl.startsWith("/")) {
      src = `${BACKEND_URL}${logoUrl}`;
    } else {
      src = `${BACKEND_URL}/${logoUrl}`;
    }
  }

  const initial = (name || "O").trim().charAt(0).toUpperCase();

  if (error || !logoUrl) {
    return (
      <div className="w-full h-full bg-[#122020] text-[#9efc65] flex items-center justify-center font-display font-bold text-2xl rounded-2xl">
        <span>{initial}</span>
      </div>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={name || "Organization"}
      onError={() => setError(true)}
      className="w-full h-full object-contain p-1.5 rounded-2xl"
    />
  );
}

interface Transaction {
  _id: string;
  amount: number;
  type: "income" | "expense";
  description: string;
  category: string;
  createdAt: string;
  blockchainTxHash: string;
}

interface Budget {
  _id: string;
  name: string;
  allocated: number;
  spent: number;
}

export default function PublicDashboardPage() {
  const params = useParams();
  const orgId = params.orgId as string;

  const [org, setOrg] = useState<Organization | null>(null);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [balance, setBalance] = useState<string>("0.0000");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!orgId) return;

    const fetchDashboard = async () => {
      try {
        const orgRes = await api.get(`/public/organizations/${orgId}`);
        const orgData = orgRes.data;
        setOrg(orgData);

        if (orgData.contractAddress) {
          try {
            const balanceWei = await fetchAmoyBalance(orgData.contractAddress);
            const balancePol = ethers.formatEther(balanceWei);
            setBalance(parseFloat(balancePol).toFixed(4));
          } catch (ethErr) {
            console.error("Failed to fetch balance", ethErr);
          }
        }

        if (!orgData.isPrivate) {
          const [txsRes, budgetRes] = await Promise.all([
            api.get(`/public/organizations/${orgId}/transactions`),
            api.get(`/public/organizations/${orgId}/budget`),
          ]);
          setTransactions(txsRes.data || []);
          setBudgets(budgetRes.data || []);
        } else {
          setTransactions([]);
          setBudgets([]);
        }
      } catch (err) {
        console.error(err);
        setError("Failed to load organization data. It may be inactive or private.");
      } finally {
        setLoading(false);
      }
    };

    fetchDashboard();
  }, [orgId]);

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col bg-[var(--color-bg)]">
        <PublicNavbar />
        <div className="flex-1 flex items-center justify-center">
          <div className="w-9 h-9 border-2 border-[var(--color-border-strong)] border-t-[var(--color-text)] rounded-full animate-spin" />
        </div>
      </div>
    );
  }

  if (error || !org) {
    return (
      <div className="min-h-screen flex flex-col bg-[var(--color-bg)] text-[var(--color-text)]">
        <PublicNavbar />
        <div className="flex-1 flex flex-col items-center justify-center text-center p-6">
          <div className="w-14 h-14 rounded-full bg-rose-500/12 text-rose-600 dark:text-rose-400 flex items-center justify-center mb-4">
            <AlertTriangle className="w-6 h-6" aria-hidden="true" />
          </div>
          <h1 className="font-display text-2xl font-semibold mb-2">Organization not found</h1>
          <p className="text-sm text-[var(--color-text-muted)] mb-6 max-w-sm">{error}</p>
          <OvertakeLink href="/explorer" variant="primary" size="md">
            Back to Explorer
          </OvertakeLink>
        </div>
      </div>
    );
  }

  const totalAllocated = budgets.reduce((acc, b) => acc + b.allocated, 0);
  const totalSpent = budgets.reduce((acc, b) => acc + b.spent, 0);
  const totalBudgetPercentage =
    totalAllocated > 0 ? Math.min(100, Math.round((totalSpent / totalAllocated) * 100)) : 0;

  return (
    <div className="min-h-screen flex flex-col bg-[var(--color-bg)] text-[var(--color-text)] overflow-x-clip">
      <PublicNavbar />

      <main className="flex-1 max-w-[1920px] mx-auto w-full px-3 sm:px-5 lg:px-6 py-6 sm:py-8 space-y-6">
        {/* Back Breadcrumb */}
        <div>
          <Link
            href="/explorer"
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-[var(--color-surface)] border border-[var(--color-border)] text-xs font-medium text-[var(--color-text-muted)] hover:text-[var(--color-text)] transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Back to Public Explorer</span>
          </Link>
        </div>

        {/* Organization Header Shell */}
        <section className="ot-section-shell p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="flex items-start sm:items-center gap-4 sm:gap-5">
            <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-[var(--color-surface-card)] border border-[var(--color-border)] shrink-0 overflow-hidden shadow-xs">
              <DetailOrgLogo logoUrl={org.logoUrl} name={org.name} />
            </div>
            <div>
              <div className="flex items-center gap-2 mb-2 flex-wrap">
                <span className="px-3 py-1 rounded-full bg-[var(--color-surface-card)] border border-[var(--color-border)] text-xs font-medium capitalize text-[var(--color-text)]">
                  {org.type ? org.type.replace("_", " ") : "Organization"}
                </span>
                {org.verification?.status === "verified" ? (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#122020] text-[#9efc65] text-xs font-semibold">
                    <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    Verified ({org.verification.tier === "light" ? "Light" : "Standard"})
                  </span>
                ) : org.verification?.status === "revoked" ? (
                  <span className="px-3 py-1 rounded-full bg-rose-500/15 text-rose-700 dark:text-rose-300 text-xs font-semibold">
                    Verification revoked
                  </span>
                ) : null}
                {org.contractAddress && (
                  <a
                    href={getExplorerAddressUrl(org.contractAddress)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[var(--color-surface-card)] border border-[var(--color-border)] text-xs font-mono text-[var(--color-text-muted)] hover:text-[var(--color-text)] transition-colors"
                  >
                    <LinkIcon className="w-3 h-3" aria-hidden="true" /> Polygon Amoy
                  </a>
                )}
              </div>
              <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-[-0.025em] text-[var(--color-text)]">
                {org.name || "Unknown Organization"}
              </h1>
              <p className="text-sm text-[var(--color-text-muted)] max-w-2xl mt-1 leading-relaxed">
                {org.description || "Public verified organization ledger anchored on Polygon."}
              </p>
            </div>
          </div>

          {/* Warm Butter-Yellow Overtake Score Bento Tile */}
          <div className="rounded-[22px] bg-[#fde589] text-[#0b0b0c] px-6 py-4 flex flex-col items-center justify-center min-w-[160px] text-center border border-[#0b0b0c]/10 shrink-0">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#0b0b0c]/75">
              Transparency Score
            </span>
            <div className="font-display text-4xl font-bold tabular-nums mt-0.5">
              {org.transparencyScore || 0}%
            </div>
          </div>
        </section>

        {/* On-Chain Attestation Banner */}
        {org.verification?.status === "verified" && (
          <div className="rounded-[22px] bg-[#122020] text-white border border-white/10 p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-full bg-[#9efc65]/15 border border-[#9efc65]/30 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5 text-[#9efc65]" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="font-display font-semibold text-sm text-white">
                  On-chain legitimacy attestation ({org.verification.tier === "light" ? "Light Tier" : "Standard Tier"})
                </p>
                <p className="text-xs text-white/65 font-mono truncate">
                  Dossier Keccak-256: {org.verification.dossierHash || "Off-chain verified"}
                </p>
              </div>
            </div>
            {org.verification.attestationTxHash && (
              <OvertakeLink
                href={getExplorerTxUrl(org.verification.attestationTxHash)}
                external
                variant="light"
                size="sm"
              >
                PolygonScan proof
              </OvertakeLink>
            )}
          </div>
        )}

        {org.isPrivate ? (
          <div className="ot-section-shell p-10 sm:p-14 text-center flex flex-col items-center">
            <div className="w-14 h-14 rounded-full bg-[#122020] text-[#9efc65] flex items-center justify-center mb-4">
              <Lock className="w-6 h-6" aria-hidden="true" />
            </div>
            <h2 className="font-display text-2xl font-semibold text-[var(--color-text)]">
              Private institutional ledger
            </h2>
            <p className="text-sm text-[var(--color-text-muted)] max-w-md mt-2 leading-relaxed mb-6">
              This organization restricts public visibility. Authenticated active members can inspect treasury balances and transactions inside the workspace.
            </p>
            <OvertakeLink href="/dashboard" variant="primary" size="md">
              Go to member dashboard
            </OvertakeLink>
          </div>
        ) : (
          <>
            {/* Overview Stats Bento */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              {/* Dark Forest Live Balance Card */}
              <div className="ot-anchor-dark ot-dot-matrix p-6 flex flex-col justify-between min-h-[200px]">
                <div>
                  <div className="flex items-center justify-between mb-4">
                    <span className="px-3 py-1 rounded-full bg-white/10 text-xs font-medium text-white/85">
                      Treasury vault balance
                    </span>
                    <Activity className="w-4 h-4 text-[#9efc65]" aria-hidden="true" />
                  </div>
                  <div className="flex items-baseline gap-2">
                    <span className="font-display text-4xl font-semibold text-[#9efc65] tabular-nums">
                      {balance || "0.0000"}
                    </span>
                    <span className="text-sm font-mono font-semibold text-white/75">POL</span>
                  </div>
                </div>

                <div className="pt-4 border-t border-white/10 mt-4 text-xs font-mono text-white/65 flex items-center justify-between gap-2">
                  {org.contractAddress ? (
                    <>
                      <span>
                        {org.contractAddress.slice(0, 8)}...{org.contractAddress.slice(-6)}
                      </span>
                      <a
                        href={getExplorerAddressUrl(org.contractAddress)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-white hover:text-[#9efc65] inline-flex items-center gap-1 transition-colors"
                      >
                        PolygonScan <ExternalLink className="w-3 h-3" aria-hidden="true" />
                      </a>
                    </>
                  ) : (
                    <a
                      href={getExplorerAddressUrl()}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-white hover:text-[#9efc65] underline"
                    >
                      View Master Vault on PolygonScan
                    </a>
                  )}
                </div>
              </div>

              {/* Budget Utilization Card */}
              <div className="lg:col-span-2 ot-card p-6 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
                    <h2 className="font-display text-lg font-semibold text-[var(--color-text)]">
                      Budget allocation utilization
                    </h2>
                    <span className="px-3 py-1 rounded-full bg-[var(--color-surface)] text-xs font-mono font-semibold text-[var(--color-text)]">
                      Cap: ₱{(totalAllocated || 0).toLocaleString()}
                    </span>
                  </div>

                  <div className="space-y-2 mb-5">
                    <div className="flex justify-between text-xs font-mono">
                      <span className="text-[var(--color-text-muted)]">
                        Disbursed: ₱{(totalSpent || 0).toLocaleString()}
                      </span>
                      <span className="font-bold text-[var(--color-text)]">
                        {totalBudgetPercentage}%
                      </span>
                    </div>
                    <div className="w-full bg-[var(--color-surface)] rounded-full h-2.5 overflow-hidden">
                      <div
                        className="bg-[#0b0b0c] dark:bg-[#9efc65] h-full rounded-full transition-all duration-300"
                        style={{ width: `${totalBudgetPercentage}%` }}
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-4 border-t border-[var(--color-border)]">
                  {(budgets || []).slice(0, 4).map((b) => (
                    <div
                      key={b._id}
                      className="rounded-2xl bg-[var(--color-surface)] p-3 border border-[var(--color-border)]"
                    >
                      <p
                        className="text-[11px] font-medium text-[var(--color-text-muted)] truncate"
                        title={b.name || "Budget"}
                      >
                        {b.name || "Budget"}
                      </p>
                      <p className="font-mono text-sm font-semibold text-[var(--color-text)] mt-0.5 tabular-nums">
                        ₱{(b.spent || 0).toLocaleString()}
                      </p>
                    </div>
                  ))}
                  {(!budgets || budgets.length === 0) && (
                    <div className="col-span-full text-center text-xs text-[var(--color-text-muted)] py-2">
                      No public budget line items registered.
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Verified Public Ledger Table */}
            <div className="ot-card overflow-hidden">
              <div className="px-6 py-4 border-b border-[var(--color-border)] flex items-center justify-between gap-4">
                <div>
                  <h2 className="font-display text-lg font-semibold text-[var(--color-text)]">
                    Verified public ledger
                  </h2>
                  <p className="text-xs text-[var(--color-text-muted)]">
                    Immutable cryptographic record of disbursements and inflows
                  </p>
                </div>
                <span className="px-3 py-1 rounded-full bg-[var(--color-surface)] font-mono text-xs font-semibold text-[var(--color-text)]">
                  {transactions.length} entries
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text-muted)] text-xs font-medium">
                      <th className="py-3 px-6">Date</th>
                      <th className="py-3 px-4">Description</th>
                      <th className="py-3 px-4">Category</th>
                      <th className="py-3 px-4 text-right">Amount</th>
                      <th className="py-3 px-6 text-center">Proof</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-border)]">
                    {!transactions || transactions.length === 0 ? (
                      <tr>
                        <td
                          colSpan={5}
                          className="py-12 text-center text-sm text-[var(--color-text-muted)]"
                        >
                          No verified on-chain transactions recorded yet.
                        </td>
                      </tr>
                    ) : (
                      transactions.map((tx) => (
                        <tr
                          key={tx._id}
                          className="hover:bg-[var(--color-surface)]/60 transition-colors"
                        >
                          <td className="py-3.5 px-6 text-xs text-[var(--color-text-muted)] font-mono whitespace-nowrap">
                            {tx.createdAt
                              ? new Date(tx.createdAt).toLocaleDateString()
                              : "Unknown"}
                          </td>
                          <td className="py-3.5 px-4 font-medium text-[var(--color-text)]">
                            {tx.description || "No description"}
                          </td>
                          <td className="py-3.5 px-4">
                            <span className="px-2.5 py-1 rounded-full bg-[var(--color-surface)] text-xs font-medium text-[var(--color-text-muted)]">
                              {tx.category || "General"}
                            </span>
                          </td>
                          <td
                            className={`py-3.5 px-4 text-right font-mono font-semibold whitespace-nowrap tabular-nums ${
                              tx.type === "income"
                                ? "text-[#15803d] dark:text-[#9efc65]"
                                : "text-[var(--color-text)]"
                            }`}
                          >
                            {tx.type === "income" ? "+" : "-"}₱{(tx.amount || 0).toLocaleString()}
                          </td>
                          <td className="py-3.5 px-6 text-center">
                            {tx.blockchainTxHash ? (
                              <a
                                href={getExplorerTxUrl(tx.blockchainTxHash)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#122020] text-[#9efc65] hover:opacity-90 transition-opacity text-xs font-mono font-semibold"
                                title="Verify on PolygonScan"
                              >
                                <span>Verify</span>
                                <ExternalLink className="w-3 h-3" aria-hidden="true" />
                              </a>
                            ) : (
                              <span className="text-[var(--color-text-subtle)]">—</span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </main>

      <PublicFooter showHeroCta={false} />
    </div>
  );
}
