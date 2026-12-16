"use client";

import React, { useEffect, useState, useRef, useMemo } from "react";
import Portal from "@/components/Portal";
import { useAuth } from "@/context/AuthContext";
import { ethers } from "ethers";
import ChainBudgetABI from "@/lib/ChainBudget.json";
import {
  ArrowUpRight,
  ArrowDownRight,
  X,
  Paperclip,
  Upload,
  FileText,
  Receipt,
  Image as ImageIcon,
  ExternalLink,
  CheckCircle2,
  Loader2,
  Clock,
  ChevronDown,
  Send,
  ShieldCheck,
  Link2,
  XCircle,
  Download,
  Sparkles,
  AlertTriangle,
  Plus,
} from "lucide-react";
import confetti from "canvas-confetti";
import toast from "react-hot-toast";
import api from "@/lib/api";
import TableSkeleton from "@/components/TableSkeleton";
import TxExplorerModal from "@/components/TxExplorerModal";
import TransactionFilterBar from "@/components/TransactionFilterBar";
import CustomSelect from "@/components/CustomSelect";
import { exportToCSV, exportToPDF } from "@/lib/exportUtils";
import {
  BACKEND_URL,
  MASTER_CONTRACT_ADDRESS,
  PRIMARY_RPC_URL,
  TARGET_CHAIN_ID,
  TARGET_CHAIN_ID_HEX,
  TARGET_CHAIN_NAME,
} from "@/lib/config";
import { getSafeHref } from "@/lib/urlValidation";
import { readScopedCache, writeScopedCache } from "@/lib/cache";
import { getErrorMessage } from "@/lib/utils";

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

interface SubmittedByUser {
  _id?: string;
  displayName?: string;
  walletAddress?: string;
}

interface Transaction {
  _id: string;
  description: string;
  amount: number;
  type: "income" | "expense";
  category?: string;
  createdAt: string;
  updatedAt?: string;
  status: "approved" | "pending_approval" | "requested" | "rejected" | "cancelled";
  urgency?: "normal" | "urgent";
  isRecordedOnChain: boolean;
  isHighValue?: boolean;
  blockchainTxHash?: string;
  approvalCount?: number;
  organization?: { requiredApprovals?: number; highValueThreshold?: number };
  submittedBy?: SubmittedByUser;
  documentUrl?: string;
  documentHash?: string;
  referenceNumber?: string;
  isEscrow?: boolean;
  escrowStatus?: string;
  payerApproved?: boolean;
  payeeApproved?: boolean;
  executed?: boolean;
  onChainTxId?: string;
}

interface TransactionsResponse {
  transactions?: Transaction[];
  total?: number;
}

interface CreateTxForm {
  type: "income" | "expense";
  amount: string;
  description: string;
  category: string;
  referenceNumber: string;
  notes: string;
  urgency: "normal" | "urgent";
  isEscrow?: boolean;
}

interface UploadedFile {
  documentUrl: string;
  documentHash: string;
  originalName: string;
  mimeType: string;
  size: number;
}

interface BudgetItem {
  _id: string;
  name: string;
  allocated: number;
  spent: number;
  color?: string;
}

interface AiScanReceiptResponse {
  totalAmount?: number | string;
  merchant?: string;
  suggestedCategory?: string;
}

interface ProcessRequestResponse {
  transaction: Transaction;
  message?: string;
}

function getOrgId(org?: string | UserOrgRef): string | undefined {
  if (!org) return undefined;
  return typeof org === "string" ? org : org._id;
}

async function ensureConfiguredChain(): Promise<void> {
  if (typeof window === "undefined" || !window.ethereum) return;
  try {
    await window.ethereum.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: TARGET_CHAIN_ID_HEX }],
    });
  } catch (switchError: unknown) {
    const code =
      typeof switchError === "object" && switchError !== null && "code" in switchError
        ? (switchError as { code?: number }).code
        : undefined;
    if (code === 4902) {
      await window.ethereum.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: TARGET_CHAIN_ID_HEX,
            chainName: TARGET_CHAIN_NAME,
            rpcUrls: [PRIMARY_RPC_URL],
            nativeCurrency: { name: "POL", symbol: "POL", decimals: 18 },
          },
        ],
      });
    }
  }
}

export default function TransactionsPage() {
  const { user, activeOrgId } = useAuth();
  const userId = user?.id;
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [isExporting, setIsExporting] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [filters, setFilters] = useState<{
    search: string;
    type: string;
    status: string;
    range: string;
  }>({
    search: "",
    type: "",
    status: "",
    range: "all",
  });
  const [activeTab, setActiveTab] = useState<"expense" | "income">("expense");
  const [selectedExplorerHash, setSelectedExplorerHash] = useState<string | null>(null);
  const [expandedTxId, setExpandedTxId] = useState<string | null>(null);
  const [expenseData, setExpenseData] = useState<CreateTxForm>({
    type: "expense",
    amount: "",
    description: "",
    category: "",
    referenceNumber: "",
    notes: "",
    urgency: "normal",
  });
  const [incomeData, setIncomeData] = useState<CreateTxForm>({
    type: "income",
    amount: "",
    description: "",
    category: "",
    referenceNumber: "",
    notes: "",
    urgency: "normal",
  });

  const formData = activeTab === "expense" ? expenseData : incomeData;
  const setFormData = activeTab === "expense" ? setExpenseData : setIncomeData;

  const [budgets, setBudgets] = useState<BudgetItem[]>([]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadedFile, setUploadedFile] = useState<UploadedFile | null>(null);
  const [rawFile, setRawFile] = useState<File | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const [isAiScanning, setIsAiScanning] = useState(false);
  const [aiScanSuccess, setAiScanSuccess] = useState(false);

  const attachFileInputRef = useRef<HTMLInputElement>(null);
  const [attachingTxId, setAttachingTxId] = useState<string | null>(null);
  const [isAttaching, setIsAttaching] = useState(false);

  const [previewReceipt, setPreviewReceipt] = useState<{
    url: string;
    title: string;
    txId: string;
    documentHash?: string;
  } | null>(null);
  const [receiptLoadError, setReceiptLoadError] = useState(false);

  const memberships = (user?.memberships || []) as UserMembership[];
  const userMembership = memberships.find((m) => getOrgId(m.organization) === activeOrgId);
  const userRoleLevel = user?.isSuperAdmin ? 1 : userMembership?.roleLevel || 4;
  const canExport = userRoleLevel <= 2;
  const canRecordOrRequest = userRoleLevel <= 3;
  const canDirectRecord = userRoleLevel <= 2;

  useEffect(() => {
    if (!activeOrgId) return;

    let isCancelled = false;
    const orgId = activeOrgId;

    const fetchTransactions = async () => {
      await Promise.resolve();
      if (isCancelled) return;

      if (filters.range === "all") {
        const cached = readScopedCache<Transaction[]>("session", "transactions", userId, orgId);
        if (cached) {
          setTransactions(cached);
          setLoading(false);
        } else {
          setTransactions([]);
          setLoading(true);
        }
      }

      try {
        setPageError(null);
        const [txRes, budgetRes] = await Promise.all([
          api.get<TransactionsResponse>("/transactions", {
            params: {
              orgId,
              limit: 100,
              range: filters.range !== "all" ? filters.range : undefined,
            },
          }),
          canRecordOrRequest
            ? api
                .get<BudgetItem[]>("/budget", { params: { orgId } })
                .catch(() => ({ data: [] as BudgetItem[] }))
            : Promise.resolve({ data: [] as BudgetItem[] }),
        ]);

        if (!isCancelled) {
          const data = txRes.data.transactions || [];
          setTransactions(data);
          if (filters.range === "all") {
            writeScopedCache("session", "transactions", userId, orgId, data);
          }
          setBudgets(budgetRes.data || []);
        }
      } catch (err: unknown) {
        console.error("Failed to fetch transactions:", err);
        if (!isCancelled) {
          setPageError(getErrorMessage(err, "Failed to load transactions"));
        }
      } finally {
        if (!isCancelled) {
          setLoading(false);
        }
      }
    };

    void fetchTransactions();

    return () => {
      isCancelled = true;
    };
  }, [activeOrgId, userId, filters.range, canRecordOrRequest]);

  const filteredTxs = useMemo(() => {
    let result = transactions;
    if (filters.search) {
      const q = filters.search.toLowerCase();
      result = result.filter(
        (tx) =>
          tx.description.toLowerCase().includes(q) ||
          (tx.referenceNumber && tx.referenceNumber.toLowerCase().includes(q))
      );
    }
    if (filters.type) {
      result = result.filter((tx) => tx.type === filters.type);
    }
    if (filters.status) {
      result = result.filter((tx) => tx.status === filters.status);
    }
    if (filters.range && filters.range !== "all") {
      const now = new Date();
      const since = new Date();
      if (filters.range === "24h") since.setDate(now.getDate() - 1);
      else if (filters.range === "7d") since.setDate(now.getDate() - 7);
      else if (filters.range === "30d") since.setDate(now.getDate() - 30);
      else if (filters.range === "90d") since.setDate(now.getDate() - 90);
      else if (filters.range === "1year") since.setFullYear(now.getFullYear() - 1);
      result = result.filter((tx) => new Date(tx.createdAt) >= since);
    }
    return result;
  }, [transactions, filters]);

  const closeModal = () => {
    setShowCreateModal(false);
    setError(null);
    setUploadError(null);
    setUploadedFile(null);
    setRawFile(null);
    setAiScanSuccess(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
    setExpenseData({
      type: "expense",
      amount: "",
      description: "",
      category: "",
      referenceNumber: "",
      notes: "",
      urgency: "normal",
      isEscrow: false,
    });
    setIncomeData({
      type: "income",
      amount: "",
      description: "",
      category: "",
      referenceNumber: "",
      notes: "",
      urgency: "normal",
      isEscrow: false,
    });
    setActiveTab("expense");
  };

  const handleExport = async (format: "pdf" | "csv") => {
    setIsExporting(true);
    try {
      const headers = ["Date", "Description", "Type", "Amount", "Status", "Category"];
      const rows = filteredTxs.map((t) => [
        new Date(t.createdAt).toLocaleDateString(),
        t.description,
        t.type,
        t.amount.toString(),
        t.status,
        t.category || "—",
      ]);

      if (format === "pdf") {
        const title = `Transactions Report - ${new Date().toLocaleDateString()}`;
        exportToPDF(headers, rows, title, "Transactions_Report");
        toast.success("Exported to PDF successfully");
      } else {
        exportToCSV(headers, rows, "Transactions_Report");
        toast.success("Exported to CSV successfully");
      }
    } catch {
      toast.error(`Failed to export to ${format.toUpperCase()}`);
    } finally {
      setIsExporting(false);
    }
  };

  const processUploadedFile = async (file: File) => {
    const maxSize = 5 * 1024 * 1024;
    if (file.size > maxSize) {
      setUploadError("File is too large. Maximum size is 5 MB.");
      return;
    }

    setIsUploading(true);
    setUploadError(null);
    setUploadedFile(null);
    setRawFile(file);

    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await api.post<UploadedFile>("/upload", fd, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setUploadedFile(res.data);
    } catch (err: unknown) {
      setUploadError(getErrorMessage(err, "Upload failed. Please try again."));
      if (fileInputRef.current) fileInputRef.current.value = "";
    } finally {
      setIsUploading(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void processUploadedFile(file);
    }
  };

  const handleAiAutoFill = async () => {
    if (!rawFile) return;
    setIsAiScanning(true);
    try {
      const fd = new FormData();
      fd.append("receipt", rawFile);
      const res = await api.post<AiScanReceiptResponse>("/ai/scan-receipt", fd, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      const data = res.data;
      setFormData((prev: CreateTxForm) => {
        const parsedTotal = Number(data.totalAmount);
        const roundedAmount =
          Number.isFinite(parsedTotal) && parsedTotal > 0
            ? String(Math.round(parsedTotal))
            : prev.amount;
        return {
          ...prev,
          amount: roundedAmount,
          description: data.merchant || prev.description,
          category: data.suggestedCategory || prev.category,
        };
      });
      setAiScanSuccess(true);
      setTimeout(() => setAiScanSuccess(false), 3000);
      toast.success("AI successfully extracted details!");
    } catch (err: unknown) {
      console.error("AI scan failed:", err);
      const axiosErr = err as { response?: { data?: { error?: string } } };
      toast.error(axiosErr.response?.data?.error || "Failed to scan receipt with AI");
    } finally {
      setIsAiScanning(false);
    }
  };

  const handleAttachReceipt = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !attachingTxId) return;

    const maxSize = 5 * 1024 * 1024;
    if (file.size > maxSize) {
      toast.error("File is too large. Maximum size is 5 MB.");
      if (attachFileInputRef.current) attachFileInputRef.current.value = "";
      return;
    }

    setIsAttaching(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const uploadRes = await api.post<UploadedFile>("/upload", fd, {
        headers: { "Content-Type": "multipart/form-data" },
      });

      const { documentUrl, documentHash } = uploadRes.data;

      await api.patch(`/transactions/${attachingTxId}/receipt`, {
        documentUrl,
        documentHash,
      });

      setTransactions((prev) =>
        prev.map((tx) =>
          tx._id === attachingTxId ? { ...tx, documentUrl, documentHash } : tx
        )
      );
      setPreviewReceipt((prev) =>
        prev && prev.txId === attachingTxId ? { ...prev, url: documentUrl, documentHash } : prev
      );
      setReceiptLoadError(false);
      toast.success("Receipt attached successfully!");
    } catch (err: unknown) {
      console.error("Attach receipt error:", err);
      toast.error(getErrorMessage(err, "Failed to attach receipt."));
    } finally {
      setIsAttaching(false);
      setAttachingTxId(null);
      if (attachFileInputRef.current) attachFileInputRef.current.value = "";
    }
  };

  const removeUpload = () => {
    setUploadedFile(null);
    setUploadError(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!activeOrgId) {
      setError(
        "Please select an Organization from the dropdown on the left before recording a transaction."
      );
      return;
    }
    const orgId = activeOrgId;

    const parsedAmount = Number(formData.amount);
    if (!formData.amount || !Number.isInteger(parsedAmount) || parsedAmount < 1) {
      setError("Please enter a positive whole-number amount (e.g. 500, without decimals).");
      return;
    }
    if (!formData.description.trim()) {
      setError("Description is required.");
      return;
    }
    if (formData.type === "expense" && !formData.category.trim()) {
      setError("Please select a budget category for this expense.");
      return;
    }

    setIsSubmitting(true);
    setError(null);
    try {
      const res = await api.post<{ transaction: Transaction }>("/transactions", {
        organizationId: orgId,
        type: formData.type,
        amount: parsedAmount,
        description: formData.description.trim(),
        category: formData.category.trim() || undefined,
        referenceNumber: formData.referenceNumber || undefined,
        notes: formData.notes || undefined,
        urgency: formData.urgency || "normal",
        isEscrow: formData.isEscrow || false,
        documentUrl: uploadedFile?.documentUrl || undefined,
        documentHash: uploadedFile?.documentHash || undefined,
      });
      setTransactions((prev) => [res.data.transaction, ...prev]);
      closeModal();
      toast.success(
        res.data.transaction.status === "requested"
          ? "Request submitted!"
          : "Transaction recorded!"
      );
      confetti({
        particleCount: 80,
        spread: 60,
        origin: { y: 0.6 },
        colors: ["#9efc65", "#ffbcfc", "#fde589", "#122020"],
      });
    } catch (err: unknown) {
      setError(getErrorMessage(err, "Failed to record transaction."));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleProcessRequest = async (txId: string, action: "approve" | "reject") => {
    try {
      const res = await api.patch<ProcessRequestResponse>(
        `/transactions/${txId}/process-request`,
        { action }
      );
      setTransactions((prev) =>
        prev.map((tx) => (tx._id === txId ? { ...tx, ...res.data.transaction } : tx))
      );
    } catch (err: unknown) {
      console.error("Failed to process request:", err);
      setError(getErrorMessage(err, "Failed to process request"));
    }
  };

  const getFileIcon = (mimeType?: string) => {
    if (!mimeType) return <Paperclip className="w-3.5 h-3.5" aria-hidden="true" />;
    if (mimeType.startsWith("image/")) return <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />;
    return <FileText className="w-3.5 h-3.5" aria-hidden="true" />;
  };

  return (
    <div className="space-y-5 pb-16 animate-fade-in">
      {/* Hidden file input for attaching receipts to existing txs */}
      <input
        ref={attachFileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf"
        className="hidden"
        onChange={handleAttachReceipt}
      />

      {/* ── Header ── */}
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-[-0.03em] text-[var(--color-text)]">
              Ledger &amp; transactions
            </h1>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-mono font-semibold bg-[#122020] text-[#9efc65]">
              {filteredTxs.length} entries
            </span>
          </div>
          <p className="text-xs sm:text-sm text-[var(--color-text-muted)] mt-1">
            Cryptographically verified organizational ledger and cash flows.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canExport && (
            <div className="inline-flex items-center gap-1 p-1 rounded-full bg-[var(--color-surface-card)] border border-[var(--color-border)]">
              <button
                type="button"
                className="px-3 py-1.5 text-xs font-display font-semibold rounded-full text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface)] transition-colors inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
                onClick={() => handleExport("csv")}
                disabled={isExporting || filteredTxs.length === 0}
                title="Export Filtered CSV"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>CSV</span>
              </button>
              <button
                type="button"
                className="px-3 py-1.5 text-xs font-display font-semibold rounded-full text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface)] transition-colors inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
                onClick={() => handleExport("pdf")}
                disabled={isExporting || filteredTxs.length === 0}
                title="Export Filtered PDF"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>PDF</span>
              </button>
            </div>
          )}

          {canRecordOrRequest && (
            <button
              id="record-transaction-btn"
              type="button"
              className="ot-btn-primary"
              onClick={() => setShowCreateModal(true)}
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>{canDirectRecord ? "Record expense" : "Submit request"}</span>
            </button>
          )}
        </div>
      </header>

      {/* ── Filters ── */}
      <TransactionFilterBar filters={filters} onFilterChange={setFilters} />

      {pageError && (
        <div className="p-4 rounded-2xl bg-rose-500/12 border border-rose-500/25 flex items-center gap-3 text-rose-700 dark:text-rose-300 text-xs">
          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{pageError}</span>
        </div>
      )}

      {/* ── Overtake Ledger Table ── */}
      {loading ? (
        <TableSkeleton />
      ) : (
        <div className="ot-table-container w-full overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr>
                <th>Description</th>
                <th>Category</th>
                <th>Date</th>
                <th>Status</th>
                <th>Blockchain</th>
                <th>Receipt</th>
                <th className="text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {filteredTxs.length > 0 ? (
                filteredTxs.map((tx) => (
                  <React.Fragment key={tx._id}>
                    <tr
                      onClick={() =>
                        setExpandedTxId(expandedTxId === tx._id ? null : tx._id)
                      }
                      className="cursor-pointer transition-colors group"
                    >
                      <td>
                        <div className="flex items-center gap-3">
                          <div
                            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                              tx.type === "income"
                                ? "bg-[#9efc65] text-[#0b0b0c]"
                                : "bg-[#122020] text-white"
                            }`}
                          >
                            {tx.type === "income" ? (
                              <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
                            ) : (
                              <ArrowDownRight className="w-4 h-4" aria-hidden="true" />
                            )}
                          </div>
                          <div className="flex flex-col min-w-0">
                            <span className="font-display font-semibold text-sm text-[var(--color-text)] flex items-center gap-2">
                              <span>{tx.description}</span>
                              {tx.urgency === "urgent" && (
                                <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-rose-600 text-white">
                                  Urgent
                                </span>
                              )}
                            </span>
                            {tx.referenceNumber && (
                              <span className="text-[11px] text-[var(--color-text-muted)] mt-0.5 font-mono">
                                Ref: {tx.referenceNumber}
                              </span>
                            )}
                          </div>
                          <ChevronDown
                            className={`w-4 h-4 text-[var(--color-text-muted)] transition-transform duration-200 ${
                              expandedTxId === tx._id ? "rotate-180" : ""
                            }`}
                            aria-hidden="true"
                          />
                        </div>
                      </td>

                      <td>
                        <span className="inline-block whitespace-nowrap px-2.5 py-1 rounded-full text-xs font-medium bg-[var(--color-surface)] border border-[var(--color-border)] text-[var(--color-text)]">
                          {tx.category || "—"}
                        </span>
                      </td>

                      <td className="text-[var(--color-text-muted)] font-mono text-xs">
                        {new Date(tx.createdAt).toLocaleDateString()}
                      </td>

                      <td>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`ot-badge ${
                              tx.status === "approved"
                                ? "ot-badge-approved"
                                : tx.status === "rejected"
                                ? "ot-badge-rejected"
                                : tx.status === "requested"
                                ? "bg-[#ffbcfc] text-[#0b0b0c]"
                                : "ot-badge-pending"
                            }`}
                          >
                            {tx.status === "approved"
                              ? "Approved"
                              : tx.status === "pending_approval"
                              ? "Pending"
                              : tx.status === "requested"
                              ? "Requested"
                              : "Rejected"}
                          </span>

                          {tx.isEscrow && (
                            <span
                              className={`ot-badge ${
                                tx.escrowStatus === "released"
                                  ? "ot-badge-approved"
                                  : "bg-[var(--color-surface)] text-[var(--color-text)] border border-[var(--color-border)]"
                              }`}
                            >
                              {tx.escrowStatus === "locked"
                                ? "Escrow locked"
                                : tx.escrowStatus === "released"
                                ? "Escrow released"
                                : "Escrow pending"}
                            </span>
                          )}

                          {tx.status === "approved" && tx.type === "expense" && !tx.executed && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                const executeTx = async () => {
                                  try {
                                    if (!tx.onChainTxId) return toast.error("No on-chain ID");
                                    if (typeof window === "undefined" || !window.ethereum)
                                      return toast.error("MetaMask not installed");
                                    await ensureConfiguredChain();
                                    const provider = new ethers.BrowserProvider(
                                      window.ethereum as ethers.Eip1193Provider
                                    );
                                    const signer = await provider.getSigner();
                                    const contractAddress = MASTER_CONTRACT_ADDRESS;
                                    if (!contractAddress || !ethers.isAddress(contractAddress)) {
                                      throw new Error(
                                        "Master smart contract address is not configured. Cannot execute on-chain transfer."
                                      );
                                    }
                                    const contract = new ethers.Contract(
                                      contractAddress,
                                      ChainBudgetABI.abi,
                                      signer
                                    );
                                    toast.loading("Executing transfer on-chain...", {
                                      id: "execToast",
                                    });
                                    const execTx = await contract.executeTransaction(
                                      tx.onChainTxId
                                    );
                                    await execTx.wait();
                                    await api.patch(`/transactions/${tx._id}/execute`);

                                    setTransactions((prev) =>
                                      prev.map((t) =>
                                        t._id === tx._id
                                          ? {
                                              ...t,
                                              executed: true,
                                              escrowStatus: t.isEscrow ? "locked" : "none",
                                            }
                                          : t
                                      )
                                    );
                                    toast.success("Transfer executed successfully!", {
                                      id: "execToast",
                                    });
                                  } catch (err: unknown) {
                                    toast.error(getErrorMessage(err, "Execution failed"), {
                                      id: "execToast",
                                    });
                                  }
                                };
                                void executeTx();
                              }}
                              className="px-2.5 py-1 text-[11px] font-display font-semibold bg-[#122020] text-[#9efc65] hover:opacity-90 rounded-full transition-opacity cursor-pointer"
                            >
                              Execute transfer
                            </button>
                          )}

                          {tx.status === "approved" &&
                            tx.type === "expense" &&
                            tx.executed &&
                            tx.isEscrow &&
                            tx.escrowStatus === "locked" &&
                            (user?.isSuperAdmin ||
                              userRoleLevel <= 2 ||
                              user?.id === tx.submittedBy?._id ||
                              (user?.walletAddress &&
                                tx.submittedBy?.walletAddress &&
                                user.walletAddress.toLowerCase() ===
                                  tx.submittedBy.walletAddress.toLowerCase())) && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  const releaseTx = async () => {
                                    try {
                                      const isPayeeActor = Boolean(
                                        (user?.id && tx.submittedBy?._id && user.id === tx.submittedBy._id) ||
                                          (user?.walletAddress &&
                                            tx.submittedBy?.walletAddress &&
                                            user.walletAddress.toLowerCase() ===
                                              tx.submittedBy.walletAddress.toLowerCase())
                                      );

                                      let payeeSig: string | undefined;
                                      if (isPayeeActor && tx.onChainTxId) {
                                        if (typeof window === "undefined" || !window.ethereum) {
                                          toast.error("MetaMask is required to sign payee escrow release.");
                                          return;
                                        }
                                        if (!MASTER_CONTRACT_ADDRESS || !ethers.isAddress(MASTER_CONTRACT_ADDRESS)) {
                                          toast.error("Master vault address not configured.");
                                          return;
                                        }
                                        await ensureConfiguredChain();
                                        const provider = new ethers.BrowserProvider(
                                          window.ethereum as ethers.Eip1193Provider
                                        );
                                        const signer = await provider.getSigner();
                                        const payeeWallet = ethers.getAddress(
                                          tx.submittedBy?.walletAddress || (await signer.getAddress())
                                        );
                                        const messageHash = ethers.solidityPackedKeccak256(
                                          ["address", "uint256", "uint256", "uint256", "address", "string"],
                                          [
                                            ethers.getAddress(MASTER_CONTRACT_ADDRESS),
                                            BigInt(TARGET_CHAIN_ID),
                                            BigInt(tx.onChainTxId),
                                            BigInt(Math.floor(tx.amount)),
                                            payeeWallet,
                                            "ESCROW_RELEASE",
                                          ]
                                        );
                                        toast.loading("Please sign escrow release in MetaMask...", {
                                          id: "escrowToast",
                                        });
                                        payeeSig = await signer.signMessage(ethers.getBytes(messageHash));
                                      }

                                      toast.loading("Submitting escrow release...", {
                                        id: "escrowToast",
                                      });
                                      const res = await api.post<{
                                        transaction?: Transaction;
                                        message?: string;
                                      }>(`/transactions/${tx._id}/release-escrow`, payeeSig ? { payeeSig } : {});
                                      if (res.data?.transaction) {
                                        setTransactions((prev) =>
                                          prev.map((t) =>
                                            t._id === tx._id ? { ...t, ...res.data.transaction } : t
                                          )
                                        );
                                      }
                                      toast.success(
                                        res.data?.message || "Escrow release confirmation recorded!",
                                        { id: "escrowToast" }
                                      );
                                    } catch (err: unknown) {
                                      toast.error(getErrorMessage(err, "Release failed"), {
                                        id: "escrowToast",
                                      });
                                    }
                                  };
                                  void releaseTx();
                                }}
                                className="px-2.5 py-1 text-[11px] font-display font-semibold bg-[#9efc65] text-[#0b0b0c] hover:bg-[#b1ff80] rounded-full transition-colors cursor-pointer"
                              >
                                Release escrow
                              </button>
                            )}

                          {tx.status === "requested" && canDirectRecord && (
                            <>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleProcessRequest(tx._id, "approve");
                                }}
                                className="px-2.5 py-1 text-[11px] font-display font-semibold bg-[#9efc65] text-[#0b0b0c] hover:bg-[#b1ff80] rounded-full transition-colors cursor-pointer"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleProcessRequest(tx._id, "reject");
                                }}
                                className="px-2.5 py-1 text-[11px] font-display font-semibold bg-rose-600/15 text-rose-700 dark:text-rose-300 hover:bg-rose-600/25 rounded-full transition-colors cursor-pointer"
                              >
                                Reject
                              </button>
                            </>
                          )}
                        </div>
                      </td>

                      <td>
                        {tx.isRecordedOnChain ? (
                          tx.blockchainTxHash ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedExplorerHash(tx.blockchainTxHash || "");
                              }}
                              className="ot-badge ot-badge-onchain hover:opacity-90 transition-opacity cursor-pointer"
                              title="View in Explorer"
                            >
                              <span
                                className="w-1.5 h-1.5 rounded-full bg-[#9efc65]"
                                aria-hidden="true"
                              />
                              <span>Verified</span>
                              <ExternalLink className="w-3 h-3" aria-hidden="true" />
                            </button>
                          ) : (
                            <span className="ot-badge ot-badge-onchain" title="Recorded on Polygon">
                              <span
                                className="w-1.5 h-1.5 rounded-full bg-[#9efc65]"
                                aria-hidden="true"
                              />
                              <span>Verified</span>
                            </span>
                          )
                        ) : (
                          <div className="flex items-center gap-2">
                            <span className="text-xs text-[var(--color-text-subtle)]">—</span>
                            {tx.status === "approved" && canDirectRecord && (
                              <button
                                type="button"
                                onClick={async (e) => {
                                  e.stopPropagation();
                                  try {
                                    toast.loading(
                                      "Retrying blockchain sync on Polygon Amoy network...",
                                      { id: "syncToast" }
                                    );
                                    const res = await api.post<{
                                      transaction?: Transaction;
                                      pending?: boolean;
                                      message?: string;
                                    }>(`/transactions/${tx._id}/retry-sync`);
                                    if (res.data?.transaction) {
                                      setTransactions((prev) =>
                                        prev.map((t) =>
                                          t._id === tx._id ? { ...t, ...res.data.transaction } : t
                                        )
                                      );
                                    }
                                    if (res.status === 202 || res.data?.pending) {
                                      toast(
                                        res.data?.message ||
                                          "Blockchain transaction broadcasted and awaiting confirmation.",
                                        { id: "syncToast" }
                                      );
                                    } else {
                                      toast.success("Successfully synced to blockchain!", {
                                        id: "syncToast",
                                      });
                                    }
                                  } catch (err: unknown) {
                                    toast.error(
                                      getErrorMessage(err, "Failed to sync to blockchain."),
                                      { id: "syncToast" }
                                    );
                                  }
                                }}
                                className="text-[11px] font-semibold bg-[var(--color-surface)] hover:bg-[var(--color-surface-hover)] text-[var(--color-text)] border border-[var(--color-border)] px-2.5 py-1 rounded-full transition-colors cursor-pointer"
                              >
                                Retry sync
                              </button>
                            )}
                          </div>
                        )}
                      </td>

                      <td>
                        {tx.documentUrl ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (!tx.documentUrl) return;
                              setReceiptLoadError(false);
                              const docUrl = tx.documentUrl;
                              const cleanUrl =
                                docUrl.startsWith("http") || docUrl.startsWith("data:")
                                  ? docUrl
                                  : `${BACKEND_URL}${docUrl}`;
                              setPreviewReceipt({
                                url: cleanUrl,
                                title: tx.description || "Receipt",
                                txId: tx._id,
                                documentHash: tx.documentHash,
                              });
                            }}
                            title="View receipt"
                            className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--color-text)] cursor-pointer bg-[var(--color-surface)] hover:bg-[var(--color-surface-hover)] px-3 py-1 rounded-full border border-[var(--color-border)] transition-colors"
                          >
                            <Paperclip className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Receipt</span>
                            <ExternalLink className="w-3 h-3 opacity-60" aria-hidden="true" />
                          </button>
                        ) : (
                          <div className="flex items-center gap-2">
                            <span className="text-xs text-[var(--color-text-subtle)]">—</span>
                            {(canDirectRecord ||
                              (user?.id && tx.submittedBy?._id && user.id === tx.submittedBy._id)) && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setAttachingTxId(tx._id);
                                  if (attachFileInputRef.current) attachFileInputRef.current.click();
                                }}
                                disabled={isAttaching && attachingTxId === tx._id}
                                className="text-[11px] font-semibold bg-[var(--color-surface)] hover:bg-[var(--color-surface-hover)] text-[var(--color-text)] border border-[var(--color-border)] px-2.5 py-1 rounded-full transition-colors disabled:opacity-50 cursor-pointer"
                                title="Attach Receipt"
                              >
                                {isAttaching && attachingTxId === tx._id ? "..." : "Upload"}
                              </button>
                            )}
                          </div>
                        )}
                      </td>

                      <td
                        className={`text-right font-semibold font-mono text-sm whitespace-nowrap tabular-nums ${
                          tx.type === "income"
                            ? "text-[#15803d] dark:text-[#9efc65]"
                            : "text-[var(--color-text)]"
                        }`}
                      >
                        {tx.type === "income" ? "+" : "-"}&#8369;
                        {Math.round(tx.amount).toLocaleString()}
                      </td>
                    </tr>

                    {/* ── Expandable Request Tracking Timeline ── */}
                    {expandedTxId === tx._id && (
                      <tr>
                        <td colSpan={7} className="p-0!">
                          <div className="bg-[var(--color-surface)] px-6 sm:px-8 py-6 border-t border-[var(--color-border)]">
                            <p className="text-xs font-display font-semibold text-[var(--color-text-muted)] uppercase tracking-wider mb-5">
                              Request tracking timeline
                            </p>
                            <div className="flex items-start gap-0 overflow-x-auto pb-2">
                              {(() => {
                                const steps = [
                                  {
                                    label: "Submitted",
                                    detail: tx.submittedBy?.displayName || "Member",
                                    date: new Date(tx.createdAt).toLocaleDateString("en-US", {
                                      month: "short",
                                      day: "numeric",
                                      hour: "2-digit",
                                      minute: "2-digit",
                                    }),
                                    icon: <Send className="w-4 h-4" aria-hidden="true" />,
                                    done: true,
                                    badgeStyle: "bg-[#122020] text-[#9efc65]",
                                    barStyle: "bg-[#122020] dark:bg-[#9efc65]",
                                    isRejected: false,
                                  },
                                  {
                                    label: tx.status === "rejected" ? "Rejected" : "Under review",
                                    detail:
                                      tx.status === "rejected"
                                        ? "Transaction was rejected"
                                        : tx.isHighValue
                                        ? `${tx.approvalCount || 0} of ${
                                            tx.organization?.requiredApprovals || 2
                                          } approvals`
                                        : "Pending admin review",
                                    date:
                                      tx.status !== "requested"
                                        ? new Date(tx.updatedAt || tx.createdAt).toLocaleDateString(
                                            "en-US",
                                            {
                                              month: "short",
                                              day: "numeric",
                                              hour: "2-digit",
                                              minute: "2-digit",
                                            }
                                          )
                                        : "",
                                    icon:
                                      tx.status === "rejected" ? (
                                        <XCircle className="w-4 h-4" aria-hidden="true" />
                                      ) : (
                                        <Clock className="w-4 h-4" aria-hidden="true" />
                                      ),
                                    done: tx.status !== "requested",
                                    badgeStyle:
                                      tx.status === "rejected"
                                        ? "bg-rose-600 text-white"
                                        : "bg-[#fde589] text-[#0b0b0c]",
                                    barStyle:
                                      tx.status === "rejected"
                                        ? "bg-rose-500"
                                        : "bg-[#fde589]",
                                    isRejected: tx.status === "rejected",
                                  },
                                  {
                                    label: "Approved",
                                    detail:
                                      tx.status === "approved"
                                        ? "Verified by admin(s)"
                                        : "Awaiting approval",
                                    date:
                                      tx.status === "approved"
                                        ? new Date(tx.updatedAt || tx.createdAt).toLocaleDateString(
                                            "en-US",
                                            {
                                              month: "short",
                                              day: "numeric",
                                              hour: "2-digit",
                                              minute: "2-digit",
                                            }
                                          )
                                        : "",
                                    icon: <ShieldCheck className="w-4 h-4" aria-hidden="true" />,
                                    done: tx.status === "approved",
                                    badgeStyle: "bg-[#9efc65] text-[#0b0b0c]",
                                    barStyle: "bg-[#9efc65]",
                                    isRejected: false,
                                  },
                                  {
                                    label: "On blockchain",
                                    detail: tx.isRecordedOnChain
                                      ? tx.blockchainTxHash
                                        ? `TX: ${tx.blockchainTxHash.slice(0, 8)}...${tx.blockchainTxHash.slice(-6)}`
                                        : "Recorded on chain"
                                      : "Pending blockchain record",
                                    date: tx.isRecordedOnChain ? "Immutable" : "",
                                    icon: <Link2 className="w-4 h-4" aria-hidden="true" />,
                                    done: tx.isRecordedOnChain,
                                    badgeStyle: "bg-[#122020] text-[#9efc65]",
                                    barStyle: "bg-[#122020]",
                                    isRejected: false,
                                  },
                                ];

                                const visibleSteps =
                                  tx.status === "rejected" ? steps.slice(0, 2) : steps;

                                return visibleSteps.map((step, idx) => (
                                  <div
                                    key={step.label}
                                    className={`flex items-start ${
                                      idx < visibleSteps.length - 1 ? "flex-1 min-w-[140px]" : "w-32"
                                    }`}
                                  >
                                    <div className="flex flex-col items-center w-32 shrink-0">
                                      <div
                                        className={`w-9 h-9 rounded-full flex items-center justify-center transition-all ${
                                          step.done
                                            ? step.badgeStyle
                                            : "bg-[var(--color-surface-card)] border border-[var(--color-border-strong)] text-[var(--color-text-subtle)]"
                                        }`}
                                      >
                                        {step.done ? (
                                          step.icon
                                        ) : (
                                          <span className="w-2 h-2 bg-[var(--color-border-strong)] rounded-full" />
                                        )}
                                      </div>
                                      <p
                                        className={`text-xs font-display font-semibold mt-2 ${
                                          step.done
                                            ? step.isRejected
                                              ? "text-rose-600 dark:text-rose-400"
                                              : "text-[var(--color-text)]"
                                            : "text-[var(--color-text-subtle)]"
                                        }`}
                                      >
                                        {step.label}
                                      </p>
                                      <p className="text-[11px] mt-0.5 text-center text-[var(--color-text-muted)] whitespace-normal">
                                        {step.detail}
                                      </p>
                                      {step.date && (
                                        <p className="text-[10px] font-mono text-[var(--color-text-subtle)] mt-0.5">
                                          {step.date}
                                        </p>
                                      )}
                                    </div>
                                    {idx < visibleSteps.length - 1 && (
                                      <div
                                        className={`h-1 flex-1 mt-4 mx-1 rounded-full ${
                                          step.done
                                            ? step.barStyle
                                            : "bg-[var(--color-border)]"
                                        }`}
                                      />
                                    )}
                                  </div>
                                ));
                              })()}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))
              ) : (
                <tr>
                  <td colSpan={7} className="py-16">
                    <div className="flex flex-col items-center justify-center text-center">
                      <div className="w-14 h-14 bg-[var(--color-surface)] rounded-2xl flex items-center justify-center mb-3 border border-[var(--color-border)]">
                        <Receipt
                          className="w-6 h-6 text-[var(--color-text-muted)]"
                          aria-hidden="true"
                        />
                      </div>
                      <h3 className="font-display text-base font-semibold text-[var(--color-text)] mb-1">
                        No transactions found
                      </h3>
                      <p className="text-xs text-[var(--color-text-muted)] max-w-sm whitespace-normal">
                        {loading
                          ? "Loading your financial records..."
                          : "There are no transactions matching your current filters or organization."}
                      </p>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* ── Create Transaction Modal ── */}
      {showCreateModal && (
        <Portal>
          <div className="fixed inset-0 z-50 ot-modal-backdrop animate-fade-in">
            <div
              className="h-full overflow-y-auto"
              onClick={(e) => {
                if (e.target === e.currentTarget) closeModal();
              }}
            >
              <div className="flex min-h-full items-center justify-center p-4 py-8">
                <div className="ot-modal-card p-6 w-full max-w-lg">
                  <div className="flex items-center justify-between mb-5">
                    <h2 className="font-display text-lg font-semibold text-[var(--color-text)]">
                      {canDirectRecord ? "Record transaction" : "Submit request"}
                    </h2>
                    <button
                      type="button"
                      onClick={closeModal}
                      aria-label="Close modal"
                      className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-[var(--color-surface)] text-[var(--color-text-muted)] hover:text-[var(--color-text)] transition-colors cursor-pointer"
                    >
                      <X className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>

                  {error && (
                    <div className="mb-4 px-4 py-3 rounded-2xl text-xs text-rose-700 dark:text-rose-300 border border-rose-500/30 bg-rose-500/10">
                      {error}
                    </div>
                  )}

                  <form onSubmit={handleSubmit} className="space-y-4">
                    {/* Income / Expense Pill Tabs */}
                    <div className="flex rounded-full border border-[var(--color-border)] bg-[var(--color-surface)] p-1 gap-1">
                      {(["expense", "income"] as const).map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => setActiveTab(t)}
                          className={`flex-1 py-2 text-xs font-display font-semibold rounded-full transition-colors cursor-pointer ${
                            activeTab === t
                              ? "bg-[var(--color-primary)] text-[var(--color-primary-fg)]"
                              : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
                          }`}
                        >
                          {t === "income" ? "+ Income" : "− Expense"}
                        </button>
                      ))}
                    </div>

                    {/* Amount */}
                    <div>
                      <label
                        htmlFor="tx-amount"
                        className="block text-xs font-semibold text-[var(--color-text)] mb-1.5"
                      >
                        Amount (&#8369;)
                      </label>
                      <input
                        id="tx-amount"
                        type="number"
                        min="1"
                        step="1"
                        placeholder="0"
                        className="ot-input font-mono"
                        value={formData.amount}
                        onChange={(e) => setFormData({ ...formData, amount: e.target.value })}
                        required
                      />
                    </div>

                    {/* Description */}
                    <div>
                      <label
                        htmlFor="tx-description"
                        className="block text-xs font-semibold text-[var(--color-text)] mb-1.5"
                      >
                        {formData.type === "expense"
                          ? "Description (What is this for?)"
                          : "Description (Where did this come from?)"}
                      </label>
                      <input
                        id="tx-description"
                        type="text"
                        placeholder={
                          formData.type === "expense"
                            ? "e.g. Venue Rental"
                            : "e.g. Hackathon Sponsorship"
                        }
                        className="ot-input"
                        value={formData.description}
                        onChange={(e) =>
                          setFormData({ ...formData, description: e.target.value })
                        }
                        required
                      />
                    </div>

                    {/* Urgency Toggle (Level 3) */}
                    {userRoleLevel === 3 && formData.type === "expense" && (
                      <div className="flex items-center justify-between p-3 bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl">
                        <div>
                          <span className="block text-xs font-semibold text-[var(--color-text)]">
                            Mark as urgent?
                          </span>
                          <p className="text-[11px] text-[var(--color-text-muted)]">
                            Flags this request for immediate admin attention.
                          </p>
                        </div>
                        <div className="flex bg-[var(--color-surface-card)] rounded-full p-1 border border-[var(--color-border)] shrink-0 gap-1">
                          <button
                            type="button"
                            onClick={() => setFormData({ ...formData, urgency: "normal" })}
                            className={`px-3 py-1 text-[11px] font-semibold rounded-full transition-colors cursor-pointer ${
                              formData.urgency === "normal"
                                ? "bg-[var(--color-primary)] text-[var(--color-primary-fg)]"
                                : "text-[var(--color-text-muted)]"
                            }`}
                          >
                            Normal
                          </button>
                          <button
                            type="button"
                            onClick={() => setFormData({ ...formData, urgency: "urgent" })}
                            className={`px-3 py-1 text-[11px] font-semibold rounded-full transition-colors cursor-pointer ${
                              formData.urgency === "urgent"
                                ? "bg-rose-600 text-white"
                                : "text-rose-600 dark:text-rose-400"
                            }`}
                          >
                            Urgent
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Category + Reference */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="tx-category"
                          className="block text-xs font-semibold text-[var(--color-text)] mb-1.5"
                        >
                          Category
                        </label>
                        {formData.type === "expense" ? (
                          <CustomSelect
                            id="tx-category"
                            placeholder="Select budget category"
                            value={formData.category}
                            onChange={(val) => setFormData({ ...formData, category: val })}
                            options={budgets.map((b) => {
                              const remaining = b.allocated - b.spent;
                              const isExhausted = remaining <= 0;
                              return {
                                value: b.name,
                                label: b.name,
                                hint: `Remaining: ₱${remaining.toLocaleString()}`,
                                disabled: isExhausted,
                              };
                            })}
                          />
                        ) : (
                          <input
                            id="tx-category"
                            type="text"
                            placeholder="e.g. Donations"
                            className="ot-input"
                            value={formData.category}
                            onChange={(e) =>
                              setFormData({ ...formData, category: e.target.value })
                            }
                          />
                        )}
                      </div>
                      <div>
                        <label
                          htmlFor="tx-reference"
                          className="block text-xs font-semibold text-[var(--color-text)] mb-1.5"
                        >
                          Reference #
                        </label>
                        <input
                          id="tx-reference"
                          type="text"
                          placeholder="OR-001"
                          className="ot-input"
                          value={formData.referenceNumber}
                          onChange={(e) =>
                            setFormData({ ...formData, referenceNumber: e.target.value })
                          }
                        />
                      </div>
                    </div>

                    {/* Notes */}
                    <div>
                      <label
                        htmlFor="tx-notes"
                        className="block text-xs font-semibold text-[var(--color-text)] mb-1.5"
                      >
                        Notes (optional)
                      </label>
                      <textarea
                        id="tx-notes"
                        rows={2}
                        placeholder="Additional details..."
                        className="ot-input resize-none"
                        value={formData.notes}
                        onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                      />
                    </div>

                    {/* Receipt Upload */}
                    <div>
                      <label className="block text-xs font-semibold text-[var(--color-text)] mb-1.5">
                        Receipt / Attachment{" "}
                        <span className="text-[var(--color-text-muted)] font-normal">
                          (optional)
                        </span>
                      </label>

                      {!uploadedFile ? (
                        <div
                          className="relative border border-dashed rounded-2xl p-5 text-center cursor-pointer transition-colors border-[var(--color-border-strong)] bg-[var(--color-surface)]/70 hover:bg-[var(--color-surface)]"
                          onDragOver={(e) => {
                            e.preventDefault();
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            const file = e.dataTransfer.files?.[0];
                            if (file) {
                              void processUploadedFile(file);
                            }
                          }}
                        >
                          <input
                            ref={fileInputRef}
                            id="tx-receipt"
                            type="file"
                            accept="image/jpeg,image/png,image/webp,application/pdf"
                            className="absolute inset-0 opacity-0 cursor-pointer"
                            onChange={handleFileChange}
                          />
                          {isUploading ? (
                            <div className="flex flex-col items-center gap-1.5">
                              <Loader2
                                className="w-5 h-5 text-[var(--color-text)] animate-spin"
                                aria-hidden="true"
                              />
                              <p className="text-xs font-semibold text-[var(--color-text)]">
                                Uploading file...
                              </p>
                            </div>
                          ) : (
                            <div className="flex flex-col items-center gap-1.5">
                              <div className="w-9 h-9 rounded-full bg-[#122020] text-[#9efc65] flex items-center justify-center">
                                <Upload className="w-4 h-4" aria-hidden="true" />
                              </div>
                              <p className="text-xs text-[var(--color-text-muted)]">
                                <span className="font-semibold text-[var(--color-text)]">
                                  Click to upload
                                </span>{" "}
                                or drag &amp; drop
                              </p>
                              <p className="text-[11px] text-[var(--color-text-subtle)]">
                                JPEG, PNG, WebP, PDF — max 5 MB
                              </p>
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)]">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-8 h-8 rounded-xl bg-[#122020] text-[#9efc65] flex items-center justify-center shrink-0">
                              {getFileIcon(uploadedFile.mimeType)}
                            </div>
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-[var(--color-text)] truncate">
                                {uploadedFile.originalName}
                              </p>
                              <p className="text-[10px] text-[var(--color-text-muted)] font-mono">
                                {(uploadedFile.size / 1024).toFixed(1)} KB
                              </p>
                            </div>
                            <CheckCircle2
                              className="w-4 h-4 text-[#15803d] dark:text-[#9efc65] shrink-0"
                              aria-hidden="true"
                            />
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={handleAiAutoFill}
                              disabled={isAiScanning}
                              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full font-display font-semibold text-xs transition-colors cursor-pointer ${
                                aiScanSuccess
                                  ? "bg-[#9efc65] text-[#0b0b0c]"
                                  : "bg-[#122020] text-[#9efc65] hover:opacity-90"
                              }`}
                            >
                              {isAiScanning ? (
                                <>
                                  <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />{" "}
                                  Scanning...
                                </>
                              ) : aiScanSuccess ? (
                                <>
                                  <CheckCircle2 className="w-3 h-3" aria-hidden="true" /> Scanned!
                                </>
                              ) : (
                                <>
                                  <Sparkles className="w-3 h-3" aria-hidden="true" /> AI Auto-fill
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              aria-label="Remove uploaded file"
                              onClick={() => {
                                removeUpload();
                                setRawFile(null);
                                setAiScanSuccess(false);
                              }}
                              className="w-7 h-7 rounded-full flex items-center justify-center hover:bg-[var(--color-surface-hover)] text-[var(--color-text-muted)] hover:text-rose-600 transition-colors shrink-0 cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      )}

                      {uploadError && (
                        <p className="mt-1.5 text-xs text-rose-600 dark:text-rose-400">
                          {uploadError}
                        </p>
                      )}

                      {uploadedFile && (
                        <p className="mt-1.5 text-[11px] text-[var(--color-text-muted)] flex items-center gap-1">
                          <span className="font-medium">SHA-256:</span>
                          <span className="font-mono truncate">
                            {uploadedFile.documentHash.slice(0, 32)}...
                          </span>
                        </p>
                      )}
                    </div>

                    {/* Escrow Toggle */}
                    {activeTab === "expense" && (
                      <div className="pt-3 border-t border-[var(--color-border)]">
                        <label className="flex items-center gap-3 cursor-pointer">
                          <div className="relative">
                            <input
                              type="checkbox"
                              className="sr-only"
                              checked={formData.isEscrow || false}
                              onChange={(e) =>
                                setExpenseData({ ...expenseData, isEscrow: e.target.checked })
                              }
                            />
                            <div
                              className={`block w-10 h-6 rounded-full transition-colors ${
                                formData.isEscrow
                                  ? "bg-[#122020] dark:bg-[#9efc65]"
                                  : "bg-[var(--color-surface)] border border-[var(--color-border-strong)]"
                              }`}
                            />
                            <div
                              className={`absolute left-1 top-1 w-4 h-4 rounded-full transition-transform ${
                                formData.isEscrow
                                  ? "bg-[#9efc65] dark:bg-[#0b0b0c] translate-x-4"
                                  : "bg-[var(--color-text-muted)]"
                              }`}
                            />
                          </div>
                          <div className="flex flex-col">
                            <span className="text-xs font-display font-semibold text-[var(--color-text)]">
                              Use Smart Contract Escrow
                            </span>
                            <span className="text-[11px] text-[var(--color-text-muted)]">
                              Lock funds until supplier delivery is confirmed.
                            </span>
                          </div>
                        </label>
                      </div>
                    )}

                    {/* Actions */}
                    <div className="pt-3 flex justify-end gap-2.5 border-t border-[var(--color-border)]">
                      <button
                        type="button"
                        className="ot-btn-secondary flex-1"
                        onClick={closeModal}
                      >
                        Cancel
                      </button>
                      <button
                        id="tx-submit-btn"
                        type="submit"
                        disabled={isSubmitting || isUploading}
                        className="ot-btn-primary flex-1 whitespace-nowrap"
                      >
                        {isSubmitting
                          ? "Recording..."
                          : canDirectRecord
                          ? "Record transaction"
                          : "Submit request"}
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            </div>
          </div>
        </Portal>
      )}

      {/* ── Receipt Viewer Lightbox Modal ── */}
      {previewReceipt && (
        <Portal>
          <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 ot-modal-backdrop animate-fade-in">
            <div className="relative ot-modal-card w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
              <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--color-border)] bg-[var(--color-surface)]/70">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-[#122020] text-[#9efc65] flex items-center justify-center shrink-0">
                    <Receipt className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-display text-sm font-semibold text-[var(--color-text)] truncate">
                      {previewReceipt.title}
                    </h3>
                    <p className="text-[11px] text-[var(--color-text-muted)]">
                      Attached transaction receipt
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {(() => {
                    const previewTx = transactions.find((t) => t._id === previewReceipt.txId);
                    const canReplaceReceipt =
                      canDirectRecord ||
                      Boolean(user?.id && previewTx?.submittedBy?._id === user.id);
                    if (!canReplaceReceipt) return null;
                    return (
                      <button
                        type="button"
                        onClick={() => {
                          setAttachingTxId(previewReceipt.txId);
                          if (attachFileInputRef.current) attachFileInputRef.current.click();
                        }}
                        className="ot-btn-secondary py-1.5 px-3 text-xs"
                        title="Replace or re-upload receipt"
                      >
                        <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Replace</span>
                      </button>
                    );
                  })()}

                  {!receiptLoadError &&
                    (() => {
                      const safeReceiptHref = getSafeHref(previewReceipt.url);
                      return safeReceiptHref ? (
                        <a
                          href={safeReceiptHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="w-8 h-8 rounded-full inline-flex items-center justify-center bg-[var(--color-surface-card)] border border-[var(--color-border)] text-[var(--color-text)] hover:bg-[var(--color-surface-hover)] transition-colors"
                          title="Open in new tab"
                          aria-label="Open receipt in new tab"
                        >
                          <ExternalLink className="w-4 h-4" aria-hidden="true" />
                        </a>
                      ) : null;
                    })()}

                  <button
                    type="button"
                    onClick={() => {
                      setPreviewReceipt(null);
                      setReceiptLoadError(false);
                    }}
                    className="w-8 h-8 rounded-full inline-flex items-center justify-center bg-[var(--color-surface-card)] border border-[var(--color-border)] text-[var(--color-text-muted)] hover:text-[var(--color-text)] transition-colors cursor-pointer"
                    aria-label="Close receipt preview"
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-auto p-6 flex flex-col items-center justify-center min-h-[280px] bg-[var(--color-surface)]/40">
                {receiptLoadError ? (
                  <div className="text-center p-6 max-w-md">
                    <div className="w-12 h-12 rounded-2xl bg-[#fde589] text-[#0b0b0c] flex items-center justify-center mx-auto mb-3">
                      <AlertTriangle className="w-6 h-6" aria-hidden="true" />
                    </div>
                    <h4 className="font-display text-base font-semibold text-[var(--color-text)] mb-1.5">
                      Receipt file expired or missing
                    </h4>
                    <p className="text-xs text-[var(--color-text-muted)] leading-relaxed mb-5">
                      This receipt was stored in temporary cloud storage that was cleared during a server restart. Re-upload the receipt image below to permanently attach it.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setAttachingTxId(previewReceipt.txId);
                        if (attachFileInputRef.current) attachFileInputRef.current.click();
                      }}
                      disabled={isAttaching}
                      className="ot-btn-primary"
                    >
                      {isAttaching ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                          <span>Uploading...</span>
                        </>
                      ) : (
                        <>
                          <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Re-upload receipt image</span>
                        </>
                      )}
                    </button>
                  </div>
                ) : (() => {
                    const isPdf = previewReceipt.url.toLowerCase().split("?")[0].endsWith(".pdf");
                    const safePreviewUrl = getSafeHref(previewReceipt.url);
                    if (isPdf && safePreviewUrl) {
                      return (
                        <div className="w-full flex flex-col items-center gap-4">
                          <iframe
                            src={safePreviewUrl}
                            title={previewReceipt.title || "Receipt PDF"}
                            className="w-full h-[58vh] rounded-2xl border border-[var(--color-border)] bg-white"
                          />
                          <a
                            href={safePreviewUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="ot-btn-secondary text-xs"
                          >
                            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Open PDF in new tab</span>
                          </a>
                        </div>
                      );
                    }
                    return (
                      <div className="relative max-w-full flex items-center justify-center">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={previewReceipt.url}
                          alt="Receipt Document"
                          onError={() => setReceiptLoadError(true)}
                          className="max-h-[60vh] max-w-full rounded-2xl object-contain border border-[var(--color-border)]"
                        />
                      </div>
                    );
                  })()}
              </div>

              {previewReceipt.documentHash && (
                <div className="px-5 py-3 border-t border-[var(--color-border)] bg-[#122020] text-white flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 font-mono text-[11px] text-white/85">
                    <ShieldCheck className="w-3.5 h-3.5 text-[#9efc65]" aria-hidden="true" />
                    IPFS Hash: {previewReceipt.documentHash.slice(0, 16)}...
                  </span>
                  <span className="text-[11px] text-[#9efc65] font-semibold">
                    On-chain verified
                  </span>
                </div>
              )}
            </div>
          </div>
        </Portal>
      )}

      <TxExplorerModal
        isOpen={Boolean(selectedExplorerHash)}
        onClose={() => setSelectedExplorerHash(null)}
        txHash={selectedExplorerHash || ""}
      />
    </div>
  );
}
