"use client";

import React, { useState, useEffect, useCallback } from "react";
import { useAuth } from "@/context/AuthContext";
import {
  Box,
  Save,
  Activity,
  ShieldAlert,
  Link as LinkIcon,
  RefreshCw,
  Layers,
  ExternalLink,
  Coins,
} from "lucide-react";
import api from "@/lib/api";
import toast from "react-hot-toast";
import { ethers } from "ethers";
import { fetchAmoyBalance } from "@/lib/rpcProvider";
import { getExplorerAddressUrl } from "@/lib/config";
import { getErrorMessage } from "@/lib/utils";
import EmblemRebrandSection from "@/components/EmblemRebrandSection";

interface UserOrgRef {
  _id?: string;
  name?: string;
}

interface UserMembership {
  organization?: string | UserOrgRef;
  roleLevel: number;
  roleLabel?: string;
  isActive?: boolean;
}

interface OrganizationSettings {
  _id?: string;
  name?: string;
  type?: string;
  logoUrl?: string;
  contractAddress?: string;
  requiredApprovals?: number;
  highValueThreshold?: number;
}

interface TreasuryFormData {
  contractAddress: string;
  requiredApprovals: number;
  highValueThreshold: number;
}

function getOrgId(org?: string | UserOrgRef): string | undefined {
  if (!org) return undefined;
  return typeof org === "string" ? org : org._id;
}

export default function TreasuryPage() {
  const { user, activeOrgId } = useAuth();

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [balance, setBalance] = useState<string>("0.0000");
  const [isFetchingBalance, setIsFetchingBalance] = useState(false);
  const [orgDetails, setOrgDetails] = useState<OrganizationSettings | null>(null);

  const [formData, setFormData] = useState<TreasuryFormData>({
    contractAddress: "",
    requiredApprovals: 2,
    highValueThreshold: 10000,
  });

  const memberships = (user?.memberships || []) as UserMembership[];
  const userMembership = memberships.find((m) => getOrgId(m.organization) === activeOrgId);
  const roleLevel = user?.isSuperAdmin ? 1 : userMembership?.roleLevel || 4;

  const fetchBalance = useCallback(async (address: string) => {
    if (!address || !ethers.isAddress(address)) return;
    try {
      setIsFetchingBalance(true);
      const rawBalance = await fetchAmoyBalance(address);
      const formatted = ethers.formatEther(rawBalance);
      setBalance(parseFloat(formatted).toFixed(4));
    } catch (err: unknown) {
      console.warn("Failed to fetch contract balance:", err);
      setBalance("0.0000");
    } finally {
      setIsFetchingBalance(false);
    }
  }, []);

  useEffect(() => {
    let isCancelled = false;

    const loadOrgSettings = async () => {
      if (!activeOrgId) return;
      try {
        setLoading(true);
        const res = await api.get<OrganizationSettings>(`/organizations/${activeOrgId}`);
        if (!isCancelled) {
          const settings = res.data;
          setOrgDetails(settings);
          const contractAddress = settings.contractAddress || "";
          setFormData({
            contractAddress,
            requiredApprovals: settings.requiredApprovals || 2,
            highValueThreshold: settings.highValueThreshold || 10000,
          });
          if (contractAddress) {
            void fetchBalance(contractAddress);
          }
        }
      } catch (err: unknown) {
        if (!isCancelled) {
          toast.error(getErrorMessage(err, "Failed to load treasury settings."));
        }
      } finally {
        if (!isCancelled) {
          setLoading(false);
        }
      }
    };

    void loadOrgSettings();

    return () => {
      isCancelled = true;
    };
  }, [activeOrgId, fetchBalance]);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (roleLevel > 1) {
      toast.error("Only Level 1 Executives can update Treasury settings.");
      return;
    }

    setSaving(true);
    try {
      await api.patch(`/organizations/${activeOrgId}`, formData);
      toast.success("Treasury settings updated successfully!");
      if (formData.contractAddress) {
        void fetchBalance(formData.contractAddress);
      }
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, "Failed to update settings."));
    } finally {
      setSaving(false);
    }
  };

  if (roleLevel > 1) {
    return (
      <div className="p-8 text-center animate-fade-in flex flex-col items-center justify-center min-h-[50vh]">
        <div className="ot-card p-8 max-w-md w-full">
          <div className="w-12 h-12 rounded-2xl bg-[#fde589] text-[#0b0b0c] flex items-center justify-center mx-auto mb-4">
            <ShieldAlert className="w-6 h-6" aria-hidden="true" />
          </div>
          <h2 className="font-display text-lg font-semibold text-[var(--color-text)] mb-1.5">
            Executive access required
          </h2>
          <p className="text-sm text-[var(--color-text-muted)] leading-relaxed">
            Only Level 1 Executive Admins have cryptographic authority to modify Treasury contracts and multi-sig security thresholds.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="pb-16 animate-fade-in space-y-6">
      {/* ── Page Header ── */}
      <div>
        <div className="flex items-center gap-2 mb-1.5 flex-wrap">
          <span className="text-[11px] font-mono font-semibold text-[#9efc65] bg-[#122020] px-2.5 py-0.5 rounded-full">
            Level 1 Executive
          </span>
          <span className="text-xs font-mono text-[var(--color-text-muted)]">
            Polygon Amoy Testnet
          </span>
        </div>
        <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-[-0.03em] text-[var(--color-text)]">
          Treasury &amp; smart contract
        </h1>
        <p className="text-xs sm:text-sm text-[var(--color-text-muted)] mt-1 max-w-2xl">
          Configure your organization&apos;s on-chain treasury contract address and multi-sig cryptographic approval parameters.
        </p>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-24">
          <div className="w-7 h-7 rounded-full border-2 border-[var(--color-primary)] border-t-transparent animate-spin" />
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Left Column: Form & Emblem Rebrand */}
          <div className="lg:col-span-2 space-y-5">
            <div className="ot-card p-6">
              <div className="flex items-center gap-3 mb-5 pb-4 border-b border-[var(--color-border)]">
                <div className="w-10 h-10 rounded-2xl bg-[#122020] text-[#9efc65] flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-5 h-5" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="font-display text-base font-semibold text-[var(--color-text)]">
                    Multi-sig &amp; treasury parameters
                  </h2>
                  <p className="text-xs text-[var(--color-text-muted)]">
                    Define required quorum and trigger amounts for multi-sig execution
                  </p>
                </div>
              </div>

              <form onSubmit={handleSubmit} className="space-y-5">
                <div>
                  <label
                    htmlFor="treasury-contract"
                    className="block text-xs font-semibold text-[var(--color-text)] mb-1.5"
                  >
                    Treasury smart contract address
                  </label>
                  <div className="relative">
                    <LinkIcon
                      className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--color-text-muted)] pointer-events-none"
                      aria-hidden="true"
                    />
                    <input
                      id="treasury-contract"
                      type="text"
                      className="ot-input pl-11 font-mono text-xs"
                      placeholder="0x..."
                      value={formData.contractAddress}
                      onChange={(e) =>
                        setFormData({ ...formData, contractAddress: e.target.value })
                      }
                    />
                  </div>
                  <p className="text-[11px] text-[var(--color-text-muted)] mt-1.5">
                    The verified Polygon smart contract address representing your organization&apos;s decentralized safe.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="treasury-threshold"
                      className="block text-xs font-semibold text-[var(--color-text)] mb-1.5"
                    >
                      High-value threshold (PHP)
                    </label>
                    <div className="relative">
                      <span
                        className="absolute left-4 top-1/2 -translate-y-1/2 text-[var(--color-text-muted)] text-xs font-bold pointer-events-none"
                        aria-hidden="true"
                      >
                        ₱
                      </span>
                      <input
                        id="treasury-threshold"
                        type="number"
                        min="0"
                        className="ot-input pl-9 font-mono"
                        value={formData.highValueThreshold}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            highValueThreshold: Number(e.target.value),
                          })
                        }
                        required
                      />
                    </div>
                    <p className="text-[11px] text-[var(--color-text-muted)] mt-1.5">
                      Transactions strictly at or above this value trigger mandatory multi-sig sign-offs.
                    </p>
                  </div>

                  <div>
                    <label
                      htmlFor="treasury-quorum"
                      className="block text-xs font-semibold text-[var(--color-text)] mb-1.5"
                    >
                      Required signatures quorum
                    </label>
                    <div className="relative">
                      <Layers
                        className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--color-text-muted)] pointer-events-none"
                        aria-hidden="true"
                      />
                      <input
                        id="treasury-quorum"
                        type="number"
                        min="1"
                        max="10"
                        className="ot-input pl-11 font-mono"
                        value={formData.requiredApprovals}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            requiredApprovals: Number(e.target.value),
                          })
                        }
                        required
                      />
                    </div>
                    <p className="text-[11px] text-[var(--color-text-muted)] mt-1.5">
                      Total distinct executive cryptographic votes needed before release on Polygon.
                    </p>
                  </div>
                </div>

                <div className="pt-4 border-t border-[var(--color-border)] flex justify-end">
                  <button type="submit" disabled={saving} className="ot-btn-primary">
                    {saving ? (
                      <span className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" />
                    ) : (
                      <Save className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>{saving ? "Saving..." : "Save parameters"}</span>
                  </button>
                </div>
              </form>
            </div>

            {orgDetails && (
              <EmblemRebrandSection
                orgId={activeOrgId}
                orgDetails={orgDetails}
                badgeLabel="Level 1 Tool"
                onSuccess={(newLogo) => {
                  setOrgDetails((prev) => (prev ? { ...prev, logoUrl: newLogo } : null));
                }}
              />
            )}
          </div>

          {/* Right Column: Dark Forest Live Balance Widget */}
          <div className="space-y-5">
            <div className="ot-anchor-dark ot-dot-matrix p-6 flex flex-col justify-between h-full min-h-[300px]">
              <div>
                <div className="flex items-center justify-between mb-6 pb-4 border-b border-white/10">
                  <div className="flex items-center gap-2">
                    <Activity className="w-4 h-4 text-[#9efc65]" aria-hidden="true" />
                    <h2 className="font-display text-sm font-semibold text-white">
                      On-chain safe balance
                    </h2>
                  </div>
                  {formData.contractAddress && (
                    <button
                      type="button"
                      onClick={() => fetchBalance(formData.contractAddress)}
                      disabled={isFetchingBalance}
                      aria-label="Refresh on-chain balance"
                      className="w-8 h-8 rounded-full inline-flex items-center justify-center bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer disabled:opacity-50"
                      title="Refresh balance"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${isFetchingBalance ? "animate-spin text-[#9efc65]" : ""}`}
                        aria-hidden="true"
                      />
                    </button>
                  )}
                </div>

                <div className="py-6 text-center">
                  {!formData.contractAddress ? (
                    <div className="py-4">
                      <Box className="w-9 h-9 mx-auto mb-2.5 text-white/35" aria-hidden="true" />
                      <p className="font-display text-sm font-semibold text-white">
                        No contract linked
                      </p>
                      <p className="text-xs text-white/60 mt-1 max-w-xs mx-auto leading-relaxed">
                        Link a contract address in the form to observe live Polygon Amoy vault balances.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="flex items-baseline justify-center gap-2">
                        <span className="font-display text-4xl sm:text-5xl font-semibold text-[#9efc65] font-mono tracking-[-0.03em] tabular-nums">
                          {balance}
                        </span>
                        <span className="text-sm font-semibold text-white/75 font-mono">POL</span>
                      </div>

                      <div className="flex items-center justify-center gap-2 pt-2 flex-wrap">
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/10 text-[11px] text-white font-mono">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#9efc65]" aria-hidden="true" />
                          Polygon Amoy
                        </span>

                        <a
                          href={getExplorerAddressUrl(formData.contractAddress)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#9efc65] text-[#0b0b0c] text-[11px] font-display font-bold hover:bg-[#b1ff80] transition-colors"
                        >
                          <span>PolygonScan</span>
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="pt-4 border-t border-white/10 text-center">
                <div className="flex items-center justify-center gap-1.5 text-xs text-white/60">
                  <Coins className="w-3.5 h-3.5 text-[#9efc65]" aria-hidden="true" />
                  <span>Real-time provider queried via ethers.js</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
