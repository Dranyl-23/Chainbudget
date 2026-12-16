"use client";

import React, { useState } from "react";
import { Building, Camera, Upload, Save, Check, CheckCircle2 } from "lucide-react";
import Portal from "@/components/Portal";
import toast from "react-hot-toast";
import api from "@/lib/api";
import { resolveMediaUrl } from "@/lib/config";
import { getErrorMessage } from "@/lib/utils";
import { useAuth } from "@/context/AuthContext";

function formatOrgLogo(logoUrl?: string | null): string | null {
  return resolveMediaUrl(logoUrl);
}

interface UploadResponse {
  documentUrl?: string;
}

interface OrganizationDetails {
  _id?: string;
  name?: string;
  type?: string;
  logoUrl?: string;
}

interface EmblemRebrandSectionProps {
  orgId: string | null;
  orgDetails: OrganizationDetails | null;
  badgeLabel?: string;
  onSuccess?: (newLogoUrl: string) => void;
}

export default function EmblemRebrandSection({
  orgId,
  orgDetails,
  badgeLabel = "Officer Tool",
  onSuccess,
}: EmblemRebrandSectionProps) {
  const { refreshUser } = useAuth();
  const [orgLogoFile, setOrgLogoFile] = useState<File | null>(null);
  const [selectedPreview, setSelectedPreview] = useState<string | null>(null);
  const [isUploadingOrgLogo, setIsUploadingOrgLogo] = useState(false);
  const [showEmblemSuccessModal, setShowEmblemSuccessModal] = useState(false);
  const [uploadedEmblemUrl, setUploadedEmblemUrl] = useState<string | null>(null);
  const [hasImgError, setHasImgError] = useState(false);

  const orgLogoPreview = selectedPreview || formatOrgLogo(orgDetails?.logoUrl);

  const handleOrgLogoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      if (file.size > 5 * 1024 * 1024) {
        toast.error("Emblem image must be under 5MB");
        return;
      }
      setOrgLogoFile(file);
      const reader = new FileReader();
      reader.onload = (event) => {
        setSelectedPreview(event.target?.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  const handleRebrandOrgLogo = async () => {
    if (!orgId) {
      toast.error("No active organization selected.");
      return;
    }
    if (!orgLogoFile && !orgLogoPreview) {
      toast.error("Please choose a new emblem image.");
      return;
    }

    try {
      setIsUploadingOrgLogo(true);
      let newLogoUrl = orgLogoPreview;

      if (orgLogoFile) {
        const formData = new FormData();
        formData.append("file", orgLogoFile);
        const uploadRes = await api.post<UploadResponse>("/upload", formData, {
          headers: { "Content-Type": "multipart/form-data" },
        });
        if (uploadRes.data?.documentUrl) {
          newLogoUrl = uploadRes.data.documentUrl;
        }
      }

      if (newLogoUrl) {
        await api.patch(`/organizations/${orgId}`, {
          logoUrl: newLogoUrl,
        });

        const formatted = formatOrgLogo(newLogoUrl);
        setUploadedEmblemUrl(formatted);
        setOrgLogoFile(null);
        setSelectedPreview(null);
        setShowEmblemSuccessModal(true);
        if (onSuccess) onSuccess(newLogoUrl);
        await refreshUser();
      }
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, "Failed to update organization emblem"));
    } finally {
      setIsUploadingOrgLogo(false);
    }
  };

  return (
    <>
      <div className="ot-card p-6 w-full relative overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5 pb-4 border-b border-[var(--color-border)]">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-[#fde589] text-[#0b0b0c] flex items-center justify-center shrink-0">
              <Building className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="font-display text-base font-semibold text-[var(--color-text)]">
                Organization branding &amp; emblem
              </h2>
              <p className="text-xs text-[var(--color-text-muted)]">
                Update your custom organization logo across Web, Mobile &amp; Public Ledger.
              </p>
            </div>
          </div>
          <span className="text-[11px] font-mono font-semibold px-3 py-1 rounded-full bg-[var(--color-surface)] border border-[var(--color-border)] text-[var(--color-text)] self-start sm:self-auto">
            {badgeLabel}
          </span>
        </div>

        <div className="flex flex-col sm:flex-row items-center gap-5 pt-1">
          <div className="relative group shrink-0">
            <div className="w-20 h-20 rounded-2xl bg-[var(--color-surface)] border border-dashed border-[var(--color-border-strong)] p-1 flex items-center justify-center overflow-hidden">
              {orgLogoPreview && !hasImgError ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={orgLogoPreview}
                  alt="Org Emblem"
                  className="w-full h-full object-cover rounded-xl"
                  onError={() => setHasImgError(true)}
                />
              ) : (
                <div className="flex flex-col items-center justify-center text-[var(--color-text-muted)]">
                  <Building className="w-6 h-6 opacity-60 mb-0.5" aria-hidden="true" />
                  <span className="text-[10px] font-medium">No emblem</span>
                </div>
              )}
            </div>
            <label className="absolute -bottom-1.5 -right-1.5 w-8 h-8 rounded-full bg-[#122020] text-[#9efc65] cursor-pointer shadow-sm transition-transform hover:scale-105 inline-flex items-center justify-center border-2 border-[var(--color-surface-card)]">
              <Camera className="w-3.5 h-3.5" aria-hidden="true" />
              <input
                type="file"
                accept="image/png, image/jpeg, image/webp"
                onChange={handleOrgLogoFileChange}
                className="hidden"
              />
            </label>
          </div>

          <div className="flex-1 w-full space-y-3 text-center sm:text-left">
            <div>
              <h3 className="font-display text-sm font-semibold text-[var(--color-text)] flex items-center justify-center sm:justify-start gap-2 flex-wrap">
                <span>{orgDetails?.name || "Organization"}</span>
                <span className="text-[11px] font-medium text-[var(--color-text-muted)] bg-[var(--color-surface)] px-2.5 py-0.5 rounded-full border border-[var(--color-border)] capitalize">
                  {orgDetails?.type ? orgDetails.type.replace("_", " ") : "DAO"}
                </span>
              </h3>
              <p className="text-xs text-[var(--color-text-muted)] mt-1 leading-relaxed">
                Upload a high-resolution square image (PNG, JPG, WebP) to establish your organization&apos;s Web3 emblem and on-chain identity.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-1 justify-center sm:justify-start">
              <label className="ot-btn-secondary cursor-pointer">
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Choose new file</span>
                <input
                  type="file"
                  accept="image/png, image/jpeg, image/webp"
                  onChange={handleOrgLogoFileChange}
                  className="hidden"
                />
              </label>

              <button
                type="button"
                onClick={handleRebrandOrgLogo}
                disabled={isUploadingOrgLogo || !orgLogoFile}
                className="ot-btn-primary"
              >
                {isUploadingOrgLogo ? (
                  <>
                    <span className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" />
                    <span>Publishing...</span>
                  </>
                ) : (
                  <>
                    <Save className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Update emblem</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* ── Custom Emblem Celebration Modal ── */}
      {showEmblemSuccessModal && (
        <Portal>
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowEmblemSuccessModal(false);
            }}
            className="fixed inset-0 z-[9999] flex items-center justify-center p-4 ot-modal-backdrop animate-fade-in overflow-y-auto"
          >
            <div className="relative ot-modal-card w-full max-w-sm max-h-[90vh] overflow-y-auto p-6 text-center my-auto">
              <div className="relative mx-auto w-20 h-20 mb-4 flex items-center justify-center">
                <div className="relative w-18 h-18 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)] overflow-hidden flex items-center justify-center">
                  {uploadedEmblemUrl || orgLogoPreview ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={uploadedEmblemUrl || orgLogoPreview || ""}
                      alt="Rebranded Emblem"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Building className="w-8 h-8 text-[var(--color-text-muted)]" aria-hidden="true" />
                  )}
                </div>
                <div className="absolute -bottom-1 -right-1 w-7 h-7 rounded-full bg-[#9efc65] text-[#0b0b0c] flex items-center justify-center border-2 border-[var(--color-surface-card)]">
                  <Check className="w-4 h-4" aria-hidden="true" />
                </div>
              </div>

              <h3 className="font-display text-lg font-semibold text-[var(--color-text)] mb-1">
                Emblem rebranded
              </h3>

              <div className="inline-block bg-[var(--color-surface)] border border-[var(--color-border)] px-3 py-0.5 rounded-full mb-3">
                <span className="text-xs font-medium text-[var(--color-text)]">
                  {orgDetails?.name || "Organization"}
                </span>
              </div>

              <p className="text-xs text-[var(--color-text-muted)] leading-relaxed mb-6 px-1">
                Your new organization emblem has been published to IPFS and synchronized across the Public Ledger, Group Chats, and Member Dashboards.
              </p>

              <button
                type="button"
                onClick={() => setShowEmblemSuccessModal(false)}
                className="ot-btn-primary w-full py-2.5"
              >
                <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                <span>Done &amp; synchronized</span>
              </button>
            </div>
          </div>
        </Portal>
      )}
    </>
  );
}
