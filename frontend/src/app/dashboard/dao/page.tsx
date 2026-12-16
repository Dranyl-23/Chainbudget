"use client";

import { useEffect, useState, useCallback } from "react";
import { useAuth } from "@/context/AuthContext";
import {
  ShieldCheck,
  Vote,
  CheckCircle2,
  Search,
  Link2,
  X,
  Sparkles,
  BrainCircuit,
  Info,
  AlertTriangle,
  Clock,
  Zap,
  Plus,
  ArrowUpRight,
} from "lucide-react";
import api from "@/lib/api";
import Portal from "@/components/Portal";
import ConfirmModal from "@/components/ConfirmModal";
import toast from "react-hot-toast";
import { createAuthenticatedSocket } from "@/lib/socket";
import { readScopedCache, writeScopedCache } from "@/lib/cache";
import TableSkeleton from "@/components/TableSkeleton";
import { getErrorMessage } from "@/lib/utils";
import { ethers } from "ethers";
import { getProvider } from "@/lib/wallet";
import {
  DAO_CONTRACT_ADDRESS,
  PRIMARY_RPC_URL,
  TARGET_CHAIN_ID_HEX,
  TARGET_CHAIN_NAME,
} from "@/lib/config";
import ChainBudgetDAOABI from "@/lib/ChainBudgetDAO.json";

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

interface UserOrgRef {
  _id?: string;
  name?: string;
}

interface ProposalMemberMembership {
  organization?: string | UserOrgRef;
  role?: string;
  roleLevel?: number;
  roleLabel?: string;
  isActive?: boolean;
}

interface ProposalCreator {
  displayName: string;
  walletAddress?: string;
  memberships?: ProposalMemberMembership[];
}

interface VoteEntry {
  support: boolean;
  voter: {
    displayName: string;
    walletAddress?: string;
    memberships?: ProposalMemberMembership[];
  };
}

interface Proposal {
  _id: string;
  title: string;
  description: string;
  amount: number;
  status: "active" | "passed" | "rejected" | "executed" | "cancelled";
  endTime: string;
  executableAfter?: string;
  quorumSnapshot?: number;
  executionTarget?: string | null;
  executionValueWei?: string;
  executionTxHash?: string | null;
  creator: ProposalCreator;
  blockchainProposalId?: number;
  yesVotes?: number;
  noVotes?: number;
  hasVoted?: boolean;
  votesList?: VoteEntry[];
}

interface ProposalsResponse {
  proposals?: Proposal[];
  total?: number;
}

interface CreateProposalResponse {
  proposal: Proposal;
  message?: string;
}

interface AiInsightData {
  riskScore: number;
  riskReason: string;
  summary: string;
  pros?: string[];
  cons?: string[];
}

function formatDeadline(endTime: string | undefined, nowMs: number) {
  if (!endTime) return null;
  const diff = new Date(endTime).getTime() - nowMs;
  if (diff <= 0) return "Voting closed";
  const days = Math.floor(diff / (1000 * 60 * 60 * 24));
  const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
  const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
  if (days > 0) return `${days}d ${hours}h left`;
  if (hours > 0) return `${hours}h ${minutes}m left`;
  return `${minutes}m left`;
}

export default function DAOGovernancePage() {
  const { user, activeOrgId, isConnected } = useAuth();
  const userId = user?.id;
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [loading, setLoading] = useState(true);
  const [votingOn, setVotingOn] = useState<string | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formData, setFormData] = useState({
    title: "",
    description: "",
    amount: "",
    executionTarget: "",
    executionValuePol: "",
  });
  const [activeFilter, setActiveFilter] = useState("active");
  const [searchQuery, setSearchQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(6);

  const [showAiModal, setShowAiModal] = useState<string | null>(null);
  const [aiInsight, setAiInsight] = useState<AiInsightData | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);

  const [pendingVote, setPendingVote] = useState<{ proposal: Proposal; support: boolean } | null>(
    null
  );
  const [treasuryBalance, setTreasuryBalance] = useState<number>(0);

  const [executingId, setExecutingId] = useState<string | null>(null);
  const [proposalToExecute, setProposalToExecute] = useState<Proposal | null>(null);
  const [proposalToCancel, setProposalToCancel] = useState<Proposal | null>(null);

  useEffect(() => {
    const interval = setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);
    return () => clearInterval(interval);
  }, []);

  const handleFilterChange = (status: string) => {
    setActiveFilter(status);
    setVisibleCount(6);
  };

  const handleSearchChange = (query: string) => {
    setSearchQuery(query);
    setVisibleCount(6);
  };

  const filteredProposals = proposals.filter((p) => {
    if (activeFilter !== "all" && p.status !== activeFilter) return false;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      if (!p.title.toLowerCase().includes(q) && !p.description.toLowerCase().includes(q)) {
        return false;
      }
    }
    return true;
  });

  const refreshProposals = useCallback(async () => {
    if (!activeOrgId) return;
    try {
      const res = await api.get<ProposalsResponse>("/dao/proposals", {
        params: { orgId: activeOrgId },
      });
      const data = res.data.proposals || [];
      setProposals(data);
      writeScopedCache("session", "dao", userId, activeOrgId, data);
    } catch (err: unknown) {
      console.error("Failed to refresh proposals:", err);
    }
  }, [activeOrgId, userId]);

  useEffect(() => {
    if (!activeOrgId) return;

    let isCancelled = false;

    const loadProposals = async (hydrateCache = false) => {
      if (hydrateCache) {
        await Promise.resolve();
        if (isCancelled) return;
        const cached = readScopedCache<Proposal[]>("session", "dao", userId, activeOrgId);
        if (cached) {
          setProposals(cached);
          setLoading(false);
        } else {
          setProposals([]);
          setLoading(true);
        }
      }

      try {
        const res = await api.get<ProposalsResponse>("/dao/proposals", {
          params: { orgId: activeOrgId },
        });
        const data = res.data.proposals || [];
        if (!isCancelled) {
          setProposals(data);
          writeScopedCache("session", "dao", userId, activeOrgId, data);
        }
      } catch (err: unknown) {
        console.error("Failed to load proposals:", err);
        if (!isCancelled) {
          toast.error("Failed to load proposals");
        }
      } finally {
        if (!isCancelled) {
          setLoading(false);
        }
      }
    };

    void loadProposals(true);

    // H-05: Authenticate socket via short-lived single-use ticket (no session JWT in JS)
    const socket = createAuthenticatedSocket();

    socket.on("connect", () => {
      socket.emit("join_org", activeOrgId);
    });

    socket.on("dao_vote_updated", () => {
      if (!isCancelled) {
        void loadProposals(false);
      }
    });

    return () => {
      isCancelled = true;
      socket.disconnect();
    };
  }, [activeOrgId, userId]);

  useEffect(() => {
    if (!activeOrgId) return;
    api
      .get<{ balance?: number; totalIncome?: number; totalExpenses?: number }>("/reports/summary", {
        params: { orgId: activeOrgId },
      })
      .then((res) => {
        const bal =
          res.data?.balance ?? (res.data?.totalIncome ?? 0) - (res.data?.totalExpenses ?? 0);
        setTreasuryBalance(Number(bal) || 0);
      })
      .catch(() => {});
  }, [activeOrgId]);

  const handleVote = (proposal: Proposal, support: boolean) => {
    if (!isConnected) {
      toast.error("Please connect wallet first");
      return;
    }
    setPendingVote({ proposal, support });
  };

  const confirmVote = async () => {
    if (!pendingVote) return;
    const { proposal, support } = pendingVote;
    setPendingVote(null);
    setVotingOn(proposal._id);
    try {
      await api.post(`/dao/proposals/${proposal._id}/vote`, { support });
      toast.success(`Vote "${support ? "Yes" : "No"}" cast successfully!`);
      await refreshProposals();
    } catch (err: unknown) {
      console.error("Voting failed:", err);
      toast.error(getErrorMessage(err, "Voting failed"));
    } finally {
      setVotingOn(null);
    }
  };

  const getCreatorLabel = (creatorObj?: ProposalCreator) => {
    if (!creatorObj || !creatorObj.displayName) return "Unknown User";
    let orgRole = "Member";
    if (creatorObj.memberships && creatorObj.memberships.length > 0 && activeOrgId) {
      const activeMembership = creatorObj.memberships.find((m) => {
        const orgId = typeof m.organization === "string" ? m.organization : m.organization?._id;
        return orgId === activeOrgId;
      });
      if (activeMembership && activeMembership.role) {
        orgRole = activeMembership.role;
      }
    }
    return `${creatorObj.displayName} (${orgRole})`;
  };

  const handleAiInsight = async (proposal: Proposal) => {
    setShowAiModal(proposal._id);
    setIsAnalyzing(true);
    setAiInsight(null);
    try {
      const res = await api.post<AiInsightData>("/ai/analyze-proposal", {
        title: proposal.title,
        description: proposal.description,
        amount: proposal.amount,
        currentBudget: treasuryBalance,
      });
      setAiInsight(res.data);
    } catch (err: unknown) {
      console.error("AI Insight error:", err);
      const axiosErr = err as { response?: { status?: number; data?: { error?: string } } };
      const errMsg = axiosErr.response?.data?.error || "Failed to generate AI insights";
      toast.error(errMsg);
      setShowAiModal(null);
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleExecute = (p: Proposal) => {
    setProposalToExecute(p);
  };

  const confirmExecute = async () => {
    if (!proposalToExecute) return;
    const p = proposalToExecute;
    setExecutingId(p._id);
    try {
      let executionTxHash: string | undefined;

      if (p.blockchainProposalId && DAO_CONTRACT_ADDRESS && ethers.isAddress(DAO_CONTRACT_ADDRESS)) {
        await ensureConfiguredChain();
        const provider = getProvider();
        if (!provider) {
          toast.error("Please connect MetaMask to execute this on-chain DAO proposal.");
          return;
        }
        const signer = await provider.getSigner();
        const daoContract = new ethers.Contract(
          DAO_CONTRACT_ADDRESS,
          ChainBudgetDAOABI.abi,
          signer
        );
        const tx = await daoContract.executeProposal(p.blockchainProposalId);
        const receipt = await tx.wait();
        executionTxHash = receipt?.hash || tx.hash;
      }

      await api.post(`/dao/proposals/${p._id}/execute`, {
        ...(executionTxHash ? { executionTxHash } : {}),
      });
      toast.success("Proposal executed successfully!");
      setProposalToExecute(null);
      await refreshProposals();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, "Failed to execute proposal."));
    } finally {
      setExecutingId(null);
    }
  };

  const handleCancelProposal = (p: Proposal) => {
    setProposalToCancel(p);
  };

  const confirmCancelProposal = async () => {
    if (!proposalToCancel) return;
    const p = proposalToCancel;
    setExecutingId(p._id);
    try {
      if (p.blockchainProposalId && DAO_CONTRACT_ADDRESS && ethers.isAddress(DAO_CONTRACT_ADDRESS)) {
        await ensureConfiguredChain();
        const provider = getProvider();
        if (provider) {
          const signer = await provider.getSigner();
          const daoContract = new ethers.Contract(
            DAO_CONTRACT_ADDRESS,
            ChainBudgetDAOABI.abi,
            signer
          );
          const tx = await daoContract.cancelProposal(p.blockchainProposalId);
          await tx.wait();
        }
      }
      await api.post(`/dao/proposals/${p._id}/cancel`);
      toast.success("Proposal cancelled.");
      setProposalToCancel(null);
      await refreshProposals();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, "Failed to cancel proposal."));
    } finally {
      setExecutingId(null);
    }
  };

  const handleCreateProposal = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!activeOrgId) return;
    setIsSubmitting(true);
    try {
      const targetTrimmed = formData.executionTarget.trim();
      let executionValueWei = "0";
      if (targetTrimmed) {
        if (!ethers.isAddress(targetTrimmed)) {
          toast.error("Execution target must be a valid EVM address.");
          return;
        }
        if (formData.executionValuePol.trim()) {
          executionValueWei = ethers.parseEther(formData.executionValuePol.trim()).toString();
        }
      }

      const res = await api.post<CreateProposalResponse>("/dao/proposals", {
        orgId: activeOrgId,
        title: formData.title.trim(),
        description: formData.description.trim(),
        amount: Number(formData.amount),
        ...(targetTrimmed ? { executionTarget: targetTrimmed, executionValueWei } : {}),
      });
      setProposals((prev) => [res.data.proposal, ...prev]);
      setShowCreateModal(false);
      setFormData({
        title: "",
        description: "",
        amount: "",
        executionTarget: "",
        executionValuePol: "",
      });
      toast.success("Proposal created successfully!");
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, "Failed to create proposal"));
    } finally {
      setIsSubmitting(false);
    }
  };

  const memberships = (user?.memberships || []) as ProposalMemberMembership[];
  const userMembership = memberships.find((m) => {
    const orgId = typeof m.organization === "string" ? m.organization : m.organization?._id;
    return orgId === activeOrgId;
  });
  const canCreate = Boolean(
    user?.isSuperAdmin || (userMembership && (userMembership.roleLevel || 4) <= 2)
  );
  const canVote = Boolean(
    user?.isSuperAdmin || (userMembership && (userMembership.roleLevel || 4) <= 3)
  );

  const activeCount = proposals.filter((p) => p.status === "active").length;
  const passedCount = proposals.filter((p) => p.status === "passed").length;
  const rejectedCount = proposals.filter((p) => p.status === "rejected").length;

  return (
    <div className="pb-16 animate-fade-in space-y-6">
      {/* ── Page Header ── */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1.5 flex-wrap">
            <span className="text-[11px] font-mono font-semibold text-[#9efc65] bg-[#122020] px-2.5 py-0.5 rounded-full">
              Decentralized governance
            </span>
            <span className="text-xs font-mono text-[var(--color-text-muted)]">
              1 SBT Member = 1 Vote
            </span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-[-0.03em] text-[var(--color-text)]">
            DAO governance
          </h1>
          <p className="text-xs sm:text-sm text-[var(--color-text-muted)] mt-1 max-w-2xl">
            Community-driven voting for organizational resource allocation, policy updates, and treasury expenditures.
          </p>
        </div>

        {canCreate && (
          <button
            type="button"
            onClick={() => setShowCreateModal(true)}
            className="ot-btn-primary shrink-0 self-start md:self-auto"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Create proposal</span>
          </button>
        )}
      </div>

      {/* ── Segmented Pill Filter & Search Bar ── */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-[var(--color-surface)] p-2.5 rounded-[22px] border border-[var(--color-border)]">
        <div
          role="tablist"
          aria-label="Filter proposals by status"
          className="flex items-center gap-1 overflow-x-auto no-scrollbar"
        >
          {[
            { id: "active", label: "Active", count: activeCount },
            { id: "all", label: "All proposals", count: proposals.length },
            { id: "passed", label: "Passed", count: passedCount },
            { id: "rejected", label: "Rejected", count: rejectedCount },
          ].map((tab) => {
            const isActive = activeFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => handleFilterChange(tab.id)}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-full text-xs font-display font-semibold transition-all whitespace-nowrap cursor-pointer ${
                  isActive
                    ? "bg-[var(--color-primary)] text-[var(--color-primary-fg)]"
                    : "text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-card)]"
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`text-[10px] font-mono px-1.5 py-0.5 rounded-full ${
                    isActive
                      ? "bg-white/20 text-white dark:bg-[#0b0b0c]/20 dark:text-[#0b0b0c]"
                      : "bg-[var(--color-surface-card)] text-[var(--color-text-muted)]"
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="relative w-full md:w-72">
          <Search
            className="w-4 h-4 absolute left-4 top-1/2 -translate-y-1/2 text-[var(--color-text-muted)] pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="text"
            aria-label="Search proposals by title"
            placeholder="Search proposals..."
            value={searchQuery}
            onChange={(e) => handleSearchChange(e.target.value)}
            className="ot-pill-input pl-11 pr-4 py-2 text-xs"
          />
        </div>
      </div>

      {/* ── Proposals Grid ── */}
      {loading ? (
        <TableSkeleton />
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredProposals.length === 0 ? (
              <div className="col-span-full py-16 text-center ot-card p-8">
                <div className="w-12 h-12 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)] flex items-center justify-center mx-auto mb-3 text-[var(--color-text-muted)]">
                  <Vote className="w-6 h-6" aria-hidden="true" />
                </div>
                <h3 className="font-display text-base font-semibold text-[var(--color-text)] mb-1">
                  No proposals found
                </h3>
                <p className="text-xs text-[var(--color-text-muted)] max-w-sm mx-auto">
                  There are currently no {activeFilter !== "all" ? activeFilter : ""} proposals
                  matching your filter.
                </p>
                {canCreate && (
                  <button
                    type="button"
                    onClick={() => setShowCreateModal(true)}
                    className="mt-4 ot-btn-primary text-xs"
                  >
                    <span>Create the first proposal</span>
                    <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            ) : (
              filteredProposals.slice(0, visibleCount).map((p) => {
                const totalVotes = (p.yesVotes ?? 0) + (p.noVotes ?? 0);
                const yesPercent =
                  totalVotes > 0 ? Math.round(((p.yesVotes ?? 0) / totalVotes) * 100) : 50;
                const noPercent = totalVotes > 0 ? 100 - yesPercent : 50;

                return (
                  <article key={p._id} className="ot-card p-5 flex flex-col justify-between gap-4">
                    <div>
                      {/* Status + On-Chain Pill */}
                      <div className="flex justify-between items-center gap-2 mb-3 flex-wrap">
                        <span
                          className={`ot-badge capitalize ${
                            p.status === "active"
                              ? "ot-badge-pending"
                              : p.status === "passed"
                              ? "ot-badge-approved"
                              : p.status === "executed"
                              ? "ot-badge-onchain"
                              : "ot-badge-rejected"
                          }`}
                        >
                          {p.status}
                        </span>

                        {p.blockchainProposalId && (
                          <span className="text-[11px] text-[var(--color-text-muted)] inline-flex items-center gap-1 font-mono bg-[var(--color-surface)] border border-[var(--color-border)] px-2.5 py-0.5 rounded-full">
                            <Link2 className="w-3 h-3" aria-hidden="true" />
                            <span>Polygon #{p.blockchainProposalId}</span>
                          </span>
                        )}
                      </div>

                      <h2 className="font-display text-base font-semibold text-[var(--color-text)] mb-1.5 leading-snug line-clamp-2">
                        {p.title}
                      </h2>
                      <p className="text-xs text-[var(--color-text-muted)] mb-3.5 line-clamp-3 leading-relaxed">
                        {p.description}
                      </p>

                      {formatDeadline(p.endTime, nowMs) && (
                        <div className="inline-flex items-center gap-1.5 text-[11px] font-mono text-[var(--color-text-muted)] mb-3.5 bg-[var(--color-surface)] border border-[var(--color-border)] px-3 py-1 rounded-full">
                          <Clock className="w-3 h-3" aria-hidden="true" />
                          <span>{formatDeadline(p.endTime, nowMs)}</span>
                        </div>
                      )}

                      {/* Meta Box */}
                      <div className="bg-[var(--color-surface)] border border-[var(--color-border)] p-3.5 rounded-2xl mb-3.5 space-y-2">
                        <div className="flex justify-between items-center text-xs">
                          <span className="text-[var(--color-text-muted)]">Requested amount</span>
                          <span className="font-mono font-bold text-[var(--color-text)] text-sm tabular-nums">
                            ₱{p.amount.toLocaleString()}
                          </span>
                        </div>
                        <div className="flex justify-between items-center text-xs border-t border-[var(--color-border)] pt-2 gap-2">
                          <span className="text-[var(--color-text-muted)] shrink-0">
                            Proposed by
                          </span>
                          <span className="font-medium text-[var(--color-text)] truncate text-right">
                            {getCreatorLabel(p.creator)}
                          </span>
                        </div>
                      </div>

                      {/* Voting Tally Progress Meter */}
                      <div className="space-y-1.5">
                        <div className="flex justify-between text-[11px] font-mono">
                          <span className="text-[#15803d] dark:text-[#9efc65] font-semibold">
                            Yes: {p.yesVotes ?? 0} ({totalVotes > 0 ? yesPercent : 0}%)
                          </span>
                          <span className="text-[var(--color-text-muted)]">
                            No: {p.noVotes ?? 0} ({totalVotes > 0 ? noPercent : 0}%)
                          </span>
                        </div>
                        <div className="h-2 w-full bg-[var(--color-surface)] rounded-full overflow-hidden flex border border-[var(--color-border)]">
                          <div
                            style={{ width: `${totalVotes > 0 ? yesPercent : 50}%` }}
                            className="bg-[#122020] dark:bg-[#9efc65] transition-all duration-300"
                          />
                          <div
                            style={{ width: `${totalVotes > 0 ? noPercent : 50}%` }}
                            className="bg-[var(--color-border-strong)] transition-all duration-300"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Bottom Actions */}
                    <div className="space-y-2 pt-3 border-t border-[var(--color-border)]">
                      <button
                        type="button"
                        onClick={() => handleAiInsight(p)}
                        className="w-full flex items-center justify-center gap-1.5 bg-[#122020] hover:opacity-90 text-[#9efc65] py-2 rounded-full text-xs font-display font-semibold transition-opacity cursor-pointer"
                      >
                        <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>AI risk analysis</span>
                      </button>

                      {p.status === "passed" && canCreate && (
                        <>
                          {p.executableAfter &&
                          new Date(p.executableAfter).getTime() > nowMs ? (
                            <div className="bg-[#fde589] text-[#0b0b0c] text-center py-2 px-3 rounded-full text-[11px] font-semibold">
                              24h Safe veto delay ({formatDeadline(p.executableAfter, nowMs)})
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleExecute(p)}
                              disabled={executingId === p._id}
                              className="ot-btn-primary w-full"
                            >
                              <Zap className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>
                                {executingId === p._id ? "Executing..." : "Execute proposal"}
                              </span>
                            </button>
                          )}
                        </>
                      )}

                      {(p.status === "active" || p.status === "passed") && canCreate && (
                        <button
                          type="button"
                          onClick={() => handleCancelProposal(p)}
                          disabled={executingId === p._id}
                          className="w-full py-1.5 px-3 rounded-full bg-[var(--color-surface)] hover:bg-rose-500/15 text-[var(--color-text-muted)] hover:text-rose-600 dark:hover:text-rose-400 border border-[var(--color-border)] text-xs font-medium transition-colors cursor-pointer"
                        >
                          Cancel proposal
                        </button>
                      )}

                      {p.status === "active" && !p.hasVoted && canVote && (
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => handleVote(p, true)}
                            disabled={votingOn === p._id}
                            className="py-2 rounded-full bg-[#9efc65] hover:bg-[#b1ff80] text-[#0b0b0c] text-xs font-display font-bold transition-colors cursor-pointer"
                          >
                            {votingOn === p._id ? "..." : "Vote Yes"}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleVote(p, false)}
                            disabled={votingOn === p._id}
                            className="ot-btn-secondary py-2"
                          >
                            {votingOn === p._id ? "..." : "Vote No"}
                          </button>
                        </div>
                      )}

                      {p.hasVoted && (
                        <div className="bg-[var(--color-surface)] border border-[var(--color-border)] text-[var(--color-text)] text-center py-2 rounded-full text-xs font-medium flex items-center justify-center gap-1.5">
                          <CheckCircle2
                            className="w-3.5 h-3.5 text-[#15803d] dark:text-[#9efc65]"
                            aria-hidden="true"
                          />
                          <span>You already voted</span>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })
            )}
          </div>

          {filteredProposals.length > visibleCount && (
            <div className="flex justify-center mt-6 w-full">
              <button
                type="button"
                onClick={() => setVisibleCount((prev) => prev + 6)}
                className="ot-btn-secondary px-6"
              >
                Load more proposals
              </button>
            </div>
          )}
        </>
      )}

      {/* ── Create Proposal Modal ── */}
      {showCreateModal && (
        <Portal>
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 ot-modal-backdrop animate-fade-in"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowCreateModal(false);
            }}
          >
            <div className="ot-modal-card w-full max-w-lg p-6 overflow-hidden flex flex-col max-h-[90dvh]">
              <div className="flex items-center justify-between mb-4 border-b border-[var(--color-border)] pb-4">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-[#122020] text-[#9efc65] flex items-center justify-center">
                    <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <div>
                    <h2 className="font-display text-base font-semibold text-[var(--color-text)]">
                      Create governance proposal
                    </h2>
                    <p className="text-xs text-[var(--color-text-muted)]">
                      Submit a new initiative for member voting
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  aria-label="Close modal"
                  className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface)] cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              <form
                onSubmit={handleCreateProposal}
                className="space-y-4 overflow-y-auto pr-1 custom-scrollbar"
              >
                <div>
                  <label className="block text-xs font-semibold text-[var(--color-text)] mb-1.5">
                    Proposal title
                  </label>
                  <input
                    type="text"
                    required
                    value={formData.title}
                    onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                    className="ot-input"
                    placeholder="e.g. Upgrade College Laboratory Audio System"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--color-text)] mb-1.5">
                    Requested amount (PHP)
                  </label>
                  <input
                    type="number"
                    required
                    min="1"
                    value={formData.amount}
                    onChange={(e) => setFormData({ ...formData, amount: e.target.value })}
                    className="ot-input font-mono"
                    placeholder="25000"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--color-text)] mb-1.5">
                    Rationale &amp; objectives
                  </label>
                  <textarea
                    required
                    rows={4}
                    value={formData.description}
                    onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                    className="ot-input resize-none"
                    placeholder="Explain why this proposal is needed and how the funds will be utilized..."
                  />
                </div>

                <div className="border-t border-[var(--color-border)] pt-3.5 space-y-3">
                  <p className="text-xs text-[var(--color-text-muted)] font-medium">
                    Optional on-chain execution target (allow-listed by Multisig Safe)
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-[var(--color-text-muted)] mb-1">
                        Target contract / address
                      </label>
                      <input
                        type="text"
                        value={formData.executionTarget}
                        onChange={(e) =>
                          setFormData({ ...formData, executionTarget: e.target.value })
                        }
                        className="ot-input font-mono text-xs"
                        placeholder="0x... (optional)"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[var(--color-text-muted)] mb-1">
                        On-chain value (POL)
                      </label>
                      <input
                        type="text"
                        value={formData.executionValuePol}
                        onChange={(e) =>
                          setFormData({ ...formData, executionValuePol: e.target.value })
                        }
                        className="ot-input font-mono text-xs"
                        placeholder="0.0 (optional)"
                      />
                    </div>
                  </div>
                </div>

                <div className="pt-3.5 flex justify-end gap-2.5 border-t border-[var(--color-border)]">
                  <button
                    type="button"
                    onClick={() => setShowCreateModal(false)}
                    className="ot-btn-secondary"
                    disabled={isSubmitting}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="ot-btn-primary" disabled={isSubmitting}>
                    {isSubmitting ? "Creating..." : "Submit proposal"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </Portal>
      )}

      {/* ── AI Insights Modal ── */}
      {showAiModal && (
        <Portal>
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 ot-modal-backdrop animate-fade-in"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowAiModal(null);
            }}
          >
            <div
              className="ot-modal-card w-full max-w-lg overflow-hidden flex flex-col"
              style={{ maxHeight: "90vh" }}
            >
              <div className="flex items-center justify-between p-5 bg-[#122020] text-white">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-[#9efc65] text-[#0b0b0c] flex items-center justify-center">
                    <BrainCircuit className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <div>
                    <h2 className="font-display text-sm font-semibold text-white">
                      AI financial risk intelligence
                    </h2>
                    <p className="text-xs text-white/65">
                      Autonomous analysis of budgetary impact
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAiModal(null)}
                  aria-label="Close AI insights"
                  className="w-8 h-8 rounded-full inline-flex items-center justify-center bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              <div className="p-5 overflow-y-auto custom-scrollbar space-y-4">
                {isAnalyzing ? (
                  <div className="py-12 flex flex-col items-center justify-center text-center">
                    <div className="w-11 h-11 border-2 border-[var(--color-border)] border-t-[var(--color-primary)] rounded-full animate-spin mb-3" />
                    <h3 className="font-display text-sm font-semibold text-[var(--color-text)]">
                      Evaluating proposal risk
                    </h3>
                    <p className="text-xs text-[var(--color-text-muted)] max-w-xs mt-1">
                      Cross-referencing requested amount against treasury balance and burn rate...
                    </p>
                  </div>
                ) : aiInsight ? (
                  <div className="animate-fade-in space-y-4">
                    <div className="flex items-center gap-3.5 bg-[var(--color-surface)] p-4 rounded-2xl border border-[var(--color-border)]">
                      <div
                        className={`w-12 h-12 rounded-2xl flex items-center justify-center text-base font-mono font-bold shrink-0 ${
                          aiInsight.riskScore <= 3
                            ? "bg-[#9efc65] text-[#0b0b0c]"
                            : aiInsight.riskScore <= 6
                            ? "bg-[#fde589] text-[#0b0b0c]"
                            : "bg-rose-600 text-white"
                        }`}
                      >
                        {aiInsight.riskScore}/10
                      </div>
                      <div>
                        <h4 className="font-display text-xs font-semibold text-[var(--color-text)] uppercase tracking-wider">
                          Risk score
                        </h4>
                        <p className="text-xs text-[var(--color-text-muted)] mt-0.5 leading-relaxed">
                          {aiInsight.riskReason}
                        </p>
                      </div>
                    </div>

                    <div>
                      <h4 className="text-xs font-display font-semibold text-[var(--color-text-muted)] uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                        <Info className="w-3.5 h-3.5" aria-hidden="true" /> Executive summary
                      </h4>
                      <p className="text-xs sm:text-sm text-[var(--color-text)] leading-relaxed bg-[var(--color-surface)] p-4 rounded-2xl border border-[var(--color-border)]">
                        {aiInsight.summary}
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="bg-[#9efc65]/15 border border-[#15803d]/20 p-3.5 rounded-2xl">
                        <h4 className="text-xs font-display font-semibold text-[#15803d] dark:text-[#9efc65] uppercase tracking-wider mb-2 flex items-center gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" /> Pros
                        </h4>
                        <ul className="space-y-1.5">
                          {aiInsight.pros?.map((pro, i) => (
                            <li
                              key={i}
                              className="text-xs text-[var(--color-text)] flex items-start gap-1.5 leading-snug"
                            >
                              <span className="text-[#15803d] dark:text-[#9efc65] shrink-0">
                                •
                              </span>
                              <span>{pro}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                      <div className="bg-rose-500/10 border border-rose-500/20 p-3.5 rounded-2xl">
                        <h4 className="text-xs font-display font-semibold text-rose-700 dark:text-rose-400 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" /> Cons
                        </h4>
                        <ul className="space-y-1.5">
                          {aiInsight.cons?.map((con, i) => (
                            <li
                              key={i}
                              className="text-xs text-[var(--color-text)] flex items-start gap-1.5 leading-snug"
                            >
                              <span className="text-rose-600 dark:text-rose-400 shrink-0">•</span>
                              <span>{con}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="text-center text-rose-600 dark:text-rose-400 py-6 text-xs">
                    Failed to load AI insights.
                  </div>
                )}
              </div>
            </div>
          </div>
        </Portal>
      )}

      {/* ── Vote Confirmation Modal ── */}
      {pendingVote && (
        <Portal>
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 ot-modal-backdrop animate-fade-in">
            <div className="ot-modal-card w-full max-w-sm p-6 flex flex-col gap-4">
              <div className="flex items-center gap-3">
                <div
                  className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                    pendingVote.support
                      ? "bg-[#9efc65] text-[#0b0b0c]"
                      : "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                  }`}
                >
                  <Vote className="w-5 h-5" aria-hidden="true" />
                </div>
                <div>
                  <h3 className="font-display font-semibold text-sm text-[var(--color-text)]">
                    Confirm on-chain vote
                  </h3>
                  <p className="text-xs text-[var(--color-text-muted)]">
                    This transaction is irreversible on Polygon.
                  </p>
                </div>
              </div>

              <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl p-4">
                <p className="text-[11px] text-[var(--color-text-muted)] mb-1">Proposal</p>
                <p className="font-display text-sm font-semibold text-[var(--color-text)] line-clamp-2">
                  {pendingVote.proposal.title}
                </p>
                <p
                  className={`text-xs mt-2.5 font-display font-bold uppercase ${
                    pendingVote.support
                      ? "text-[#15803d] dark:text-[#9efc65]"
                      : "text-rose-600 dark:text-rose-400"
                  }`}
                >
                  Decision: {pendingVote.support ? "YES (In Support)" : "NO (Against)"}
                </p>
              </div>

              <div className="flex gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setPendingVote(null)}
                  className="ot-btn-secondary flex-1"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={confirmVote}
                  className={`flex-1 py-2.5 px-4 rounded-full font-display text-xs font-bold transition-colors cursor-pointer ${
                    pendingVote.support
                      ? "bg-[#9efc65] hover:bg-[#b1ff80] text-[#0b0b0c]"
                      : "bg-rose-600 hover:bg-rose-700 text-white"
                  }`}
                >
                  Confirm {pendingVote.support ? "Yes" : "No"}
                </button>
              </div>
            </div>
          </div>
        </Portal>
      )}

      {/* ── Execute Proposal Confirmation Modal ── */}
      <ConfirmModal
        isOpen={Boolean(proposalToExecute)}
        title="Execute proposal on-chain"
        message={`Are you sure you want to execute proposal "${proposalToExecute?.title}" on-chain? This will execute authorized disbursements and record final DAO governance states on Polygon Amoy.`}
        confirmText="Execute on-chain"
        variant="primary"
        isLoading={Boolean(executingId)}
        onConfirm={confirmExecute}
        onCancel={() => setProposalToExecute(null)}
      />

      {/* ── Cancel Proposal Confirmation Modal ── */}
      <ConfirmModal
        isOpen={Boolean(proposalToCancel)}
        title="Cancel proposal"
        message={`Are you sure you want to permanently cancel proposal "${proposalToCancel?.title}"? Cancelled proposals cannot be reopened.`}
        confirmText="Cancel proposal"
        variant="danger"
        isLoading={Boolean(executingId)}
        onConfirm={confirmCancelProposal}
        onCancel={() => setProposalToCancel(null)}
      />
    </div>
  );
}
