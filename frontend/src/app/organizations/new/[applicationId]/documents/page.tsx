"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import {
  FileCheck2,
  Upload,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Lock,
  ArrowLeft,
  ArrowRight,
  FileText,
} from "lucide-react";
import { useOrgRegistration } from "@/context/OrgRegistrationContext";
import api from "@/lib/api";
import { getIpfsGatewayUrl } from "@/lib/config";
import { OrgApplicationView } from "@/lib/orgApplications";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getPillarInfo(group: { id: string; kinds: string[]; label: string }) {
  if (
    group.id.startsWith("rep_") ||
    group.kinds.some((k) => k.includes("id") || k.includes("selfie"))
  ) {
    return {
      pillarNum: 3,
      pillarName: "Pillar 3: Signatory Identity (KYC)",
      pillarTag: "Signatory KYC",
      pillarDesc: "Official identification of authorized signing officers",
      badgeClass: "text-[#122020] bg-[#ffbcfc]/45 border-[#ffbcfc] dark:text-[#ffbcfc] dark:border-[#ffbcfc]/35 dark:bg-[#ffbcfc]/15",
    };
  }
  if (
    group.id.includes("authorization") ||
    group.id.includes("resolution") ||
    group.id.includes("certification") ||
    group.kinds.some(
      (k) =>
        k.includes("resolution") ||
        k.includes("endorsement") ||
        k.includes("authorization") ||
        k.includes("plan")
    )
  ) {
    return {
      pillarNum: 2,
      pillarName: "Pillar 2: Signatory Authority",
      pillarTag: "Signatory Authority",
      pillarDesc: "Council/Board resolution or adviser appointment letter",
      badgeClass: "text-[#122020] bg-[#fde589]/50 border-[#f8c74a] dark:text-[#fde589] dark:border-[#fde589]/35 dark:bg-[#fde589]/15",
    };
  }
  return {
    pillarNum: 1,
    pillarName: "Pillar 1: Institutional Existence",
    pillarTag: "Institutional Existence",
    pillarDesc: "Official government or university accreditation charter",
    badgeClass: "text-[#9efc65] bg-[#122020] border-[#122020] dark:text-[#9efc65] dark:border-[#9efc65]/35 dark:bg-[#9efc65]/15",
  };
}

export default function DocumentsStepPage() {
  const { application, requirements, setApplication } = useOrgRegistration();
  const router = useRouter();

  const [uploadingKind, setUploadingKind] = useState<string | null>(null);
  const [deletingDocId, setDeletingDocId] = useState<string | null>(null);

  if (!application || !requirements) return null;

  const handleUploadFile = async (
    kind: string,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    if (file.size > requirements.documents.maxFileSizeBytes) {
      toast.error("File exceeds the 5 MB maximum limit.");
      return;
    }

    setUploadingKind(kind);
    try {
      const formData = new FormData();
      formData.append("kind", kind);
      formData.append("file", file);

      const res = await api.post<OrgApplicationView>(
        `/org-applications/${application.id}/documents`,
        formData,
        { headers: { "Content-Type": "multipart/form-data" } }
      );
      setApplication(res.data);
      toast.success("Document encrypted and stored in private vault.");
    } catch (err: unknown) {
      const apiErr = err as { response?: { data?: { error?: string } } };
      toast.error(
        apiErr.response?.data?.error || "Failed to upload document."
      );
    } finally {
      setUploadingKind(null);
    }
  };

  const handleDeleteDocument = async (docId: string) => {
    setDeletingDocId(docId);
    try {
      const res = await api.delete<OrgApplicationView>(
        `/org-applications/${application.id}/documents/${docId}`
      );
      setApplication(res.data);
      toast.success("Document removed.");
    } catch (err: unknown) {
      const apiErr = err as { response?: { data?: { error?: string } } };
      toast.error(
        apiErr.response?.data?.error || "Failed to delete document."
      );
    } finally {
      setDeletingDocId(null);
    }
  };

  const checklist = application.documentChecklist || [];
  const allSatisfied =
    checklist.length > 0 && checklist.every((g) => g.satisfied);

  const pillar1Groups = checklist.filter((g) => getPillarInfo(g).pillarNum === 1);
  const pillar2Groups = checklist.filter((g) => getPillarInfo(g).pillarNum === 2);
  const pillar3Groups = checklist.filter((g) => getPillarInfo(g).pillarNum === 3);

  const p1Satisfied = pillar1Groups.length > 0 && pillar1Groups.every((g) => g.satisfied);
  const p2Satisfied = pillar2Groups.length > 0 && pillar2Groups.every((g) => g.satisfied);
  const p3Satisfied = pillar3Groups.length > 0 && pillar3Groups.every((g) => g.satisfied);

  return (
    <div className="space-y-6">
      {/* Header & 3-Pillar Security Notice */}
      <div className="ot-card rounded-3xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[var(--color-border)] pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#122020] flex items-center justify-center shrink-0">
              <FileCheck2 className="w-4 h-4 text-[#9efc65]" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[var(--color-text-primary)] tracking-tight">
                Step 3 · Verification Evidence Vault
              </h2>
              <p className="text-xs text-[var(--color-text-secondary)]">
                Upload clear scans or photos for your {requirements.label} under the 3-Pillar Framework.
              </p>
            </div>
          </div>

          <span
            className={`text-xs font-bold px-3.5 py-1 rounded-full border self-start sm:self-center ${
              allSatisfied
                ? "bg-[#122020] text-[#9efc65] border-[#122020] dark:bg-[#9efc65]/15 dark:border-[#9efc65]/35"
                : "bg-[#fde589]/45 text-[#122020] border-[#f8c74a] dark:bg-[#fde589]/15 dark:text-[#fde589] dark:border-[#fde589]/30"
            }`}
          >
            {checklist.filter((g) => g.satisfied).length} / {checklist.length} Groups Complete
          </span>
        </div>

        {/* 3 Pillars Status Bar */}
        <div className="grid sm:grid-cols-3 gap-3">
          <div
            className={`p-3.5 rounded-2xl border flex items-center justify-between transition-colors ${
              p1Satisfied
                ? "bg-[#122020] border-[#122020] text-[#9efc65]"
                : "bg-[var(--color-surface)] border-[var(--color-border)] text-[var(--color-text-muted)]"
            }`}
          >
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider">Pillar 1: Existence</div>
              <div className={`text-xs font-bold mt-0.5 ${p1Satisfied ? "text-white" : "text-[var(--color-text-primary)]"}`}>
                Charter / Accreditation
              </div>
            </div>
            {p1Satisfied ? (
              <CheckCircle2 className="w-4 h-4 text-[#9efc65] shrink-0" aria-hidden="true" />
            ) : (
              <AlertCircle className="w-4 h-4 text-amber-600 dark:text-[#fde589] shrink-0" aria-hidden="true" />
            )}
          </div>

          <div
            className={`p-3.5 rounded-2xl border flex items-center justify-between transition-colors ${
              p2Satisfied
                ? "bg-[#fde589]/40 border-[#f8c74a] text-[#122020] dark:bg-[#fde589]/15 dark:border-[#fde589]/35 dark:text-[#fde589]"
                : "bg-[var(--color-surface)] border-[var(--color-border)] text-[var(--color-text-muted)]"
            }`}
          >
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider">Pillar 2: Authority</div>
              <div className={`text-xs font-bold mt-0.5 ${p2Satisfied ? "text-[#122020] dark:text-white" : "text-[var(--color-text-primary)]"}`}>
                Resolution / Endorsement
              </div>
            </div>
            {p2Satisfied ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            ) : (
              <AlertCircle className="w-4 h-4 text-amber-600 dark:text-[#fde589] shrink-0" aria-hidden="true" />
            )}
          </div>

          <div
            className={`p-3.5 rounded-2xl border flex items-center justify-between transition-colors ${
              p3Satisfied
                ? "bg-[#ffbcfc]/40 border-[#ffbcfc] text-[#122020] dark:bg-[#ffbcfc]/15 dark:border-[#ffbcfc]/35 dark:text-[#ffbcfc]"
                : "bg-[var(--color-surface)] border-[var(--color-border)] text-[var(--color-text-muted)]"
            }`}
          >
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider">Pillar 3: Signatory KYC</div>
              <div className={`text-xs font-bold mt-0.5 ${p3Satisfied ? "text-[#122020] dark:text-white" : "text-[var(--color-text-primary)]"}`}>
                Signatory IDs & Selfie
              </div>
            </div>
            {p3Satisfied ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            ) : (
              <AlertCircle className="w-4 h-4 text-amber-600 dark:text-[#fde589] shrink-0" aria-hidden="true" />
            )}
          </div>
        </div>

        <div className="ot-anchor-dark p-4 rounded-2xl flex items-start gap-3 text-xs text-white/80 leading-relaxed">
          <Lock className="w-4 h-4 text-[#9efc65] shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <strong className="text-[#9efc65]">Hybrid Privacy & IPFS Provenance:</strong>{" "}
            Documents are encrypted at rest with AES-256-GCM and securely pinned to Pinata IPFS. Only verified hashes are anchored to the Polygon Amoy blockchain.
          </div>
        </div>
      </div>

      {/* Document Checklist Groups */}
      <div className="space-y-4">
        {checklist.map((group) => {
          const groupDocs = application.documents.filter((d) =>
            group.kinds.includes(d.kind)
          );
          const pillar = getPillarInfo(group);

          return (
            <div
              key={group.id}
              className={`ot-card rounded-3xl p-5 space-y-4 transition-colors ${
                group.satisfied
                  ? "border-emerald-600/40 dark:border-[#9efc65]/40"
                  : ""
              }`}
            >
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  {group.satisfied ? (
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-[#9efc65] shrink-0 mt-0.5" aria-hidden="true" />
                  ) : (
                    <AlertCircle className="w-5 h-5 text-amber-600 dark:text-[#fde589] shrink-0 mt-0.5" aria-hidden="true" />
                  )}
                  <div>
                    <div className="flex items-center gap-2 flex-wrap mb-1">
                      <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${pillar.badgeClass}`}>
                        {pillar.pillarTag}
                      </span>
                      <h3 className="text-sm font-bold text-[var(--color-text-primary)]">
                        {group.label}
                      </h3>
                    </div>
                    <p className="text-xs text-[var(--color-text-secondary)]">
                      {group.kinds.length > 1
                        ? "Upload at least ONE of the accepted document types below."
                        : "Mandatory requirement under Philippine verification standards."}
                    </p>
                  </div>
                </div>

                <span
                  className={`text-[11px] font-bold px-3 py-0.5 rounded-full self-start border ${
                    group.satisfied
                      ? "bg-[#122020] text-[#9efc65] border-[#122020] dark:bg-[#9efc65]/15 dark:border-[#9efc65]/35"
                      : "bg-[var(--color-surface)] text-[var(--color-text-secondary)] border-[var(--color-border)]"
                  }`}
                >
                  {group.satisfied ? "Satisfied" : "Required"}
                </span>
              </div>

              {/* Upload Controls per Kind in Group */}
              <div className="grid sm:grid-cols-2 gap-3">
                {group.kinds.map((kind) => {
                  const spec = requirements.documents.kinds[kind];
                  if (!spec) return null;
                  const existingForKind = application.documents.filter(
                    (d) => d.kind === kind
                  );
                  const canUploadMore =
                    spec.maxPerKind === 1 ||
                    existingForKind.length < spec.maxPerKind;
                  const isUploading = uploadingKind === kind;

                  return (
                    <div
                      key={kind}
                      className="p-3.5 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)] flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[var(--color-text-primary)] truncate">
                          {kind === "rep_id_front" && application.representative?.idType === "school_id"
                            ? "Institutional / School ID (front)"
                            : spec.label}
                        </div>
                        <div className="text-[11px] text-[var(--color-text-muted)] mt-0.5">
                          {spec.mimes
                            .map((m) => m.split("/")[1].toUpperCase())
                            .join(", ")}{" "}
                          · Max {spec.maxPerKind}{" "}
                          {spec.maxPerKind === 1 ? "file (replaces)" : "files"}
                        </div>
                      </div>

                      {canUploadMore && (
                        <label
                          className={`shrink-0 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold transition-colors cursor-pointer ${
                            isUploading
                              ? "bg-[var(--color-border)] text-[var(--color-text-muted)]"
                              : "bg-[#122020] hover:bg-[#1e2b2b] text-[#9efc65] dark:bg-[#9efc65] dark:hover:bg-[#b8fd8c] dark:text-[#0b0b0c]"
                          }`}
                        >
                          <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>
                            {isUploading
                              ? "Encrypting..."
                              : existingForKind.length > 0 &&
                                spec.maxPerKind === 1
                              ? "Replace"
                              : "Upload"}
                          </span>
                          <input
                            type="file"
                            accept={spec.mimes.join(",")}
                            disabled={isUploading}
                            onChange={(e) => handleUploadFile(kind, e)}
                            className="hidden"
                          />
                        </label>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Attached Documents in this Group */}
              {groupDocs.length > 0 && (
                <div className="space-y-2 pt-3 border-t border-[var(--color-border)]">
                  {groupDocs.map((doc) => {
                    const spec = requirements.documents.kinds[doc.kind];
                    return (
                      <div
                        key={doc.id}
                        className="p-3 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)] flex items-center justify-between gap-3"
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          <FileText className="w-4 h-4 text-[var(--color-text-primary)] shrink-0 mt-0.5" aria-hidden="true" />
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-[var(--color-text-primary)] truncate">
                              {doc.originalName || spec?.label || doc.kind}
                            </div>
                            <div className="text-[11px] text-[var(--color-text-muted)] font-mono truncate flex items-center gap-2 flex-wrap mt-0.5">
                              <span>{formatBytes(doc.size)} · SHA-256: {doc.sha256.slice(0, 14)}…</span>
                              {(() => {
                                const ipfsHref = getIpfsGatewayUrl(doc.ipfsCid);
                                return ipfsHref && doc.ipfsCid ? (
                                  <a
                                    href={ipfsHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-[10px] font-bold text-[#9efc65] bg-[#122020] px-2.5 py-0.5 rounded-full font-mono hover:bg-[#1e2b2b] transition-colors"
                                    title="View on IPFS Gateway"
                                  >
                                    <span>CID: {doc.ipfsCid.slice(0, 10)}…</span>
                                  </a>
                                ) : null;
                              })()}
                            </div>
                            {doc.reviewerNote && (
                              <div className="text-[11px] text-rose-600 dark:text-rose-400 font-medium mt-1">
                                Reviewer note: {doc.reviewerNote}
                              </div>
                            )}
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={deletingDocId === doc.id}
                          onClick={() => handleDeleteDocument(doc.id)}
                          aria-label={`Remove ${doc.originalName || doc.kind}`}
                          className="p-1.5 rounded-full text-[var(--color-text-muted)] hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 transition-colors shrink-0 cursor-pointer"
                          title="Remove document"
                        >
                          <Trash2 className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Bottom Navigation */}
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() =>
            router.push(
              `/organizations/new/${application.id}/representative`
            )
          }
          className="ot-btn-secondary px-4 py-2.5 text-xs inline-flex items-center gap-2 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          Previous Step
        </button>

        <button
          type="button"
          onClick={() =>
            router.push(`/organizations/new/${application.id}/governance`)
          }
          className="ot-btn-primary px-6 py-3 text-sm inline-flex items-center gap-2 cursor-pointer"
        >
          <span>Continue to Governance</span>
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
