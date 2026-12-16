"use client";

import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  ExternalLink,
  FileText,
  Link2,
  Mail,
  MapPin,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  Users,
  X,
  XCircle,
} from "lucide-react";
import api from "@/lib/api";
import { getExplorerTxUrl, getIpfsGatewayUrl } from "@/lib/config";
import toast from "react-hot-toast";
import {
  formatStatusLabel,
  OrgApplicationDocument,
  OrgApplicationStatus,
  OrgApplicationView,
} from "@/lib/orgApplications";

export interface AdminOrgDocumentView extends OrgApplicationDocument {
  label?: string;
  downloadPath?: string;
}

export interface AdminOrgApplicationView extends Omit<OrgApplicationView, "documents" | "review"> {
  typeLabel?: string;
  applicant?: {
    id: string;
    walletAddress?: string;
    displayName?: string;
    email?: string;
  } | null;
  documents: AdminOrgDocumentView[];
  flags: string[];
  dossierHash?: string | null;
  anchor?: {
    status: string;
    txHash?: string;
    attempts?: number;
  };
  review: {
    reviewer?: string | null;
    decision?: "approve" | "reject" | "needs_info";
    reviewedAt?: string;
    applicantMessage?: string;
    internalNotes?: string;
  };
  history: {
    at: string;
    actor?: string | null;
    action: string;
    note?: string;
  }[];
}

const ORG_TYPE_LABELS: Record<string, string> = {
  student_org: "Student Org",
  barangay: "Barangay",
  homeowners_association: "HOA",
  ngo: "NGO",
  cooperative: "Cooperative",
  church: "Church",
  sports_club: "Sports Club",
  startup: "Startup",
  family: "Family",
  fundraising: "Fundraising",
};

const FLAG_DESCRIPTIONS: Record<string, string> = {
  duplicate_registration_number:
    "Registration number matches another verified organization or active application.",
  duplicate_document_hash:
    "One or more uploaded documents share an identical SHA-256 digest with another application.",
  similar_existing_org_name:
    "Organization name closely matches an existing organization or pending application.",
  email_domain_mismatch:
    "Contact email domain does not match the institutional domain suffix expected for this category.",
};

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getStatusBadgeClass(status: OrgApplicationStatus): string {
  switch (status) {
    case "approved":
      return "bg-[#122020] text-[#9efc65] border-[#122020] dark:bg-[#9efc65]/15 dark:border-[#9efc65]/35";
    case "submitted":
    case "under_review":
      return "bg-[#ffbcfc]/40 text-[#122020] border-[#ffbcfc] dark:bg-[#ffbcfc]/15 dark:text-[#ffbcfc] dark:border-[#ffbcfc]/35";
    case "needs_info":
      return "bg-[#fde589]/50 text-[#122020] border-[#f8c74a] dark:bg-[#fde589]/15 dark:text-[#fde589] dark:border-[#fde589]/35";
    case "rejected":
    case "revoked":
      return "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30";
    default:
      return "bg-[var(--color-surface)] text-[var(--color-text-secondary)] border-[var(--color-border)]";
  }
}

interface Props {
  onStatsChanged?: () => void;
}

export default function AdminOrgVerificationsPanel({ onStatsChanged }: Props) {
  const [statusFilter, setStatusFilter] = useState<string>("queue");
  const [search, setSearch] = useState<string>("");
  const [page, setPage] = useState<number>(1);
  const [applications, setApplications] = useState<AdminOrgApplicationView[]>([]);
  const [total, setTotal] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);

  // Selected application drawer state
  const [selectedApp, setSelectedApp] = useState<AdminOrgApplicationView | null>(null);
  const [detailLoading, setDetailLoading] = useState<boolean>(false);
  const [openingDocId, setOpeningDocId] = useState<string | null>(null);

  // Review decision state
  const [decision, setDecision] = useState<"approve" | "needs_info" | "reject">("approve");
  const [applicantMessage, setApplicantMessage] = useState<string>("");
  const [internalNotes, setInternalNotes] = useState<string>("");
  const [docVerdicts, setDocVerdicts] = useState<
    Record<string, { status: "accepted" | "rejected"; reviewerNote: string }>
  >({});
  const [submittingReview, setSubmittingReview] = useState<boolean>(false);

  const loadApplications = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get("/admin/org-applications", {
        params: { status: statusFilter, search, page, limit: 15 },
      });
      setApplications(res.data.applications || []);
      setTotal(res.data.total || 0);
    } catch {
      toast.error("Failed to load verification applications");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search, page]);

  useEffect(() => {
    let cancelled = false;
    api
      .get("/admin/org-applications", {
        params: { status: statusFilter, search, page, limit: 15 },
      })
      .then((res) => {
        if (!cancelled) {
          setApplications(res.data.applications || []);
          setTotal(res.data.total || 0);
        }
      })
      .catch(() => {
        if (!cancelled) {
          toast.error("Failed to load verification applications");
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [statusFilter, search, page]);

  const initVerdictsFromApp = (app: AdminOrgApplicationView) => {
    const map: Record<string, { status: "accepted" | "rejected"; reviewerNote: string }> = {};
    for (const doc of app.documents || []) {
      map[doc.id] = {
        status: doc.status === "rejected" ? "rejected" : "accepted",
        reviewerNote: doc.reviewerNote || "",
      };
    }
    setDocVerdicts(map);
    setDecision("approve");
    setApplicantMessage(app.review?.applicantMessage || "");
    setInternalNotes(app.review?.internalNotes || "");
  };

  const inspectApplication = async (id: string) => {
    setDetailLoading(true);
    try {
      const res = await api.get(`/admin/org-applications/${id}`);
      const app: AdminOrgApplicationView = res.data.application ?? res.data;
      setSelectedApp(app);
      initVerdictsFromApp(app);
      setApplications((prev) => prev.map((a) => (a.id === app.id ? app : a)));
    } catch {
      toast.error("Failed to load application dossier");
    } finally {
      setDetailLoading(false);
    }
  };

  const handleOpenDocument = async (appId: string, docId: string, filename?: string) => {
    setOpeningDocId(docId);
    try {
      const res = await api.get(
        `/admin/org-applications/${appId}/documents/${docId}/file`,
        { responseType: "blob" }
      );
      const contentType = String(res.headers["content-type"] || "application/octet-stream");
      const blob = new Blob([res.data], { type: contentType });
      const blobUrl = URL.createObjectURL(blob);
      const win = window.open(blobUrl, "_blank", "noopener,noreferrer");
      if (!win) {
        const a = document.createElement("a");
        a.href = blobUrl;
        a.download = filename || "evidence";
        a.click();
      }
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
    } catch {
      toast.error("Failed to decrypt or load evidence document");
    } finally {
      setOpeningDocId(null);
    }
  };

  const handleSubmitReview = async () => {
    if (!selectedApp) return;

    if ((decision === "needs_info" || decision === "reject") && applicantMessage.trim().length < 10) {
      toast.error("Please provide a clear message to the applicant (at least 10 characters).");
      return;
    }

    const documentVerdictsPayload: Record<string, { status: "accepted" | "rejected"; reviewerNote: string }> = {};
    for (const d of selectedApp.documents || []) {
      documentVerdictsPayload[d.id] = {
        status: docVerdicts[d.id]?.status || "accepted",
        reviewerNote: docVerdicts[d.id]?.reviewerNote || "",
      };
    }

    if (
      decision === "approve" &&
      Object.values(documentVerdictsPayload).some((v) => v.status === "rejected")
    ) {
      toast.error(
        "Cannot approve while a document is marked rejected. Choose 'Request Changes' or accept all required documents."
      );
      return;
    }

    setSubmittingReview(true);
    try {
      const res = await api.post(`/admin/org-applications/${selectedApp.id}/review`, {
        decision,
        applicantMessage: applicantMessage.trim(),
        internalNotes: internalNotes.trim(),
        documentVerdicts: documentVerdictsPayload,
      });

      const updated: AdminOrgApplicationView = res.data.application ?? res.data;
      setSelectedApp(updated);
      toast.success(
        decision === "approve"
          ? `Approved & provisioned "${updated.basics.displayName || "Organization"}"`
          : decision === "needs_info"
          ? "Sent feedback requesting additional information"
          : "Application rejected"
      );
      await loadApplications();
      onStatsChanged?.();
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
        "Failed to submit review decision";
      toast.error(msg);
    } finally {
      setSubmittingReview(false);
    }
  };

  const totalPages = Math.ceil(total / 15);
  const canReview =
    selectedApp &&
    ["submitted", "under_review", "needs_info"].includes(selectedApp.status);

  const shortAddr = (addr?: string) =>
    addr ? `${addr.slice(0, 6)}…${addr.slice(-4)}` : "—";

  return (
    <div className="space-y-4">
      {/* ── Filters & Search ─────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="flex items-center gap-1 p-1 rounded-full bg-[var(--color-surface-card)] border border-[var(--color-border)] overflow-x-auto">
          {[
            { id: "queue", label: "Review Queue" },
            { id: "needs_info", label: "Needs Info" },
            { id: "approved", label: "Approved" },
            { id: "rejected", label: "Rejected" },
            { id: "revoked", label: "Revoked" },
            { id: "all", label: "All" },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => {
                setStatusFilter(f.id);
                setPage(1);
              }}
              className={`px-3 py-1 rounded-full text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                statusFilter === f.id
                  ? "bg-[#122020] text-[#9efc65] dark:bg-[#9efc65] dark:text-[#0b0b0c]"
                  : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="relative flex-1 min-w-52">
          <Search className="w-4 h-4 text-[var(--color-text-muted)] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
          <input
            className="ot-input w-full pl-11 pr-4 py-2 text-xs rounded-full"
            placeholder="Search by org name, registration #, or representative..."
            aria-label="Search verification applications"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </div>

        <button
          type="button"
          onClick={loadApplications}
          className="ot-btn-secondary px-3.5 py-2 text-xs flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" /> Refresh
        </button>

        <span className="text-xs text-[var(--color-text-muted)] font-medium ml-auto">
          {total} applications
        </span>
      </div>

      {/* ── Applications Table ───────────────────────────────────────────── */}
      <div className="ot-table-container">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[var(--color-surface)] border-b border-[var(--color-border)] text-[var(--color-text-muted)] text-[11px] font-bold uppercase tracking-wider">
                <th className="p-3.5 pl-4">Organization</th>
                <th className="p-3.5">Category & Tier</th>
                <th className="p-3.5">Representative</th>
                <th className="p-3.5">Evidence</th>
                <th className="p-3.5">Risk Flags</th>
                <th className="p-3.5">Submitted</th>
                <th className="p-3.5">Status</th>
                <th className="p-3.5 pr-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--color-border)]">
              {loading ? (
                <tr>
                  <td colSpan={8} className="text-center py-10 text-[var(--color-text-muted)] text-xs">
                    Loading verification applications...
                  </td>
                </tr>
              ) : applications.length === 0 ? (
                <tr>
                  <td colSpan={8} className="text-center py-10 text-[var(--color-text-muted)] text-xs">
                    No organization applications match this filter.
                  </td>
                </tr>
              ) : (
                applications.map((app) => {
                  const dateVal = app.submittedAt || app.updatedAt;
                  return (
                    <tr
                      key={app.id}
                      className="hover:bg-[var(--color-surface)]/70 transition-colors cursor-pointer"
                      onClick={() => inspectApplication(app.id)}
                    >
                      <td className="p-3.5 pl-4">
                        <p className="font-semibold text-[var(--color-text-primary)] text-xs">
                          {app.basics.displayName || "Untitled Draft"}
                        </p>
                        <p className="text-[11px] text-[var(--color-text-muted)] truncate max-w-52">
                          {app.basics.legalName || app.basics.registrationNumber || `ID: ${app.id.slice(-8)}`}
                        </p>
                      </td>
                      <td className="p-3.5">
                        <div className="flex items-center gap-1.5">
                          <span className="px-2.5 py-0.5 rounded-full bg-[var(--color-surface)] text-[var(--color-text-secondary)] border border-[var(--color-border)] text-[10px] uppercase font-semibold">
                            {app.typeLabel || ORG_TYPE_LABELS[app.type] || app.type}
                          </span>
                          <span className="text-[10px] text-[var(--color-text-muted)] uppercase font-medium">
                            {app.tier || "standard"}
                          </span>
                        </div>
                      </td>
                      <td className="p-3.5">
                        <p className="text-xs font-medium text-[var(--color-text-primary)]">
                          {app.representative.fullName || app.applicant?.displayName || "—"}
                        </p>
                        <p className="text-[10px] text-[var(--color-text-muted)]">
                          {app.representative.position || shortAddr(app.applicant?.walletAddress)}
                        </p>
                      </td>
                      <td className="p-3.5">
                        <span className="inline-flex items-center gap-1 text-[var(--color-text-primary)] font-medium">
                          <FileText className="w-3.5 h-3.5 text-[var(--color-text-muted)]" aria-hidden="true" />
                          {app.documents?.length || 0} file{(app.documents?.length || 0) === 1 ? "" : "s"}
                        </span>
                      </td>
                      <td className="p-3.5">
                        {app.flags && app.flags.length > 0 ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#fde589]/50 text-[#122020] border border-[#f8c74a] dark:bg-[#fde589]/15 dark:text-[#fde589] dark:border-[#fde589]/35 text-[10px] font-bold">
                            <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                            {app.flags.length} flag{app.flags.length > 1 ? "s" : ""}
                          </span>
                        ) : (
                          <span className="text-[11px] text-emerald-700 dark:text-[#9efc65] font-medium">Clean</span>
                        )}
                      </td>
                      <td className="p-3.5 text-[var(--color-text-muted)] font-mono text-[11px] whitespace-nowrap">
                        {dateVal ? new Date(dateVal).toLocaleDateString() : "—"}
                      </td>
                      <td className="p-3.5">
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-full border text-[10px] font-bold ${getStatusBadgeClass(
                            app.status
                          )}`}
                        >
                          {formatStatusLabel(app.status)}
                        </span>
                      </td>
                      <td className="p-3.5 pr-4 text-right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            inspectApplication(app.id);
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#122020] hover:bg-[#1e2b2b] text-[#9efc65] dark:bg-[#9efc65] dark:hover:bg-[#b8fd8c] dark:text-[#0b0b0c] text-xs font-bold transition-colors cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" aria-hidden="true" /> Inspect
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── Pagination ───────────────────────────────────────────────────── */}
      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-3 pt-2">
          <button
            type="button"
            disabled={page === 1}
            onClick={() => setPage((p) => p - 1)}
            className="ot-btn-secondary px-3.5 py-1.5 text-xs disabled:opacity-40 flex items-center gap-1 cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" /> Prev
          </button>
          <span className="text-xs text-[var(--color-text-muted)] font-mono">
            Page {page} of {totalPages}
          </span>
          <button
            type="button"
            disabled={page === totalPages}
            onClick={() => setPage((p) => p + 1)}
            className="ot-btn-secondary px-3.5 py-1.5 text-xs disabled:opacity-40 flex items-center gap-1 cursor-pointer"
          >
            Next <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* ── Dossier Inspection Modal / Drawer ────────────────────────────── */}
      {(selectedApp || detailLoading) && createPortal(
        <div className="fixed inset-0 z-50 flex justify-end bg-[#0b0b0c]/75 backdrop-blur-xs">
          <div className="w-full max-w-3xl bg-[var(--color-bg)] border-l border-[var(--color-border)] text-[var(--color-text-primary)] h-full overflow-y-auto flex flex-col shadow-2xl">
            {/* Drawer Header */}
            <div className="sticky top-0 z-10 flex items-center justify-between px-6 py-4 bg-[var(--color-surface-card)]/95 backdrop-blur-md border-b border-[var(--color-border)]">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-bold text-[var(--color-text-primary)]">
                    {selectedApp?.basics.displayName || "Loading Application..."}
                  </h2>
                  {selectedApp && (
                    <span
                      className={`px-2.5 py-0.5 rounded-full border text-[10px] font-bold ${getStatusBadgeClass(
                        selectedApp.status
                      )}`}
                    >
                      {formatStatusLabel(selectedApp.status)}
                    </span>
                  )}
                </div>
                {selectedApp && (
                  <p className="text-[11px] text-[var(--color-text-muted)] font-mono mt-0.5">
                    Application ID: {selectedApp.id} · Tier: {(selectedApp.tier || "standard").toUpperCase()}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedApp(null)}
                aria-label="Close application dossier"
                className="w-8 h-8 rounded-full bg-[var(--color-surface)] border border-[var(--color-border)] flex items-center justify-center text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {detailLoading || !selectedApp ? (
              <div className="flex-1 flex items-center justify-center py-20 text-xs text-[var(--color-text-secondary)]">
                Loading encrypted dossier...
              </div>
            ) : (
              <div className="p-6 space-y-5">
                {/* Risk / Duplicate Flags Alert */}
                {selectedApp.flags && selectedApp.flags.length > 0 && (
                  <div className="p-4 rounded-2xl border border-[#f8c74a] bg-[#fde589]/35 dark:bg-[#fde589]/10 dark:border-[#fde589]/35 space-y-2">
                    <div className="flex items-center gap-2 text-[#122020] dark:text-[#fde589] text-xs font-bold">
                      <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
                      Automated Risk & Duplicate Signals Detected ({selectedApp.flags.length})
                    </div>
                    <ul className="space-y-1 text-xs text-[#122020]/90 dark:text-white/85 pl-6 list-disc">
                      {selectedApp.flags.map((flag) => (
                        <li key={flag}>
                          <span className="font-mono font-bold">{flag}:</span>{" "}
                          {FLAG_DESCRIPTIONS[flag] || "Requires manual verification."}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Section 1: Organization Basics & Address */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="ot-card rounded-2xl p-4 space-y-2.5">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--color-text-muted)] flex items-center gap-1.5">
                      <Building2 className="w-3.5 h-3.5" aria-hidden="true" /> Organization Profile
                    </h3>
                    <div className="space-y-1.5 text-xs">
                      <div className="flex justify-between gap-2">
                        <span className="text-[var(--color-text-muted)]">Display Name:</span>
                        <span className="text-[var(--color-text-primary)] font-semibold text-right">
                          {selectedApp.basics.displayName || "—"}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-[var(--color-text-muted)]">Legal / Official Name:</span>
                        <span className="text-[var(--color-text-primary)] text-right">
                          {selectedApp.basics.legalName || "—"}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-[var(--color-text-muted)]">Category:</span>
                        <span className="text-[var(--color-text-primary)]">
                          {selectedApp.typeLabel || ORG_TYPE_LABELS[selectedApp.type] || selectedApp.type}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-[var(--color-text-muted)]">Registration #:</span>
                        <span className="text-[var(--color-text-primary)] font-mono">
                          {selectedApp.basics.registrationNumber || "—"}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-[var(--color-text-muted)]">Year Established:</span>
                        <span className="text-[var(--color-text-primary)]">
                          {selectedApp.basics.yearEstablished || "—"}
                        </span>
                      </div>
                    </div>
                    {selectedApp.basics.mission && (
                      <div className="pt-2.5 border-t border-[var(--color-border)]">
                        <p className="text-[11px] font-semibold text-[var(--color-text-muted)] mb-0.5">
                          Mission / Description
                        </p>
                        <p className="text-xs text-[var(--color-text-secondary)] leading-relaxed">
                          {selectedApp.basics.mission}
                        </p>
                      </div>
                    )}
                    {selectedApp.basics.intendedUse && (
                      <div className="pt-2.5 border-t border-[var(--color-border)]">
                        <p className="text-[11px] font-semibold text-[var(--color-text-muted)] mb-0.5">
                          Intended Use on ChainBudget
                        </p>
                        <p className="text-xs text-[var(--color-text-secondary)] leading-relaxed">
                          {selectedApp.basics.intendedUse}
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="ot-card rounded-2xl p-4 space-y-2.5">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--color-text-muted)] flex items-center gap-1.5">
                      <UserCheck className="w-3.5 h-3.5" aria-hidden="true" /> Representative & Contact
                    </h3>
                    <div className="space-y-1.5 text-xs">
                      <div className="flex justify-between gap-2">
                        <span className="text-[var(--color-text-muted)]">Full Name:</span>
                        <span className="text-[var(--color-text-primary)] font-semibold">
                          {selectedApp.representative.fullName || "—"}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-[var(--color-text-muted)]">Role / Title:</span>
                        <span className="text-[var(--color-text-primary)]">
                          {selectedApp.representative.position || "—"}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-[var(--color-text-muted)]">ID Presented:</span>
                        <span className="text-[var(--color-text-primary)] font-mono">
                          {selectedApp.representative.idType || "ID"} (••••
                          {selectedApp.representative.idLast4 || "—"})
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-[var(--color-text-muted)]">Applicant Wallet:</span>
                        <span className="text-[var(--color-text-secondary)] font-mono">
                          {shortAddr(selectedApp.applicant?.walletAddress)}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2 items-center">
                        <span className="text-[var(--color-text-muted)]">Verified Email:</span>
                        <span className="text-[var(--color-text-primary)] flex items-center gap-1">
                          <Mail className="w-3 h-3 text-emerald-600 dark:text-[#9efc65]" aria-hidden="true" />
                          {selectedApp.contact?.email || selectedApp.applicant?.email || "—"}
                        </span>
                      </div>
                    </div>

                    <div className="pt-2.5 border-t border-[var(--color-border)] space-y-1 text-xs">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--color-text-muted)] flex items-center gap-1">
                        <MapPin className="w-3 h-3" aria-hidden="true" /> Principal Address
                      </p>
                      <p className="text-[var(--color-text-secondary)]">
                        {[
                          selectedApp.address.street,
                          selectedApp.address.barangay,
                          selectedApp.address.city,
                          selectedApp.address.province,
                          selectedApp.address.region,
                          selectedApp.address.postalCode,
                        ]
                          .filter(Boolean)
                          .join(", ") || "—"}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Section 2: Governance & Cryptographic Dossier */}
                <div className="ot-card rounded-2xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--color-text-muted)] flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5" aria-hidden="true" /> Multi-Sig Governance & Co-Officers
                    </h3>
                    <div className="flex items-center gap-2 text-xs">
                      <span className="px-2.5 py-0.5 rounded-full bg-[var(--color-surface)] border border-[var(--color-border)] text-[var(--color-text-primary)]">
                        Quorum: <strong>{selectedApp.governance.requiredApprovals || 1}</strong> approver(s)
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full bg-[var(--color-surface)] border border-[var(--color-border)] text-[var(--color-text-primary)] font-mono">
                        High-Value: ₱{(selectedApp.governance.highValueThreshold || 10000).toLocaleString()}
                      </span>
                    </div>
                  </div>

                  {selectedApp.governance.officers && selectedApp.governance.officers.length > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {selectedApp.governance.officers.map((off, idx) => (
                        <div
                          key={idx}
                          className="p-3 rounded-xl bg-[var(--color-surface)] border border-[var(--color-border)] text-xs flex items-center justify-between"
                        >
                          <div>
                            <p className="font-semibold text-[var(--color-text-primary)]">{off.name}</p>
                            <p className="text-[11px] text-[var(--color-text-secondary)]">
                              {off.roleLabel || "Officer"} · {off.email}
                            </p>
                          </div>
                          <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-[#122020] text-[#9efc65]">
                            L{off.roleLevel}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-[var(--color-text-muted)]">
                      No additional co-officers listed (single-approver light governance).
                    </p>
                  )}

                  {selectedApp.dossierHash && (
                    <div className="pt-2.5 border-t border-[var(--color-border)] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="text-[var(--color-text-muted)] break-all">
                        Dossier Keccak-256:{" "}
                        <code className="text-[var(--color-text-primary)] font-mono">{selectedApp.dossierHash}</code>
                      </span>
                      {selectedApp.anchor?.txHash && (
                        <a
                          href={getExplorerTxUrl(selectedApp.anchor.txHash)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#122020] text-[#9efc65] hover:bg-[#1e2b2b] font-mono font-bold transition-colors"
                        >
                          <Link2 className="w-3 h-3" aria-hidden="true" />
                          Anchored ({selectedApp.anchor.txHash.slice(0, 10)}…)
                        </a>
                      )}
                    </div>
                  )}
                </div>

                {/* Section 3: Encrypted Evidence Vault Documents */}
                <div className="ot-card rounded-2xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--color-text-muted)] flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5" aria-hidden="true" /> Private Encrypted Evidence ({selectedApp.documents?.length || 0})
                    </h3>
                    <span className="text-[11px] text-[var(--color-text-muted)]">
                      AES-256-GCM Encrypted · Every access is audit-logged
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {(selectedApp.documents || []).map((doc) => {
                      const v = docVerdicts[doc.id] || {
                        status: doc.status === "rejected" ? "rejected" : "accepted",
                        reviewerNote: doc.reviewerNote || "",
                      };
                      const ipfsHref = getIpfsGatewayUrl(doc.ipfsCid);
                      return (
                        <div
                          key={doc.id}
                          className="p-3.5 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)] space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <p className="text-xs font-bold text-[var(--color-text-primary)]">
                                {doc.label || doc.kind}
                              </p>
                              <div className="flex items-center gap-2 flex-wrap text-[11px] text-[var(--color-text-muted)] font-mono mt-0.5">
                                <span>{doc.originalName || "evidence"} · {formatBytes(doc.size)} · SHA-256: {doc.sha256.slice(0, 12)}…</span>
                                {ipfsHref && doc.ipfsCid && (
                                  <a
                                    href={ipfsHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-[var(--color-text-primary)] underline font-semibold"
                                  >
                                    <ExternalLink className="w-3 h-3" aria-hidden="true" />
                                    IPFS ({doc.ipfsCid.slice(0, 8)}…)
                                  </a>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  handleOpenDocument(selectedApp.id, doc.id, doc.originalName)
                                }
                                disabled={openingDocId === doc.id}
                                className="px-3 py-1 rounded-full bg-[#122020] hover:bg-[#1e2b2b] text-[#9efc65] text-xs font-bold flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
                              >
                                <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                                {openingDocId === doc.id ? "Decrypting..." : "View Document"}
                              </button>

                              {canReview ? (
                                <div className="flex items-center rounded-full border border-[var(--color-border)] overflow-hidden text-[11px] bg-[var(--color-surface-card)]">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setDocVerdicts((prev) => ({
                                        ...prev,
                                        [doc.id]: { ...v, status: "accepted" },
                                      }))
                                    }
                                    className={`px-2.5 py-1 font-bold transition-colors cursor-pointer ${
                                      v.status === "accepted"
                                        ? "bg-[#9efc65] text-[#0b0b0c]"
                                        : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
                                    }`}
                                  >
                                    Accept
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setDocVerdicts((prev) => ({
                                        ...prev,
                                        [doc.id]: { ...v, status: "rejected" },
                                      }));
                                      if (decision === "approve") setDecision("needs_info");
                                    }}
                                    className={`px-2.5 py-1 font-bold transition-colors cursor-pointer ${
                                      v.status === "rejected"
                                        ? "bg-rose-500 text-white"
                                        : "text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
                                    }`}
                                  >
                                    Flag / Reject
                                  </button>
                                </div>
                              ) : (
                                <span
                                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                    doc.status === "accepted"
                                      ? "bg-[#122020] text-[#9efc65]"
                                      : doc.status === "rejected"
                                      ? "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                                      : "bg-[var(--color-surface-card)] text-[var(--color-text-muted)] border border-[var(--color-border)]"
                                  }`}
                                >
                                  {doc.status}
                                </span>
                              )}
                            </div>
                          </div>

                          {(canReview && v.status === "rejected") || doc.reviewerNote ? (
                            <div>
                              {canReview ? (
                                <input
                                  type="text"
                                  placeholder="Note for applicant explaining why this document needs replacement..."
                                  value={v.reviewerNote}
                                  onChange={(e) =>
                                    setDocVerdicts((prev) => ({
                                      ...prev,
                                      [doc.id]: { ...v, reviewerNote: e.target.value },
                                    }))
                                  }
                                  className="ot-input w-full py-1.5 text-xs border-rose-500/50"
                                />
                              ) : (
                                <p className="text-[11px] text-rose-600 dark:text-rose-400 font-medium">
                                  Note: {doc.reviewerNote}
                                </p>
                              )}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Section 4: Super-Admin Review Decision Form */}
                {canReview && (
                  <div className="ot-card rounded-3xl p-5 space-y-4">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--color-text-primary)] flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-[#9efc65]" aria-hidden="true" /> Verification Decision
                    </h3>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <button
                        type="button"
                        onClick={() => setDecision("approve")}
                        className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${
                          decision === "approve"
                            ? "border-[#122020] bg-[#122020] text-white dark:border-[#9efc65]"
                            : "border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
                        }`}
                      >
                        <div className={`flex items-center gap-1.5 text-xs font-bold ${
                          decision === "approve" ? "text-[#9efc65]" : "text-emerald-700 dark:text-[#9efc65]"
                        }`}>
                          <CheckCircle2 className="w-4 h-4" aria-hidden="true" /> Approve & Provision
                        </div>
                        <p className={`text-[11px] mt-1 ${
                          decision === "approve" ? "text-white/75" : "text-[var(--color-text-muted)]"
                        }`}>
                          Creates verified Organization, seeds budgets, & anchors dossier hash on-chain.
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() => setDecision("needs_info")}
                        className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${
                          decision === "needs_info"
                            ? "border-[#f8c74a] bg-[#fde589]/45 text-[#122020] dark:bg-[#fde589]/15 dark:text-white"
                            : "border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
                        }`}
                      >
                        <div className="flex items-center gap-1.5 text-xs font-bold text-amber-700 dark:text-[#fde589]">
                          <Clock className="w-4 h-4" aria-hidden="true" /> Request Changes
                        </div>
                        <p className="text-[11px] text-[var(--color-text-secondary)] mt-1">
                          Unlocks application so the applicant can replace flagged documents & resubmit.
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() => setDecision("reject")}
                        className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${
                          decision === "reject"
                            ? "border-rose-500 bg-rose-500/15 text-[var(--color-text-primary)]"
                            : "border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
                        }`}
                      >
                        <div className="flex items-center gap-1.5 text-xs font-bold text-rose-600 dark:text-rose-400">
                          <XCircle className="w-4 h-4" aria-hidden="true" /> Reject Application
                        </div>
                        <p className="text-[11px] text-[var(--color-text-secondary)] mt-1">
                          Declines the application and schedules encrypted evidence for retention cleanup.
                        </p>
                      </button>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-[var(--color-text-primary)] mb-1.5">
                        Message to Applicant{" "}
                        {decision !== "approve" && <span className="text-rose-500">*</span>}
                      </label>
                      <textarea
                        rows={3}
                        value={applicantMessage}
                        onChange={(e) => setApplicantMessage(e.target.value)}
                        placeholder={
                          decision === "approve"
                            ? "Optional welcome note or verification remarks..."
                            : "Explain clearly what documents or details need correction (min 10 chars)..."
                        }
                        className="ot-input w-full text-xs"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-[var(--color-text-secondary)] mb-1.5">
                        Internal Admin Notes (Super-Admin only, never shown to applicant)
                      </label>
                      <textarea
                        rows={2}
                        value={internalNotes}
                        onChange={(e) => setInternalNotes(e.target.value)}
                        placeholder="Internal verification trail notes (e.g., checked SEC CRS / OSAS roster)..."
                        className="ot-input w-full text-xs"
                      />
                    </div>

                    <div className="flex justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setSelectedApp(null)}
                        className="ot-btn-secondary px-4 py-2 text-xs cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={submittingReview}
                        onClick={handleSubmitReview}
                        className={`px-5 py-2 rounded-full text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer ${
                          decision === "approve"
                            ? "bg-[#9efc65] hover:bg-[#b8fd8c] text-[#0b0b0c]"
                            : decision === "needs_info"
                            ? "bg-[#fde589] hover:bg-[#f8c74a] text-[#122020]"
                            : "bg-rose-600 hover:bg-rose-500 text-white"
                        }`}
                      >
                        {submittingReview
                          ? "Processing..."
                          : decision === "approve"
                          ? "Confirm Approval & Provision Org"
                          : decision === "needs_info"
                          ? "Send Change Request"
                          : "Confirm Rejection"}
                      </button>
                    </div>
                  </div>
                )}

                {/* Section 5: Application History Timeline */}
                {selectedApp.history && selectedApp.history.length > 0 && (
                  <div className="ot-card rounded-2xl p-4 space-y-3">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--color-text-muted)]">
                      Application Timeline
                    </h3>
                    <div className="space-y-2.5">
                      {selectedApp.history.map((item, idx) => (
                        <div
                          key={idx}
                          className="flex items-start justify-between gap-3 py-2 border-b border-[var(--color-border)] last:border-b-0 text-xs"
                        >
                          <div>
                            <span className="font-mono uppercase text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-[var(--color-surface)] border border-[var(--color-border)] text-[var(--color-text-primary)]">
                              {item.action}
                            </span>
                            {item.note && (
                              <p className="text-[var(--color-text-secondary)] mt-1">{item.note}</p>
                            )}
                          </div>
                          <span className="text-[11px] text-[var(--color-text-muted)] font-mono whitespace-nowrap">
                            {new Date(item.at).toLocaleString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
