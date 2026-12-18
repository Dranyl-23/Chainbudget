"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import {
  CheckCircle2,
  XCircle,
  Clock,
  AlertCircle,
  AlertTriangle,
  FileText,
  Sparkles,
} from "lucide-react";
import { ethers } from "ethers";
import ChainBudgetABI from "@/lib/ChainBudget.json";
import api from "@/lib/api";
import toast from "react-hot-toast";
import TableSkeleton from "@/components/TableSkeleton";
import WalletMismatchGuideModal from "@/components/WalletMismatchGuideModal";
import confetti from "canvas-confetti";
import {
  MASTER_CONTRACT_ADDRESS,
  PRIMARY_RPC_URL,
  TARGET_CHAIN_ID_HEX,
  TARGET_CHAIN_NAME,
} from "@/lib/config";
import { getSafeHref } from "@/lib/urlValidation";
import { clearAllCbStorage, readScopedCache, writeScopedCache } from "@/lib/cache";
import {
  buildApprovalTypedData,
  normalizeChecksumAddress,
  resolveVerifyingContract,
} from "@/lib/eip712";
import { getErrorMessage } from "@/lib/utils";

interface SubmittedByUser {
  displayName?: string;
  walletAddress?: string;
  _id?: string;
}

interface ApproverItem {
  _id?: string;
  walletAddress?: string;
  displayName?: string;
  action?: string;
}

interface TransactionApiItem {
  _id: string;
  description: string;
  amount: number;
  submittedBy?: SubmittedByUser;
  createdAt: string;
  status: string;
  approvalCount?: number;
  hasVoted?: boolean;
  approvedBy?: ApproverItem[];
  organization?: {
    requiredApprovals?: number;
    highValueThreshold?: number;
    contractAddress?: string;
  };
  onChainTxId?: string | number;
  category?: string;
  budgetCategory?: string;
  type?: string;
  urgency?: "normal" | "urgent";
  documentUrl?: string;
  to?: string;
  amountWei?: string;
  approvalDeadline?: number;
}

interface TransactionsResponse {
  transactions?: TransactionApiItem[];
  total?: number;
}

interface Approval {
  _id: string;
  description: string;
  amount: number;
  submittedBy?: SubmittedByUser;
  createdAt: string;
  status: string;
  votes: number;
  required: number;
  hasVoted: boolean;
  approvedBy?: ApproverItem[];
  organization: { highValueThreshold: number; contractAddress?: string };
  onChainTxId?: string | number;
  category?: string;
  type?: string;
  documentUrl?: string;
  urgency?: "normal" | "urgent";
  to?: string;
  amountWei?: string;
  approvalDeadline?: number;
}

interface BudgetItem {
  _id: string;
  name: string;
  allocated: number;
  spent: number;
}

interface RpcError {
  code?: number;
  message?: string;
}

function getRpcErrorCode(err: unknown): number | undefined {
  if (typeof err === "object" && err !== null && "code" in err) {
    const rpcErr = err as RpcError;
    return typeof rpcErr.code === "number" ? rpcErr.code : undefined;
  }
  return undefined;
}

async function ensureConfiguredChain(): Promise<void> {
  if (typeof window === "undefined" || !window.ethereum) return;
  try {
    await window.ethereum.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: TARGET_CHAIN_ID_HEX }],
    });
  } catch (switchError: unknown) {
    if (getRpcErrorCode(switchError) === 4902) {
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

export default function ApprovalsPage() {
  const { activeOrgId, refreshToken, user, isAsgardeoAuthenticated } = useAuth();

  const [pendingApprovals, setPendingApprovals] = useState<Approval[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [budgetData, setBudgetData] = useState<BudgetItem[]>([]);
  const [verifiedReceipts, setVerifiedReceipts] = useState<Record<string, boolean>>({});
  const [activeFilter, setActiveFilter] = useState<"all" | "multi_sig" | "requested">("all");
  const [nowSeconds, setNowSeconds] = useState<number>(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowSeconds(Math.floor(Date.now() / 1000));
    }, 60_000);
    return () => window.clearInterval(id);
  }, []);

  const [mismatchGuide, setMismatchGuide] = useState<{
    isOpen: boolean;
    expectedAddress: string;
    activeAddress: string;
    targetTx?: Approval;
    action?: "approved" | "rejected";
  }>({
    isOpen: false,
    expectedAddress: "",
    activeAddress: "",
  });

  const userMembership = user?.memberships?.find((m) => {
    const org = m.organization;
    const id = typeof org === "string" ? org : org?._id || org?.id;
    return id === activeOrgId && m.isActive !== false;
  });
  const canVoteApprovals = Boolean(
    user?.isSuperAdmin || (userMembership && userMembership.roleLevel <= 2)
  );

  const mapTxListToApprovals = (txList: TransactionApiItem[]): Approval[] => {
    return txList.map((tx) => {
      const userVoted =
        Boolean(tx.hasVoted) ||
        Boolean(
          tx.approvedBy?.some(
            (a) =>
              (a._id && a._id === user?.id) ||
              (a.walletAddress &&
                ((user?.walletAddress &&
                  a.walletAddress.toLowerCase() === user.walletAddress.toLowerCase()) ||
                  Boolean(
                    user?.linkedWallets?.some(
                      (w) => w.toLowerCase() === a.walletAddress?.toLowerCase()
                    )
                  )))
          )
        );

      return {
        _id: tx._id,
        description: tx.description,
        amount: tx.amount,
        submittedBy: tx.submittedBy,
        createdAt: tx.createdAt,
        status: tx.status,
        votes: tx.approvalCount || 0,
        required: tx.organization?.requiredApprovals || 2,
        hasVoted: userVoted,
        approvedBy: tx.approvedBy,
        organization: {
          highValueThreshold: tx.organization?.highValueThreshold || 10000,
          contractAddress: tx.organization?.contractAddress,
        },
        onChainTxId: tx.onChainTxId,
        category: tx.category || tx.budgetCategory || "",
        type: tx.type,
        urgency: tx.urgency || "normal",
        documentUrl: tx.documentUrl,
        to: tx.to,
        amountWei: tx.amountWei,
        approvalDeadline: tx.approvalDeadline,
      };
    });
  };

  useEffect(() => {
    let isCancelled = false;

    const fetchApprovals = async () => {
      await Promise.resolve();
      if (isCancelled) return;

      if (!activeOrgId) {
        setLoading(false);
        return;
      }

      // M-29: Hydrate from user+org scoped session cache whenever context is available
      if (user?.id) {
        const cached = readScopedCache<Approval[]>("session", "approvals", user.id, activeOrgId);
        if (cached && cached.length > 0) {
          setPendingApprovals(cached);
          setLoading(false);
        } else {
          setPendingApprovals([]);
          setLoading(true);
        }
      }

      try {
        const orgId = activeOrgId;
        const [pendingRes, requestedRes] = await Promise.all([
          api.get<TransactionsResponse>("/transactions", {
            params: { orgId, status: "pending_approval", limit: 100 },
          }),
          api
            .get<TransactionsResponse>("/transactions", {
              params: { orgId, status: "requested", limit: 100 },
            })
            .catch(() => ({ data: { transactions: [] as TransactionApiItem[] } })),
        ]);

        const txMap = new Map<string, TransactionApiItem>();
        (pendingRes.data.transactions || []).forEach((t) => txMap.set(t._id, t));
        (requestedRes.data.transactions || []).forEach((t) => txMap.set(t._id, t));
        const txList: TransactionApiItem[] = Array.from(txMap.values());

        const approvals: Approval[] = mapTxListToApprovals(txList);

        if (!isCancelled) {
          setPendingApprovals(approvals);
          writeScopedCache("session", "approvals", user?.id, orgId, approvals);
        }

        try {
          const budgetRes = await api.get<BudgetItem[]>("/budget", { params: { orgId } });
          if (!isCancelled) {
            setBudgetData(budgetRes.data || []);
          }
        } catch {
          /* budget optional */
        }
      } catch (err: unknown) {
        console.error("Failed to fetch approvals:", err);
        if (!isCancelled) {
          setError("Failed to load approvals");
        }
      } finally {
        if (!isCancelled) {
          setLoading(false);
        }
      }
    };

    void fetchApprovals();

    return () => {
      isCancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeOrgId, user?.id, user?.walletAddress, user?.linkedWallets]);

  const refreshApprovals = async () => {
    if (!activeOrgId) return;
    try {
      const [pendingRes, requestedRes] = await Promise.all([
        api.get<TransactionsResponse>("/transactions", {
          params: { orgId: activeOrgId, status: "pending_approval", limit: 100 },
        }),
        api
          .get<TransactionsResponse>("/transactions", {
            params: { orgId: activeOrgId, status: "requested", limit: 100 },
          })
          .catch(() => ({ data: { transactions: [] as TransactionApiItem[] } })),
      ]);
      const txMap = new Map<string, TransactionApiItem>();
      (pendingRes.data.transactions || []).forEach((t) => txMap.set(t._id, t));
      (requestedRes.data.transactions || []).forEach((t) => txMap.set(t._id, t));
      const txList: TransactionApiItem[] = Array.from(txMap.values());
      const approvals: Approval[] = mapTxListToApprovals(txList);
      setPendingApprovals(approvals);
      writeScopedCache("session", "approvals", user?.id, activeOrgId, approvals);
    } catch (err: unknown) {
      console.error("Failed to refresh approvals:", err);
    }
  };

  const requestSignature = async (
    action: "approved" | "rejected",
    req: Approval
  ): Promise<string> => {
    if (typeof window === "undefined" || !window.ethereum) {
      throw new Error("MetaMask is not installed. Web3 signatures require MetaMask.");
    }
    await ensureConfiguredChain();

    const provider = new ethers.BrowserProvider(window.ethereum as ethers.Eip1193Provider);
    const signer = await provider.getSigner();
    const activeAddress = await signer.getAddress();

    const isPrimary = Boolean(
      user?.walletAddress && activeAddress.toLowerCase() === user.walletAddress.toLowerCase()
    );
    const isLinked = Boolean(
      user?.linkedWallets?.some((w: string) => w.toLowerCase() === activeAddress.toLowerCase())
    );

    if (!isPrimary && !isLinked) {
      setMismatchGuide({
        isOpen: true,
        expectedAddress: user?.walletAddress || "",
        activeAddress,
        targetTx: req,
        action,
      });
      throw new Error(
        `MetaMask account mismatch! Active MetaMask wallet is ${activeAddress.slice(0, 6)}...${activeAddress.slice(-4)}, but your logged-in account is ${
          user?.walletAddress
            ? user.walletAddress.slice(0, 6) + "..." + user.walletAddress.slice(-4)
            : "not set"
        }.`
      );
    }

    const verifyingContract = resolveVerifyingContract(req.organization?.contractAddress);
    const candidateTo = req.to || req.submittedBy?.walletAddress || "";
    if (
      !req.approvalDeadline ||
      !Number.isSafeInteger(req.approvalDeadline) ||
      req.approvalDeadline <= 0
    ) {
      throw new Error("Transaction is missing a valid approval deadline and cannot be signed.");
    }

    const { domain, types, message } = buildApprovalTypedData({
      verifyingContract,
      action,
      txId: req._id,
      amount: req.amount,
      amountWei: req.amountWei ?? String(req.amount),
      description: req.description || "",
      to: candidateTo,
      deadline: req.approvalDeadline,
    });

    toast.loading(`Please sign the ${action} action in MetaMask...`, { id: "txToast" });
    const signature = await signer.signTypedData(domain, types, message);
    return signature;
  };

  const postApprovalVoteWithRetry = async (
    reqId: string,
    payload: {
      action: "approved" | "rejected";
      comment: string;
      organizationId: string;
      signature: string;
      to: string;
      amountWei: string;
    }
  ): Promise<{ ok: boolean; executed?: boolean; txHash?: string; relayerStatus?: string }> => {
    // M-26: Deterministic per-vote idempotency key so retries (e.g. after 401 refresh) never double-apply
    const idempotencyKey = `cb-approval-${reqId}-${user?.id || "anon"}-${payload.action}`;
    const requestConfig = { headers: { "X-Idempotency-Key": idempotencyKey } };
    type ApprovalVoteResponse = {
      executed?: boolean;
      txHash?: string;
      blockchainTxHash?: string;
      relayerStatus?: string;
      transaction?: { executed?: boolean; blockchainTxHash?: string };
    };
    const parseVoteResponse = (data?: ApprovalVoteResponse) => ({
      ok: true,
      executed: Boolean(data?.executed || data?.transaction?.executed),
      txHash: data?.blockchainTxHash || data?.txHash || data?.transaction?.blockchainTxHash,
      relayerStatus: data?.relayerStatus,
    });

    try {
      const res = await api.post<ApprovalVoteResponse>(`/approvals/${reqId}`, payload, requestConfig);
      return parseVoteResponse(res.data);
    } catch (postErr: unknown) {
      const errResp =
        postErr && typeof postErr === "object" && "response" in postErr
          ? (postErr as { response?: { status?: number; data?: { code?: string } } }).response
          : undefined;
      if (errResp?.status === 401 && errResp?.data?.code !== "SIGNATURE_MISMATCH") {
        console.warn("[Approvals] 401 on vote submission — refreshing session and retrying...");
        const refreshedUser = await refreshToken();
        if (!refreshedUser) {
          sessionStorage.removeItem("cb_action_in_progress");
          clearAllCbStorage();
          sessionStorage.setItem("session_expired_alert", "true");
          window.dispatchEvent(new CustomEvent("cb_session_expired"));
          return { ok: false };
        }
        const retryRes = await api.post<ApprovalVoteResponse>(
          `/approvals/${reqId}`,
          payload,
          requestConfig
        );
        return parseVoteResponse(retryRes.data);
      }
      throw postErr;
    }
  };

  const isSubmittedByCurrentUser = (req: Approval): boolean => {
    const subId = req.submittedBy?._id;
    const subWallet = req.submittedBy?.walletAddress?.toLowerCase();
    const userWallets = [
      user?.walletAddress?.toLowerCase(),
      ...(user?.linkedWallets || []).map((w) => w.toLowerCase()),
    ].filter(Boolean) as string[];

    return Boolean(
      (user?.id && subId && String(subId) === String(user.id)) ||
        (subWallet && userWallets.includes(subWallet))
    );
  };

  const isApprovalExpired = (req: Approval, referenceSeconds = nowSeconds) =>
    req.status !== "requested" &&
    typeof req.approvalDeadline === "number" &&
    Number.isSafeInteger(req.approvalDeadline) &&
    req.approvalDeadline > 0 &&
    referenceSeconds > req.approvalDeadline;

  const formatDeadlineDate = (deadline?: number) =>
    deadline
      ? new Date(deadline * 1000).toLocaleDateString(undefined, {
          month: "short",
          day: "numeric",
          year: "numeric",
        })
      : "";

  const handleApprove = async (req: Approval) => {
    if (!activeOrgId) return;
    if (isApprovalExpired(req, Math.floor(Date.now() / 1000))) {
      toast.error(
        "Transaction approval window has expired. Dismiss this item and submit a new request if still needed."
      );
      return;
    }
    if (req.status !== "requested" && isSubmittedByCurrentUser(req)) {
      toast.error(
        "Maker-checker policy: you cannot approve a transaction you submitted. Another officer must sign it."
      );
      return;
    }
    setActionLoading(req._id);
    sessionStorage.setItem("cb_action_in_progress", "true");

    try {
      if (req.status === "requested") {
        toast.loading("Processing Member Request...", { id: "txToast" });
        const procRes = await api.patch<{
          transaction?: { status?: string; isHighValue?: boolean };
        }>(
          `/transactions/${req._id}/process-request`,
          { action: "approve", organizationId: activeOrgId },
          { params: { orgId: activeOrgId } }
        );
        const isHighValue =
          procRes.data?.transaction?.status === "pending_approval" ||
          Boolean(procRes.data?.transaction?.isHighValue);
        toast.success(
          isHighValue
            ? "Request approved! Promoted to 2-of-N Multi-Sig on Polygon Amoy."
            : "Request approved & recorded on Polygon Amoy!",
          { id: "txToast" }
        );
        confetti({
          particleCount: 100,
          spread: 70,
          origin: { y: 0.6 },
          colors: ["#9efc65", "#ffbcfc", "#fde589", "#122020"],
        });
        await refreshApprovals();
        window.dispatchEvent(new CustomEvent("cb_approvals_updated"));
        return;
      }

      if (isAsgardeoAuthenticated) {
        const refreshedUser = await refreshToken();
        if (!refreshedUser) {
          toast.error("Your session could not be refreshed. Please sign in again.", {
            id: "txToast",
          });
          return;
        }
      }

      const vaultContractAddress =
        req.onChainTxId && MASTER_CONTRACT_ADDRESS && ethers.isAddress(MASTER_CONTRACT_ADDRESS)
          ? MASTER_CONTRACT_ADDRESS
          : null;

      const signature = await requestSignature("approved", req);

      const canonicalTo = normalizeChecksumAddress(
        req.to || req.submittedBy?.walletAddress,
        "recipient wallet"
      );
      const approvalPayload = {
        action: "approved" as const,
        comment: "Approved via dashboard",
        organizationId: activeOrgId,
        signature,
        to: canonicalTo,
        amountWei: req.amountWei ?? req.amount.toString(),
      };

      // M-26: Record authoritative backend EIP-712 approval BEFORE submitting optional on-chain tx
      toast.loading("Recording approval...", { id: "txToast" });
      const voteResult = await postApprovalVoteWithRetry(req._id, approvalPayload);
      if (!voteResult.ok) return;

      if (voteResult.relayerStatus === "failed") {
        toast.error(
          "Approval saved, but automatic blockchain relay failed. You can retry sync from Transactions.",
          { id: "txToast" }
        );
        await refreshApprovals();
        window.dispatchEvent(new CustomEvent("cb_approvals_updated"));
        return;
      }

      // Only invoke ChainBudget.submitApproval against the ChainBudget master vault (never ChainBudgetTreasury)
      if (
        req.onChainTxId &&
        vaultContractAddress &&
        !voteResult.executed &&
        !voteResult.txHash &&
        typeof window !== "undefined" &&
        window.ethereum
      ) {
        toast.loading("Submitting on-chain confirmation in MetaMask...", { id: "txToast" });

        try {
          await ensureConfiguredChain();
          const provider = new ethers.BrowserProvider(window.ethereum as ethers.Eip1193Provider);
          const signer = await provider.getSigner();
          const contract = new ethers.Contract(
            vaultContractAddress,
            ChainBudgetABI.abi,
            signer
          );
          const tx = await contract.submitApproval(req.onChainTxId);
          toast.loading("Waiting for blockchain confirmation...", { id: "txToast" });
          await tx.wait();
          toast.success("Blockchain verified!", { id: "txToast" });
        } catch (chainErr: unknown) {
          const errMsg =
            chainErr instanceof Error ? chainErr.message : "On-chain approval failed";
          console.error("On-chain approval failed after DB vote:", errMsg);
          toast.error(
            "Approval saved, but on-chain MetaMask transaction failed or was cancelled.",
            { id: "txToast" }
          );
          await refreshApprovals();
          window.dispatchEvent(new CustomEvent("cb_approvals_updated"));
          return;
        }
      }

      toast.success("Approval recorded successfully!", { id: "txToast" });
      confetti({
        particleCount: 100,
        spread: 70,
        origin: { y: 0.6 },
        colors: ["#9efc65", "#ffbcfc", "#fde589", "#122020"],
      });

      await refreshApprovals();
      window.dispatchEvent(new CustomEvent("cb_approvals_updated"));
    } catch (err: unknown) {
      console.error("Approval failed:", err);
      toast.error(getErrorMessage(err, "Failed to approve transaction"), { id: "txToast" });
    } finally {
      sessionStorage.removeItem("cb_action_in_progress");
      setActionLoading(null);
    }
  };

  const handleReject = async (req: Approval) => {
    if (!activeOrgId) return;
    setActionLoading(req._id);
    sessionStorage.setItem("cb_action_in_progress", "true");

    try {
      if (req.status === "requested") {
        toast.loading("Rejecting Member Request...", { id: "txToast" });
        await api.patch(
          `/transactions/${req._id}/process-request`,
          { action: "reject", organizationId: activeOrgId },
          { params: { orgId: activeOrgId } }
        );
        toast.success("Member request rejected.", { id: "txToast" });
        await refreshApprovals();
        window.dispatchEvent(new CustomEvent("cb_approvals_updated"));
        return;
      }

      if (isAsgardeoAuthenticated) {
        const refreshedUser = await refreshToken();
        if (!refreshedUser) {
          toast.error("Your session could not be refreshed. Please sign in again.", {
            id: "txToast",
          });
          return;
        }
      }

      const expired = isApprovalExpired(req, Math.floor(Date.now() / 1000));
      const signature = await requestSignature("rejected", req);

      const canonicalTo = normalizeChecksumAddress(
        req.to || req.submittedBy?.walletAddress,
        "recipient wallet"
      );
      const rejectionPayload = {
        action: "rejected" as const,
        comment: expired ? "Dismissed expired transaction via dashboard" : "Rejected via dashboard",
        organizationId: activeOrgId,
        signature,
        to: canonicalTo,
        amountWei: req.amountWei ?? req.amount.toString(),
      };

      toast.loading(expired ? "Dismissing expired request..." : "Recording rejection...", {
        id: "txToast",
      });
      const voteResult = await postApprovalVoteWithRetry(req._id, rejectionPayload);
      if (!voteResult.ok) return;

      await refreshApprovals();
      window.dispatchEvent(new CustomEvent("cb_approvals_updated"));
      toast.success(expired ? "Expired request dismissed" : "Rejection vote recorded", {
        id: "txToast",
      });
    } catch (err: unknown) {
      console.error("Rejection failed:", err);
      toast.error(getErrorMessage(err, "Failed to reject transaction"), { id: "txToast" });
    } finally {
      sessionStorage.removeItem("cb_action_in_progress");
      setActionLoading(null);
    }
  };

  const multiSigCount = pendingApprovals.filter((a) => a.status === "pending_approval").length;
  const requestedCount = pendingApprovals.filter((a) => a.status === "requested").length;

  const displayedApprovals = pendingApprovals.filter((a) => {
    if (activeFilter === "multi_sig") return a.status === "pending_approval";
    if (activeFilter === "requested") return a.status === "requested";
    return true;
  });

  return (
    <div className="space-y-6 pb-16 animate-fade-in">
      {/* ── Header & Segmented Pill Tabs ── */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-[-0.03em] text-[var(--color-text)]">
              Multi-sig approvals &amp; review
            </h1>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-mono font-semibold bg-[#fde589] text-[#0b0b0c]">
              Governance
            </span>
          </div>
          <p className="text-xs sm:text-sm text-[var(--color-text-muted)] mt-1">
            Review member fund requests and execute cryptographic 2-of-N co-signatures on Polygon Amoy.
          </p>
        </div>

        {/* Overtake Segmented Pill Filter Bar */}
        <div
          role="tablist"
          aria-label="Filter approvals queue"
          className="inline-flex p-1 rounded-full bg-[var(--color-surface-card)] border border-[var(--color-border)] self-start md:self-auto flex-wrap gap-1"
        >
          {[
            { id: "all" as const, label: "All pending", count: pendingApprovals.length },
            { id: "multi_sig" as const, label: "Multi-sig", count: multiSigCount },
            { id: "requested" as const, label: "Requests", count: requestedCount },
          ].map((tab) => {
            const active = activeFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveFilter(tab.id)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-display font-semibold transition-all inline-flex items-center gap-2 cursor-pointer ${
                  active
                    ? "bg-[var(--color-primary)] text-[var(--color-primary-fg)]"
                    : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${
                    active
                      ? "bg-white/20 text-white dark:bg-[#0b0b0c]/20 dark:text-[#0b0b0c]"
                      : "bg-[var(--color-surface)] text-[var(--color-text-muted)]"
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-2xl bg-rose-500/12 border border-rose-500/25 flex items-center gap-3 text-rose-700 dark:text-rose-300 text-xs">
          <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <TableSkeleton />
      ) : (
        <div className="space-y-4">
          {displayedApprovals.length > 0 ? (
            displayedApprovals.map((req) => {
              const expired = isApprovalExpired(req);
              const deadlineLabel = formatDeadlineDate(req.approvalDeadline);
              return (
              <article
                key={req._id}
                className="ot-card p-5 sm:p-6 flex flex-col lg:flex-row gap-6 items-start lg:items-center justify-between"
              >
                <div className="flex-1 min-w-0 space-y-3 w-full">
                  {/* Status Pills & Meta */}
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    {expired ? (
                      <span className="ot-badge bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30">
                        <AlertTriangle className="w-3 h-3" aria-hidden="true" /> Expired
                        {deadlineLabel ? ` · ${deadlineLabel}` : ""}
                      </span>
                    ) : req.status === "requested" ? (
                      <span className="ot-badge ot-badge-pending">
                        <Clock className="w-3 h-3" aria-hidden="true" /> Member request (Level 3)
                      </span>
                    ) : req.hasVoted ? (
                      <span className="ot-badge ot-badge-approved">
                        <CheckCircle2 className="w-3 h-3" aria-hidden="true" /> Signed by you (
                        {req.votes}/{req.required})
                      </span>
                    ) : (
                      <span className="ot-badge ot-badge-onchain">
                        <Clock className="w-3 h-3" aria-hidden="true" /> Action required (2-of-N
                        Multi-Sig)
                      </span>
                    )}

                    {req.type && (
                      <span
                        className={`ot-badge capitalize ${
                          req.type === "income"
                            ? "bg-[#9efc65]/30 text-[#15803d] dark:text-[#9efc65]"
                            : "bg-[#ffbcfc] text-[#0b0b0c]"
                        }`}
                      >
                        {req.type}
                      </span>
                    )}

                    {req.urgency === "urgent" && (
                      <span className="ot-badge bg-rose-600 text-white">Urgent</span>
                    )}

                    <span className="text-[var(--color-text-muted)] text-xs">
                      Submitted{" "}
                      {new Date(req.createdAt).toLocaleDateString(undefined, {
                        month: "short",
                        day: "numeric",
                        year: "numeric",
                      })}{" "}
                      by{" "}
                      <strong className="text-[var(--color-text)]">
                        {req.submittedBy?.displayName || "Member"}
                      </strong>
                    </span>
                  </div>

                  {/* Title & Description */}
                  <div>
                    <h2 className="font-display text-base sm:text-lg font-semibold text-[var(--color-text)] tracking-[-0.02em]">
                      {req.description}
                    </h2>
                    <p className="text-xs sm:text-sm text-[var(--color-text-muted)] mt-0.5 leading-relaxed">
                      {expired
                        ? `The 7-day EIP-712 approval window expired${deadlineLabel ? ` on ${deadlineLabel}` : ""}. Submit a new expense request if still needed.`
                        : req.status === "requested"
                          ? "Awaiting officer review to authorize entry into financial ledger."
                          : "High-value disbursement requiring 2-of-N cryptographic signatures under EIP-712 protocol."}
                    </p>
                  </div>

                  {/* Signature Progress Meter */}
                  {req.status !== "requested" ? (
                    <div className="flex items-center gap-3 pt-0.5">
                      <span className="text-xs font-medium text-[var(--color-text-muted)]">
                        Signatures:
                      </span>
                      <div className="flex items-center gap-1.5">
                        {Array.from({ length: req.required }).map((_, i) => (
                          <div
                            key={i}
                            className={`h-2 rounded-full w-9 transition-all ${
                              i < req.votes
                                ? "bg-[#122020] dark:bg-[#9efc65]"
                                : "bg-[var(--color-surface)] border border-[var(--color-border)]"
                            }`}
                          />
                        ))}
                      </div>
                      <span className="text-xs font-mono font-bold text-[var(--color-text)]">
                        {req.votes} of {req.required} required
                      </span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5 text-xs text-[var(--color-text-muted)] pt-0.5">
                      <Sparkles
                        className="w-3.5 h-3.5 text-[var(--color-text)] shrink-0"
                        aria-hidden="true"
                      />
                      <span>
                        Stage 1 review: approval promotes transaction or records directly on-chain.
                      </span>
                    </div>
                  )}

                  {/* Budget Overspend Warning */}
                  {req.type === "expense" &&
                    req.category &&
                    (() => {
                      const budget = budgetData.find(
                        (b) => b.name.toLowerCase() === (req.category || "").toLowerCase()
                      );
                      if (!budget || budget.allocated <= 0) return null;
                      const remaining = budget.allocated - budget.spent;
                      const wouldOverspend = req.amount > remaining;
                      const usageAfter = Math.round(
                        ((budget.spent + req.amount) / budget.allocated) * 100
                      );
                      const usageBefore = Math.round((budget.spent / budget.allocated) * 100);

                      if (wouldOverspend) {
                        return (
                          <div className="p-3.5 bg-rose-500/12 border border-rose-500/25 rounded-2xl text-xs space-y-1.5">
                            <div className="flex items-center gap-2 text-rose-700 dark:text-rose-300 font-display font-bold">
                              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                              <span>Budget overspend warning</span>
                            </div>
                            <p className="text-[var(--color-text)]">
                              Approving this <strong>₱{req.amount.toLocaleString()}</strong>{" "}
                              expense will exceed the <strong>{budget.name}</strong> envelope (₱
                              {budget.allocated.toLocaleString()} cap).
                            </p>
                            <div className="flex items-center gap-3 pt-0.5 text-[11px] font-mono">
                              <span className="text-[var(--color-text-muted)]">
                                Current: {usageBefore}%
                              </span>
                              <span className="text-rose-700 dark:text-rose-400 font-bold">
                                Projected: {usageAfter}%
                              </span>
                            </div>
                          </div>
                        );
                      }
                      return null;
                    })()}

                  {/* Receipt Verification Checkbox */}
                  <div className="pt-3 border-t border-[var(--color-border)] flex flex-wrap items-center justify-between gap-3 text-xs">
                    {expired ? (
                      <span className="inline-flex items-center gap-1.5 text-rose-700 dark:text-rose-300 font-medium">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>Signing disabled — EIP-712 deadline passed</span>
                      </span>
                    ) : (
                      <label className="flex items-center gap-2.5 cursor-pointer text-[var(--color-text)] select-none">
                        <input
                          type="checkbox"
                          checked={Boolean(verifiedReceipts[req._id])}
                          onChange={(e) =>
                            setVerifiedReceipts({
                              ...verifiedReceipts,
                              [req._id]: e.target.checked,
                            })
                          }
                          className="w-4 h-4 rounded accent-[#122020] dark:accent-[#9efc65] cursor-pointer"
                        />
                        <span className="font-medium">
                          I have verified the receipt and vendor legitimacy
                        </span>
                      </label>
                    )}

                    {(() => {
                      const safeDocHref = getSafeHref(req.documentUrl);
                      if (!safeDocHref) return null;
                      return (
                        <a
                          href={safeDocHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--color-surface)] border border-[var(--color-border)] text-xs font-semibold text-[var(--color-text)] hover:bg-[var(--color-surface-hover)] transition-colors"
                        >
                          <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>View receipt</span>
                        </a>
                      );
                    })()}
                  </div>
                </div>

                {/* Right Side: Amount & Action Controls */}
                <div className="flex flex-row lg:flex-col items-center lg:items-end justify-between w-full lg:w-auto gap-4 shrink-0 border-t lg:border-t-0 pt-4 lg:pt-0 border-[var(--color-border)]">
                  <div className="text-left lg:text-right">
                    <span className="text-[11px] text-[var(--color-text-muted)] block">
                      Requested amount
                    </span>
                    <span className="font-display text-2xl sm:text-3xl font-bold font-mono text-[var(--color-text)] tabular-nums">
                      ₱{req.amount.toLocaleString()}
                    </span>
                  </div>

                  {!canVoteApprovals ? (
                    <div className="px-3.5 py-2 rounded-full bg-[var(--color-surface)] border border-[var(--color-border)] text-[var(--color-text-muted)] font-display font-semibold text-xs">
                      View-only · Officer signature required
                    </div>
                  ) : expired ? (
                    <div className="flex flex-col items-start lg:items-end gap-2 w-full sm:w-auto">
                      <div className="px-3.5 py-2 rounded-full bg-rose-500/12 border border-rose-500/30 text-rose-700 dark:text-rose-300 font-display font-semibold text-xs inline-flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>Approval window expired</span>
                      </div>
                      <span className="text-[11px] text-[var(--color-text-muted)] text-left lg:text-right max-w-[240px]">
                        Cannot be signed on-chain. Dismiss to clear from queue.
                      </span>
                      <button
                        type="button"
                        onClick={() => handleReject(req)}
                        disabled={actionLoading === req._id}
                        className="ot-btn-secondary hover:text-rose-600 dark:hover:text-rose-400"
                      >
                        {actionLoading === req._id ? (
                          "Dismissing..."
                        ) : (
                          <>
                            <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Dismiss expired</span>
                          </>
                        )}
                      </button>
                    </div>
                  ) : req.status !== "requested" && req.hasVoted ? (
                    <div className="flex flex-col items-start lg:items-end gap-1">
                      <div className="px-3.5 py-2 rounded-full bg-[#122020] text-[#9efc65] font-display font-semibold text-xs inline-flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>
                          Signed by you ({req.votes}/{req.required})
                        </span>
                      </div>
                      <span className="text-[11px] text-[var(--color-text-muted)]">
                        Awaiting 2nd officer signature to finalize.
                      </span>
                    </div>
                  ) : req.status !== "requested" && isSubmittedByCurrentUser(req) ? (
                    <div className="flex flex-col items-start lg:items-end gap-2 w-full sm:w-auto">
                      <div className="px-3.5 py-2 rounded-full bg-[#fde589]/45 dark:bg-[#fde589]/15 border border-[#b45309]/25 dark:border-[#fde589]/30 text-[#b45309] dark:text-[#fde589] font-display font-semibold text-xs inline-flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>Submitted by you · Maker-Checker</span>
                      </div>
                      <span className="text-[11px] text-[var(--color-text-muted)] text-left lg:text-right max-w-[230px]">
                        Another officer must approve this request.
                      </span>
                      <button
                        type="button"
                        onClick={() => handleReject(req)}
                        disabled={actionLoading === req._id}
                        className="ot-btn-secondary hover:text-rose-600 dark:hover:text-rose-400"
                      >
                        {actionLoading === req._id ? (
                          "Processing..."
                        ) : (
                          <>
                            <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Cancel / Reject</span>
                          </>
                        )}
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-1.5 w-full sm:w-auto">
                      <div className="flex items-center gap-2 w-full">
                        <button
                          type="button"
                          onClick={() => handleReject(req)}
                          disabled={actionLoading === req._id}
                          className="ot-btn-secondary flex-1 sm:flex-none hover:text-rose-600 dark:hover:text-rose-400"
                        >
                          {actionLoading === req._id ? (
                            "Processing..."
                          ) : (
                            <>
                              <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Reject</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => handleApprove(req)}
                          disabled={actionLoading === req._id || !verifiedReceipts[req._id]}
                          className="ot-btn-primary flex-1 sm:flex-none"
                        >
                          {actionLoading === req._id ? (
                            "Signing..."
                          ) : (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>
                                {req.status === "requested"
                                  ? "Approve request"
                                  : "Sign with Web3"}
                              </span>
                            </>
                          )}
                        </button>
                      </div>

                      {!verifiedReceipts[req._id] && (
                        <p className="text-[11px] text-[var(--color-text-muted)] text-center lg:text-right">
                          Check receipt verification above to unlock
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </article>
              );
            })
          ) : (
            <div className="ot-card text-center py-20 px-6 flex flex-col items-center justify-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-[#9efc65] text-[#0b0b0c] flex items-center justify-center">
                <CheckCircle2 className="w-6 h-6" aria-hidden="true" />
              </div>
              <h3 className="font-display text-lg font-semibold text-[var(--color-text)]">
                All caught up!
              </h3>
              <p className="text-sm text-[var(--color-text-muted)] max-w-sm">
                There are no pending multi-sig approvals or member proposals awaiting your signature right now.
              </p>
            </div>
          )}
        </div>
      )}

      {/* Interactive Wallet Mismatch Guide Modal */}
      <WalletMismatchGuideModal
        isOpen={mismatchGuide.isOpen}
        onClose={() => setMismatchGuide((prev) => ({ ...prev, isOpen: false }))}
        expectedAddress={mismatchGuide.expectedAddress}
        activeAddress={mismatchGuide.activeAddress}
        onRetry={() => {
          if (mismatchGuide.targetTx) {
            if (mismatchGuide.action === "rejected") {
              void handleReject(mismatchGuide.targetTx);
            } else {
              void handleApprove(mismatchGuide.targetTx);
            }
          }
        }}
      />
    </div>
  );
}
