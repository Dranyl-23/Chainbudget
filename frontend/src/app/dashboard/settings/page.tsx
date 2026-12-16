"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useAuth } from "@/context/AuthContext";
import Image from "next/image";
import { ethers } from "ethers";
import { fetchAmoyBalance } from "@/lib/rpcProvider";
import api from "@/lib/api";
import { getExplorerAddressUrl, getExplorerTxUrl, resolveMediaUrl } from "@/lib/config";
import { linkWallet } from "@/lib/wallet";
import { getErrorMessage } from "@/lib/utils";
import toast from "react-hot-toast";
import {
  Save,
  Wallet,
  Upload,
  User as UserIcon,
  ShieldCheck,
  ExternalLink,
  Copy,
  Check,
  CheckCircle2,
  Sparkles,
  X,
  Lock,
  Bell,
  Globe,
  BookOpen,
  LifeBuoy,
  ArrowUpRight,
} from "lucide-react";
import EmblemRebrandSection from "@/components/EmblemRebrandSection";

interface UserOrgRef {
  _id?: string;
  name?: string;
}

interface UserMembership {
  organization?: string | UserOrgRef;
  roleLabel?: string;
  roleLevel?: number;
  hasSBT?: boolean;
  sbtTokenId?: string;
}

interface PendingLiquidationOrg {
  _id: string;
  name: string;
  liquidationStatus?: string;
  subsidyAmount?: number;
}

interface UploadResponse {
  documentUrl: string;
  isLocal?: boolean;
  documentHash?: string;
}

interface OrganizationDetails {
  _id: string;
  name: string;
  type?: string;
  logoUrl?: string;
  description?: string;
  isPrivate?: boolean;
}

export default function SettingsPage() {
  const { user, refreshUser, activeOrgId } = useAuth();

  const [displayName, setDisplayName] = useState<string | null>(null);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [imageError, setImageError] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);

  const currentDisplayName = displayName ?? user?.displayName ?? "";
  const activeAvatar =
    avatarPreview || (!imageError ? resolveMediaUrl(user?.avatarUrl) : null);
  const [isLinking, setIsLinking] = useState(false);
  const [isMinting, setIsMinting] = useState(false);
  const [walletBalance, setWalletBalance] = useState<string | null>(null);
  const [pendingLiquidations, setPendingLiquidations] = useState<PendingLiquidationOrg[]>([]);
  const [approvingLiquidationId, setApprovingLiquidationId] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [orgDetails, setOrgDetails] = useState<OrganizationDetails | null>(null);
  const [updatingVisibility, setUpdatingVisibility] = useState(false);

  const [notificationPrefs, setNotificationPrefs] = useState<Record<string, boolean>>({
    email: true,
    push: true,
    daoProposals: true,
    approvals: true,
    transactions: true,
    chatMentions: true,
    securityAlerts: true,
  });

  useEffect(() => {
    let isCancelled = false;
    const fetchPrefs = async () => {
      try {
        const res = await api.get<{ preferences?: Record<string, boolean> }>("/users/preferences");
        if (!isCancelled && res.data?.preferences) {
          setNotificationPrefs((prev) => ({ ...prev, ...res.data.preferences }));
        }
      } catch (err) {
        console.error("Failed to load notification preferences:", err);
      }
    };
    void fetchPrefs();
    return () => {
      isCancelled = true;
    };
  }, []);

  useEffect(() => {
    let isCancelled = false;
    if (!activeOrgId) return;

    const fetchOrg = async () => {
      try {
        const res = await api.get<OrganizationDetails>(`/organizations/${activeOrgId}`);
        if (!isCancelled) {
          setOrgDetails(res.data);
        }
      } catch (err) {
        console.error("Failed to load organization details:", err);
      }
    };
    void fetchOrg();

    return () => {
      isCancelled = true;
    };
  }, [activeOrgId]);

  const handleTogglePreference = async (key: string, currentValue: boolean) => {
    const updated = !currentValue;
    setNotificationPrefs((prev) => ({ ...prev, [key]: updated }));

    try {
      await api.put("/users/preferences", { [key]: updated });
      toast.success("Notification preference saved");
    } catch (err: unknown) {
      setNotificationPrefs((prev) => ({ ...prev, [key]: currentValue }));
      toast.error(getErrorMessage(err, "Failed to update preference"));
    }
  };

  const handleVisibilityChange = async (nextPrivate: boolean) => {
    if (!activeOrgId || !orgDetails || updatingVisibility) return;
    if (Boolean(orgDetails.isPrivate) === nextPrivate) return;

    const prevPrivate = Boolean(orgDetails.isPrivate);
    setOrgDetails((prev) => (prev ? { ...prev, isPrivate: nextPrivate } : prev));
    setUpdatingVisibility(true);
    try {
      const res = await api.patch<OrganizationDetails>(`/organizations/${activeOrgId}`, {
        isPrivate: nextPrivate,
      });
      if (res.data) {
        setOrgDetails(res.data);
      }
      toast.success(
        nextPrivate
          ? "Set to Private Organization — hidden from Public Explorer."
          : "Set to Public Organization — now visible in Public Explorer!"
      );
    } catch (err: unknown) {
      setOrgDetails((prev) => (prev ? { ...prev, isPrivate: prevPrivate } : prev));
      toast.error(getErrorMessage(err, "Failed to update organization visibility"));
    } finally {
      setUpdatingVisibility(false);
    }
  };

  const handleCopy = (text: string, field: string) => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopiedField(field);
    toast.success("Copied to clipboard!");
    setTimeout(() => setCopiedField(null), 2000);
  };

  useEffect(() => {
    let isCancelled = false;

    const fetchBalance = async () => {
      if (!user?.walletAddress) return;
      try {
        const balance = await fetchAmoyBalance(user.walletAddress);
        const balanceInMatic = ethers.formatEther(balance);
        if (!isCancelled) {
          setWalletBalance(parseFloat(balanceInMatic).toFixed(4));
        }
      } catch (error) {
        console.warn("Failed to fetch balance:", error);
      }
    };

    const fetchLiquidations = async () => {
      if (!user?.isSuperAdmin) return;
      try {
        const res = await api.get<PendingLiquidationOrg[]>("/organizations");
        const orgList = res.data || [];
        const pending = orgList.filter((org) => org.liquidationStatus === "pending");
        if (!isCancelled) {
          setPendingLiquidations(pending);
        }
      } catch (err) {
        console.error("Failed to fetch liquidations:", err);
      }
    };

    void fetchBalance();
    void fetchLiquidations();

    return () => {
      isCancelled = true;
    };
  }, [user?.walletAddress, user?.isSuperAdmin]);

  const memberships = (user?.memberships || []) as UserMembership[];
  const activeMembership = memberships.find((m) => {
    const orgId = typeof m.organization === "object" ? m.organization?._id : m.organization;
    return String(orgId) === String(activeOrgId);
  });
  const roleLabel = activeMembership?.roleLabel || (user?.isSuperAdmin ? "SuperAdmin" : "Member");
  const roleLevel = user?.isSuperAdmin ? 1 : (activeMembership?.roleLevel ?? 4);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      if (file.size > 5 * 1024 * 1024) {
        toast.error("Image file must be under 5MB");
        return;
      }
      setAvatarFile(file);
      setImageError(false);

      const reader = new FileReader();
      reader.onload = (event) => {
        const img = new window.Image();
        img.onload = () => {
          const canvas = document.createElement("canvas");
          const size = 256;
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext("2d");
          if (ctx) {
            const minDim = Math.min(img.width, img.height);
            const startX = (img.width - minDim) / 2;
            const startY = (img.height - minDim) / 2;
            ctx.drawImage(img, startX, startY, minDim, minDim, 0, 0, size, size);
            const dataUrl = canvas.toDataURL("image/jpeg", 0.88);
            setAvatarPreview(dataUrl);
          } else {
            setAvatarPreview(event.target?.result as string);
          }
        };
        img.src = event.target?.result as string;
      };
      reader.readAsDataURL(file);
    }
  };

  const handleSaveProfile = async () => {
    try {
      setIsSaving(true);
      let avatarUrl = avatarPreview || user?.avatarUrl;

      if (avatarFile) {
        try {
          const formData = new FormData();
          formData.append("file", avatarFile);
          const uploadRes = await api.post<UploadResponse>("/upload", formData, {
            headers: { "Content-Type": "multipart/form-data" },
          });
          if (uploadRes.data?.documentUrl && !uploadRes.data.isLocal) {
            avatarUrl = uploadRes.data.documentUrl;
          }
        } catch {
          // Fall back to resized data URL preview
        }
      }

      await api.put("/users/me", {
        displayName: currentDisplayName,
        avatarUrl,
      });

      await refreshUser();
      setDisplayName(null);
      setAvatarFile(null);
      setAvatarPreview(null);
      setSuccessBanner(
        "Your new profile picture and display name are now saved and active across Web and Mobile."
      );

      toast.success("Profile updated successfully!");
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, "Failed to update profile"));
    } finally {
      setIsSaving(false);
    }
  };

  const handleLinkWallet = async () => {
    try {
      setIsLinking(true);
      await linkWallet();
      await refreshUser();
      toast.success("Wallet cryptographically verified and linked!");
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, "Failed to link wallet"));
    } finally {
      setIsLinking(false);
    }
  };

  const handleApproveLiquidation = async (orgId: string) => {
    try {
      setApprovingLiquidationId(orgId);
      await api.post(`/organizations/${orgId}/approve-liquidation`);
      toast.success("Liquidation approved! Budget replenished.");
      setPendingLiquidations((prev) => prev.filter((o) => o._id !== orgId));
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, "Failed to approve liquidation"));
    } finally {
      setApprovingLiquidationId(null);
    }
  };

  return (
    <div className="pb-20 w-full space-y-6 animate-fade-in">
      {/* ── Page Header ── */}
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[var(--color-text)] tracking-[-0.03em]">
          Profile &amp; settings
        </h1>
        <p className="text-xs sm:text-sm text-[var(--color-text-muted)] mt-1">
          Manage your personal details, non-custodial Web3 wallets, notification preferences, and organization branding.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 space-y-5">
          {/* Personal Information Card */}
          <div className="ot-card p-6">
            <h2 className="font-display text-base font-semibold text-[var(--color-text)] mb-5 pb-3.5 border-b border-[var(--color-border)]">
              Personal information
            </h2>

            {successBanner && (
              <div className="mb-5 p-4 rounded-2xl bg-[#9efc65]/25 border border-[#15803d]/25 flex items-center justify-between gap-3 animate-fade-in">
                <div className="flex items-center gap-2.5">
                  <CheckCircle2
                    className="w-4 h-4 text-[#15803d] dark:text-[#9efc65] shrink-0"
                    aria-hidden="true"
                  />
                  <div>
                    <p className="font-display text-xs font-semibold text-[var(--color-text)] flex items-center gap-1.5">
                      Profile saved successfully! <Sparkles className="w-3 h-3" aria-hidden="true" />
                    </p>
                    <p className="text-xs text-[var(--color-text-muted)]">{successBanner}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSuccessBanner(null)}
                  className="p-1.5 rounded-full hover:bg-[var(--color-surface)] text-[var(--color-text-muted)] cursor-pointer"
                  aria-label="Dismiss message"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-6 items-center sm:items-start mb-6">
              <div className="relative flex flex-col items-center shrink-0">
                <div className="relative group mb-3">
                  <div className="w-20 h-20 rounded-full bg-[#122020] border border-[var(--color-border)] overflow-hidden flex items-center justify-center shrink-0">
                    {activeAvatar ? (
                      <Image
                        src={activeAvatar}
                        alt="Avatar"
                        width={80}
                        height={80}
                        unoptimized
                        className="w-full h-full object-cover"
                        onError={() => setImageError(true)}
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-[#9efc65] font-display font-bold text-2xl">
                        {currentDisplayName ? (
                          currentDisplayName.trim().charAt(0).toUpperCase()
                        ) : (
                          <UserIcon className="w-8 h-8" aria-hidden="true" />
                        )}
                      </div>
                    )}
                  </div>
                  <label className="absolute bottom-0 right-0 w-8 h-8 rounded-full bg-[#9efc65] text-[#0b0b0c] cursor-pointer hover:bg-[#b1ff80] transition-colors shadow-sm inline-flex items-center justify-center border-2 border-[var(--color-surface-card)]">
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    <input
                      type="file"
                      className="hidden"
                      accept="image/jpeg, image/png, image/webp"
                      onChange={handleFileChange}
                    />
                  </label>
                </div>

                <span className="ot-badge ot-badge-onchain">
                  <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                  <span>{roleLabel}</span>
                </span>
              </div>

              <div className="flex-1 w-full space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-[var(--color-text)] mb-1.5">
                    Display name
                  </label>
                  <input
                    type="text"
                    value={currentDisplayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="ot-input"
                    placeholder="Enter your display name"
                  />
                </div>
                <div>
                  <div className="flex justify-between items-center mb-1.5">
                    <label className="text-xs font-semibold text-[var(--color-text)]">
                      Primary wallet
                    </label>
                    {user?.walletAddress && (
                      <a
                        href={getExplorerAddressUrl(user.walletAddress)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs inline-flex items-center gap-1 font-medium text-[var(--color-text-muted)] hover:text-[var(--color-text)] transition-colors"
                      >
                        <ExternalLink className="w-3 h-3" aria-hidden="true" /> Explorer
                      </a>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      disabled
                      value={user?.walletAddress || "No wallet linked"}
                      className="ot-input bg-[var(--color-surface)]! text-[var(--color-text-muted)]! font-mono text-xs"
                    />
                    {user?.walletAddress && (
                      <button
                        type="button"
                        onClick={() => handleCopy(user.walletAddress!, "wallet")}
                        className="w-11 h-11 rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] hover:bg-[var(--color-surface-hover)] text-[var(--color-text)] inline-flex items-center justify-center transition-colors shrink-0 cursor-pointer"
                        aria-label="Copy wallet address"
                      >
                        {copiedField === "wallet" ? (
                          <Check
                            className="w-4 h-4 text-[#15803d] dark:text-[#9efc65]"
                            aria-hidden="true"
                          />
                        ) : (
                          <Copy className="w-4 h-4" aria-hidden="true" />
                        )}
                      </button>
                    )}
                  </div>
                  {walletBalance && (
                    <p className="text-xs text-[var(--color-text-muted)] mt-2 font-mono">
                      Balance:{" "}
                      <span className="text-[var(--color-text)] font-semibold">
                        {walletBalance} POL
                      </span>{" "}
                      (Polygon Amoy)
                    </p>
                  )}
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-4 border-t border-[var(--color-border)]">
              <button
                type="button"
                onClick={handleSaveProfile}
                disabled={isSaving}
                className="ot-btn-primary"
              >
                {isSaving ? (
                  <span className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>Save profile</span>
              </button>
            </div>
          </div>

          {/* H-06 FIX: Non-custodial security notice — preserves exact heading string for test */}
          {user?.walletAddress && (
            <div className="ot-anchor-dark ot-dot-matrix p-6">
              <div className="flex items-center gap-3 mb-4 border-b border-white/10 pb-3.5">
                <div className="w-10 h-10 rounded-2xl bg-[#9efc65] text-[#0b0b0c] flex items-center justify-center shrink-0">
                  <Lock className="w-4 h-4" aria-hidden="true" />
                </div>
                <div>
                  <h2 className="font-display text-base font-semibold text-white">
                    Non-Custodial Wallet Security
                  </h2>
                  <p className="text-xs text-white/65">
                    Your private keys stay strictly on your own device
                  </p>
                </div>
              </div>

              <div className="text-xs sm:text-sm text-white/75 space-y-3 leading-relaxed">
                <p>
                  ChainBudget operates as a strictly non-custodial platform. Servers never generate,
                  store, or export private keys or 12-word recovery phrases to the web dashboard.
                </p>
                <div className="p-3.5 bg-white/8 rounded-2xl border border-white/10 flex items-start gap-2.5 text-white/90 text-xs">
                  <ShieldCheck className="w-4 h-4 text-[#9efc65] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    Manage backups directly inside your <strong>MetaMask</strong> browser extension
                    or in the <strong>ChainBudget Mobile</strong> app&apos;s hardware-backed
                    biometric keystore.
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Right Column: Connected Wallets & Soulbound ID */}
        <div className="space-y-5 min-w-0">
          <div className="ot-card p-6">
            <h2 className="font-display text-base font-semibold text-[var(--color-text)] mb-1.5 flex items-center gap-2">
              <Wallet className="w-4 h-4 text-[var(--color-text-muted)]" aria-hidden="true" />
              <span>Connected wallets</span>
            </h2>
            <p className="text-xs text-[var(--color-text-muted)] mb-4">
              Link additional Web3 wallets for multi-device login and multi-sig approvals.
            </p>

            <div className="space-y-2 mb-4">
              {user?.linkedWallets && user.linkedWallets.length > 0 ? (
                user.linkedWallets.map((wallet, idx) => (
                  <div
                    key={idx}
                    className="p-3 bg-[var(--color-surface)] rounded-2xl border border-[var(--color-border)] flex items-center justify-between text-xs font-mono text-[var(--color-text)] gap-2"
                  >
                    <span className="truncate">{wallet}</span>
                    <button
                      type="button"
                      onClick={() => handleCopy(wallet, `linked_${idx}`)}
                      className="text-[var(--color-text-muted)] hover:text-[var(--color-text)] shrink-0 cursor-pointer"
                      aria-label="Copy linked wallet"
                    >
                      {copiedField === `linked_${idx}` ? (
                        <Check
                          className="w-3.5 h-3.5 text-[#15803d] dark:text-[#9efc65]"
                          aria-hidden="true"
                        />
                      ) : (
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                ))
              ) : (
                <p className="text-xs text-[var(--color-text-subtle)] italic">
                  No secondary wallets linked.
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={handleLinkWallet}
              disabled={isLinking}
              className="ot-btn-secondary w-full"
            >
              {isLinking ? (
                <span className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" />
              ) : (
                <Wallet className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>Link secondary wallet</span>
            </button>
          </div>

          {/* Soulbound ID (SBT) Card — clean overflow protection */}
          <div className="ot-card p-6 overflow-hidden">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-2xl bg-[#fde589] text-[#0b0b0c] flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h3 className="font-display text-base font-semibold text-[var(--color-text)]">
                  Soulbound ID (SBT)
                </h3>
                <p className="text-xs text-[var(--color-text-muted)]">Polygon Amoy Testnet</p>
              </div>
            </div>

            {activeMembership?.hasSBT ? (
              (() => {
                const rawSbt = (activeMembership.sbtTokenId || "").trim();
                const txMatch = rawSbt.match(/0x[a-fA-F0-9]{64}/);
                const txHash = txMatch ? txMatch[0] : null;
                const numMatch = rawSbt.match(/^#?(\d+)/);
                const tokenLabel = numMatch
                  ? `#${numMatch[1]}`
                  : txHash
                  ? "Minted"
                  : rawSbt
                  ? rawSbt.replace(/^#+/, "#")
                  : "#1";
                const shortTx = txHash
                  ? `${txHash.slice(0, 10)}...${txHash.slice(-8)}`
                  : null;

                return (
                  <div className="p-4 rounded-2xl bg-[#122020] text-white text-center overflow-hidden">
                    <div className="inline-flex w-9 h-9 items-center justify-center rounded-full bg-[#9efc65] text-[#0b0b0c] mb-2">
                      <Check className="w-4 h-4 stroke-[3]" aria-hidden="true" />
                    </div>
                    <p className="font-display text-sm font-semibold text-white">Verified member</p>
                    <p className="text-xs text-[#9efc65] font-mono mt-0.5 break-all">
                      Token ID: {tokenLabel}
                    </p>
                    {txHash && shortTx && (
                      <div className="mt-3 px-3 py-2 rounded-xl bg-white/8 border border-white/10 flex items-center justify-between gap-2 min-w-0">
                        <span
                          className="text-[11px] text-white/80 font-mono truncate"
                          title={txHash}
                        >
                          Tx: {shortTx}
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleCopy(txHash, "sbt_tx")}
                            className="text-white/70 hover:text-white transition-colors cursor-pointer"
                            aria-label="Copy mint transaction hash"
                          >
                            {copiedField === "sbt_tx" ? (
                              <Check className="w-3.5 h-3.5 text-[#9efc65]" aria-hidden="true" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                          </button>
                          <a
                            href={getExplorerTxUrl(txHash)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-white/70 hover:text-[#9efc65] transition-colors"
                            aria-label="View on PolygonScan"
                          >
                            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                          </a>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()
            ) : (
              <div className="text-center p-4 bg-[var(--color-surface)] rounded-2xl border border-[var(--color-border)]">
                <p className="text-xs text-[var(--color-text-muted)] mb-3.5">
                  You don&apos;t have a Soulbound Token (SBT) yet.
                </p>
                {user?.walletAddress ? (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        setIsMinting(true);
                        const mintRes = await api.post<{
                          success?: boolean;
                          error?: string;
                          message?: string;
                        }>("/auth/mint-sbt");
                        if (mintRes.data?.success === false) {
                          toast.error(
                            mintRes.data.error ||
                              mintRes.data.message ||
                              "Soulbound ID minting failed on-chain. Please try again."
                          );
                          return;
                        }
                        await refreshUser();
                        toast.success("Soulbound ID Minted Successfully!");
                      } catch (err: unknown) {
                        toast.error(getErrorMessage(err, "Failed to mint SBT"));
                      } finally {
                        setIsMinting(false);
                      }
                    }}
                    disabled={isMinting}
                    className="ot-btn-primary w-full"
                  >
                    {isMinting ? (
                      <span className="animate-spin w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full" />
                    ) : (
                      <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                    )}
                    <span>Mint member ID</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleLinkWallet}
                    disabled={isLinking}
                    className="ot-btn-primary w-full"
                  >
                    <Wallet className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Link wallet to mint</span>
                  </button>
                )}
                <p className="text-[11px] text-[var(--color-text-subtle)] mt-2.5">
                  Gas fees paid by ChainBudget
                </p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ── Notification Preferences (Full-Width Section) ── */}
      <div className="ot-card p-6 w-full">
        <div className="flex items-center gap-3 mb-5 border-b border-[var(--color-border)] pb-4">
          <div className="w-10 h-10 rounded-2xl bg-[#ffbcfc] text-[#0b0b0c] flex items-center justify-center shrink-0">
            <Bell className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="font-display text-base font-semibold text-[var(--color-text)]">
              Notification preferences
            </h2>
            <p className="text-xs text-[var(--color-text-muted)]">
              Configure which notifications you receive on Web, Mobile, and Email.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {[
            {
              key: "push",
              label: "Mobile push notifications",
              desc: "Receive alerts on your iOS / Android devices",
            },
            {
              key: "email",
              label: "Email notifications",
              desc: "Important transaction summaries and receipts",
            },
            {
              key: "approvals",
              label: "Approval requests",
              desc: "Alerts when a transaction requires your review",
            },
            {
              key: "transactions",
              label: "Transaction updates",
              desc: "Status changes, payouts, and confirmations",
            },
            {
              key: "daoProposals",
              label: "DAO proposals & voting",
              desc: "New governance ballots and voting deadlines",
            },
            {
              key: "chatMentions",
              label: "Chat mentions",
              desc: "Notifications when tagged in organization channels",
            },
          ].map(({ key, label, desc }) => {
            const isEnabled = notificationPrefs[key] !== false;
            return (
              <button
                key={key}
                type="button"
                role="switch"
                aria-checked={isEnabled}
                onClick={() => handleTogglePreference(key, isEnabled)}
                className={`p-4 rounded-2xl border transition-colors cursor-pointer flex items-center justify-between gap-3 text-left ${
                  isEnabled
                    ? "bg-[var(--color-surface)] border-[var(--color-border-strong)]"
                    : "bg-[var(--color-surface-card)] border-[var(--color-border)] hover:bg-[var(--color-surface)]/50"
                }`}
              >
                <div className="min-w-0 flex-1">
                  <p className="font-display text-xs font-semibold text-[var(--color-text)] truncate">
                    {label}
                  </p>
                  <p className="text-[11px] text-[var(--color-text-muted)] line-clamp-1 mt-0.5">
                    {desc}
                  </p>
                </div>
                <span
                  aria-hidden="true"
                  className={`w-10 h-6 rounded-full transition-colors relative flex items-center p-1 shrink-0 ${
                    isEnabled
                      ? "bg-[#122020] dark:bg-[#9efc65]"
                      : "bg-[var(--color-border-strong)]"
                  }`}
                >
                  <span
                    className={`w-4 h-4 rounded-full transition-transform ${
                      isEnabled
                        ? "bg-[#9efc65] dark:bg-[#0b0b0c] translate-x-4"
                        : "bg-white translate-x-0"
                    }`}
                  />
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ── Organization Branding & Emblem (Governor / Level 1 or SuperAdmin) ── */}
      {roleLevel === 1 && orgDetails && (
        <EmblemRebrandSection
          orgId={activeOrgId}
          orgDetails={orgDetails}
          badgeLabel="Officer Tool"
          onSuccess={(newLogo) => {
            setOrgDetails((prev) => (prev ? { ...prev, logoUrl: newLogo } : null));
          }}
        />
      )}

      {/* ── Organization Public Explorer Visibility (Level 1 Executive or SuperAdmin) ── */}
      {roleLevel === 1 && orgDetails && (
        <div className="ot-card p-6 w-full">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5 pb-4 border-b border-[var(--color-border)]">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-[#9efc65] text-[#0b0b0c] flex items-center justify-center shrink-0">
                <Globe className="w-5 h-5" aria-hidden="true" />
              </div>
              <div>
                <h2 className="font-display text-base font-semibold text-[var(--color-text)]">
                  Public Explorer visibility
                </h2>
                <p className="text-xs text-[var(--color-text-muted)]">
                  Control whether <strong className="text-[var(--color-text)]">{orgDetails.name}</strong> is listed in the Public Transparency Explorer.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 self-start sm:self-auto">
              {updatingVisibility && (
                <span className="text-[11px] font-mono text-[var(--color-text-muted)]">
                  Saving...
                </span>
              )}
              {!orgDetails.isPrivate && (
                <Link
                  href="/explorer"
                  className="text-xs font-semibold text-[var(--color-text)] hover:underline inline-flex items-center gap-1"
                >
                  <span>View in Explorer</span>
                  <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              )}
              <span className="text-[11px] font-mono font-semibold px-3 py-1 rounded-full bg-[var(--color-surface)] border border-[var(--color-border)] text-[var(--color-text)]">
                Level 1 Executive
              </span>
            </div>
          </div>

          <div
            className="grid grid-cols-1 sm:grid-cols-2 gap-3.5"
            role="radiogroup"
            aria-label="Organization Public Explorer visibility"
          >
            <button
              type="button"
              role="radio"
              aria-checked={!orgDetails.isPrivate}
              disabled={updatingVisibility}
              onClick={() => void handleVisibilityChange(false)}
              className={`p-4 rounded-2xl border text-left transition-all cursor-pointer disabled:opacity-60 ${
                !orgDetails.isPrivate
                  ? "border-[#122020] dark:border-[#9efc65] bg-[#122020]/5 dark:bg-[#9efc65]/10"
                  : "border-[var(--color-border)] bg-[var(--color-surface)] hover:border-[var(--color-border-strong)]"
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--color-text)]">
                  <Globe className="w-3.5 h-3.5 text-[#15803d] dark:text-[#9efc65]" aria-hidden="true" />
                  Public Organization
                </span>
                {!orgDetails.isPrivate && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#122020] text-[#9efc65]">
                    Active
                  </span>
                )}
              </div>
              <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">
                Listed in the Public Transparency Explorer with verifiable budgets and on-chain disbursements.
              </p>
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={Boolean(orgDetails.isPrivate)}
              disabled={updatingVisibility}
              onClick={() => void handleVisibilityChange(true)}
              className={`p-4 rounded-2xl border text-left transition-all cursor-pointer disabled:opacity-60 ${
                orgDetails.isPrivate
                  ? "border-[#122020] dark:border-[#9efc65] bg-[#122020]/5 dark:bg-[#9efc65]/10"
                  : "border-[var(--color-border)] bg-[var(--color-surface)] hover:border-[var(--color-border-strong)]"
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--color-text)]">
                  <Lock className="w-3.5 h-3.5 text-[var(--color-text-muted)]" aria-hidden="true" />
                  Private Organization
                </span>
                {orgDetails.isPrivate && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#122020] text-[#9efc65]">
                    Active
                  </span>
                )}
              </div>
              <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">
                Hidden from the Public Explorer. Accessible only to authenticated organization members.
              </p>
            </button>
          </div>
        </div>
      )}

      {/* ── Help & Public Resources ── */}
      <div className="ot-card p-6">
        <div className="flex items-center gap-3 pb-4 mb-5 border-b border-[var(--color-border)]">
          <div className="w-10 h-10 rounded-2xl bg-[#122020] text-[#9efc65] flex items-center justify-center shrink-0">
            <LifeBuoy className="w-4 h-4" aria-hidden="true" />
          </div>
          <div>
            <h2 className="font-display text-base font-semibold text-[var(--color-text)]">
              Help &amp; public resources
            </h2>
            <p className="text-xs text-[var(--color-text-muted)]">
              Access the public transparency explorer, onboarding walkthroughs, and support knowledge base.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          {[
            {
              href: "/explorer",
              title: "Public Explorer",
              desc: "Inspect verified public treasuries, budget caps, and on-chain disbursements.",
              icon: Globe,
              iconBg: "bg-[#9efc65] text-[#0b0b0c]",
            },
            {
              href: "/tutorials",
              title: "Tutorials & Guides",
              desc: "Step-by-step walkthroughs for wallets, organization setup, and multi-sig workflows.",
              icon: BookOpen,
              iconBg: "bg-[#fde589] text-[#0b0b0c]",
            },
            {
              href: "/help",
              title: "Help & FAQs",
              desc: "Answers on Soulbound RBAC roles, DAO voting, receipt verification, and troubleshooting.",
              icon: LifeBuoy,
              iconBg: "bg-[#ffbcfc] text-[#0b0b0c]",
            },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className="group p-4 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)] hover:border-[var(--color-border-strong)] hover:-translate-y-0.5 transition-all flex flex-col justify-between gap-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`w-9 h-9 rounded-xl inline-flex items-center justify-center shrink-0 ${item.iconBg}`}
                  >
                    <Icon className="w-4 h-4" aria-hidden="true" />
                  </span>
                  <ArrowUpRight
                    className="w-4 h-4 text-[var(--color-text-muted)] group-hover:text-[var(--color-text)] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform"
                    aria-hidden="true"
                  />
                </div>
                <div>
                  <h3 className="font-display text-sm font-semibold text-[var(--color-text)]">
                    {item.title}
                  </h3>
                  <p className="text-xs text-[var(--color-text-muted)] mt-1 leading-relaxed">
                    {item.desc}
                  </p>
                </div>
              </Link>
            );
          })}
        </div>
      </div>

      {/* ── SuperAdmin Pending Liquidations ── */}
      {user?.isSuperAdmin && (
        <div className="ot-card p-6">
          <h2 className="font-display text-base font-semibold text-[var(--color-text)] mb-1 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#15803d] dark:text-[#9efc65]" aria-hidden="true" />
            <span>Pending financial liquidations</span>
          </h2>
          <p className="text-xs text-[var(--color-text-muted)] mb-4">
            Review and approve liquidations to trigger automated budget replenishment.
          </p>

          {pendingLiquidations.length === 0 ? (
            <div className="text-center py-6 text-xs text-[var(--color-text-muted)] bg-[var(--color-surface)] rounded-2xl border border-[var(--color-border)]">
              No pending liquidations.
            </div>
          ) : (
            <div className="space-y-3">
              {pendingLiquidations.map((org) => (
                <div
                  key={org._id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between p-4 bg-[var(--color-surface)] rounded-2xl border border-[var(--color-border)] gap-3"
                >
                  <div>
                    <h3 className="font-display font-semibold text-sm text-[var(--color-text)]">
                      {org.name}
                    </h3>
                    <p className="text-xs text-[var(--color-text-muted)] font-mono">
                      Requested subsidy: ₱{(org.subsidyAmount || 50000).toLocaleString()}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleApproveLiquidation(org._id)}
                    disabled={approvingLiquidationId === org._id}
                    className="ot-btn-primary whitespace-nowrap"
                  >
                    {approvingLiquidationId === org._id
                      ? "Processing..."
                      : "Approve & replenish"}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
