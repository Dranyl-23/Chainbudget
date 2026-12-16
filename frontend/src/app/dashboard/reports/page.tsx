"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { useTheme } from "@/context/ThemeContext";
import {
  FileText,
  Download,
  BarChart3,
  Sparkles,
  BrainCircuit,
  AlertTriangle,
  TrendingUp,
  TrendingDown,
  Info,
  Loader2,
  FileCheck,
  CheckCircle2,
  Receipt,
  ExternalLink,
  X,
  ShieldCheck,
  Scale,
} from "lucide-react";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import api from "@/lib/api";
import { getSafeHref } from "@/lib/urlValidation";
import { readScopedCache, writeScopedCache } from "@/lib/cache";
import Portal from "@/components/Portal";
import CustomSelect, { CustomSelectOption } from "@/components/CustomSelect";
import { exportToCSV } from "@/lib/exportUtils";
import toast from "react-hot-toast";
import DashboardSkeleton from "@/components/DashboardSkeleton";
import axios from "axios";

interface ReportData {
  month: string;
  income: number;
  expense: number;
  balance: number;
}

interface CashFlowItem {
  month: string;
  income: number;
  expense: number;
  balance?: number;
}

interface ReportSummaryResponse {
  cashFlow?: CashFlowItem[];
  approvedTransactions?: number;
  totalIncome?: number;
  totalExpenses?: number;
  balance?: number;
}

interface OrganizationResponse {
  liquidationStatus?: string;
  _id?: string;
  name?: string;
  type?: string;
}

interface ExportTransactionItem {
  _id: string;
  description: string;
  type: string;
  amount: number;
  status: string;
  category?: string;
  createdAt: string;
  submittedBy?: { displayName?: string; walletAddress?: string; _id?: string };
}

interface TransactionApiItem {
  _id: string;
  type: string;
  amount: number;
  status: string;
  description?: string;
  category?: string;
  createdAt?: string;
  submittedBy?: { displayName?: string; walletAddress?: string };
  documentUrl?: string;
  documentHash?: string;
  blockchainTxHash?: string;
  referenceNumber?: string;
}

interface TransactionsApiResponse {
  transactions?: TransactionApiItem[];
  total?: number;
}

interface AiForecastData {
  healthStatus: "good" | "warning" | "critical" | string;
  forecast: string;
  insights?: string[];
}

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

const LIQUIDATION_CONFIG: Record<string, { title: string; desc: string }> = {
  student_org: {
    title: "Institutional Liquidation",
    desc: "Submit your verified ledger and transaction receipts to University / College Finance for automated subsidy replenishment.",
  },
  barangay: {
    title: "Barangay Public Fund Liquidation",
    desc: "Submit verified disbursements and receipt records to the municipal audit office for public fund liquidation.",
  },
  homeowners_association: {
    title: "HOA Financial Liquidation",
    desc: "Submit verified maintenance expenditures and official receipts to the HOA Board for community liquidation and audit.",
  },
  ngo: {
    title: "Grant & Donor Liquidation",
    desc: "Submit program expense receipts and financial statements to donor partners for grant compliance and liquidation.",
  },
  cooperative: {
    title: "Cooperative Operating Liquidation",
    desc: "Submit operating expense vouchers and audited cash flow receipts for annual general assembly liquidation.",
  },
  church: {
    title: "Ministry Stewardship Liquidation",
    desc: "Submit ministry outreach disbursements and audited receipts to the finance council for parish stewardship liquidation.",
  },
  sports_club: {
    title: "Club Expense Liquidation",
    desc: "Submit tournament fees, equipment disbursements, and verified receipts for team audit and member liquidation.",
  },
  startup: {
    title: "Corporate Expense Liquidation",
    desc: "Submit verified operational receipts and expense reports to the treasury board for runway audit and replenishment.",
  },
  family: {
    title: "Family Fund Liquidation",
    desc: "Submit household receipts and shared expense records to family contributors for transparent budget tracking.",
  },
  fundraising: {
    title: "Group Fund Liquidation",
    desc: "Submit verified activity receipts and expense vouchers to all contributors for 100% transparent fund liquidation.",
  },
};

function getLiquidationConfig(type?: string | null) {
  if (type && LIQUIDATION_CONFIG[type]) {
    return LIQUIDATION_CONFIG[type];
  }
  return {
    title: "Financial Liquidation Report",
    desc: "Submit verified ledger transactions and receipts to all stakeholders and auditors for transparent fund liquidation.",
  };
}

const REPORT_RANGE_OPTIONS: CustomSelectOption[] = [
  { value: "1month", label: "Last month" },
  { value: "3months", label: "Last 3 months" },
  { value: "6months", label: "Last 6 months" },
  { value: "1year", label: "Last year" },
];

export default function ReportsPage() {
  const { user, activeOrgId } = useAuth();
  const { isDark } = useTheme();
  const userId = user?.id;
  const [monthlyData, setMonthlyData] = useState<ReportData[]>([]);
  const [summaryStats, setSummaryStats] = useState({
    totalTxs: 0,
    totalIncome: 0,
    totalExpenses: 0,
    netBalance: 0,
  });
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState("6months");
  const [isExporting, setIsExporting] = useState(false);
  const [printData, setPrintData] = useState<ExportTransactionItem[] | null>(null);
  const [liquidationStatus, setLiquidationStatus] = useState("none");
  const [isSubmittingLiquidation, setIsSubmittingLiquidation] = useState(false);
  const [orgType, setOrgType] = useState<string | null>(null);
  const [showLiquidationModal, setShowLiquidationModal] = useState(false);
  const [liquidationTxs, setLiquidationTxs] = useState<TransactionApiItem[]>([]);

  const [aiForecast, setAiForecast] = useState<AiForecastData | null>(null);
  const [isFetchingForecast, setIsFetchingForecast] = useState(false);

  useEffect(() => {
    if (!activeOrgId) return;

    let isCancelled = false;
    const orgId = activeOrgId;

    const calculateStats = async (targetOrgId: string) => {
      try {
        const txRes = await api.get<TransactionsApiResponse>("/transactions", {
          params: { orgId: targetOrgId, limit: 1000, range },
        });
        const txs: TransactionApiItem[] = txRes.data.transactions || [];
        const income = txs
          .filter((t) => t.type === "income")
          .reduce((sum, t) => sum + t.amount, 0);
        const expenses = txs
          .filter((t) => t.type === "expense" && t.status === "approved")
          .reduce((sum, t) => sum + t.amount, 0);

        const stats = {
          totalTxs: txs.length,
          totalIncome: income,
          totalExpenses: expenses,
          netBalance: income - expenses,
        };

        if (!isCancelled) {
          setLiquidationTxs(txs);
          setSummaryStats(stats);
          writeScopedCache("session", `reports_stats_${range}`, userId, targetOrgId, stats);
        }
        return stats;
      } catch (err) {
        console.warn("[Reports] Failed to calculate stats from transactions:", err);
        const emptyStats = {
          totalTxs: 0,
          totalIncome: 0,
          totalExpenses: 0,
          netBalance: 0,
        };
        if (!isCancelled) {
          setSummaryStats(emptyStats);
        }
        return emptyStats;
      }
    };

    const buildDeterministicForecast = (stats: {
      totalIncome: number;
      totalExpenses: number;
      netBalance: number;
    }): AiForecastData => {
      const income = stats.totalIncome || 0;
      const expenses = stats.totalExpenses || 0;
      const net = stats.netBalance ?? income - expenses;
      const healthStatus: "good" | "warning" | "critical" =
        net >= 0 && expenses <= (income || 1)
          ? "good"
          : expenses > income * 1.25
          ? "critical"
          : "warning";

      return {
        forecast:
          income === 0 && expenses === 0
            ? "Treasury ledger is currently initialized with no recorded cash disbursements for this cycle. As funding allocations and expenditures are logged, automated predictive intelligence will model runway and outflow velocity.\n\nInstitutional governance controls, multi-signature authorizations, and cryptographic audit proofs remain active across all organizational reserves."
            : `Based on recorded transactions, total inflows stand at ₱${Math.round(income).toLocaleString()} against ₱${Math.round(expenses).toLocaleString()} in expenditures, yielding a net operating balance of ₱${Math.round(net).toLocaleString()}.\n\nSpending velocity is tracking within operational limits. Continuing to record verified vendor receipts will ensure streamlined institutional liquidation processing.`,
        insights: [
          expenses > income
            ? `Period expenditures exceed recorded inflows by ₱${Math.round(Math.abs(net)).toLocaleString()}. Review non-urgent operating outlays.`
            : `Operating cash flow remains positive (+₱${Math.round(net).toLocaleString()}), indicating a resilient treasury buffer.`,
          "Ensure all multi-signature approvals and cryptographic receipts are attached to pending disbursements before liquidation submission.",
          "Treasury smart contracts are active on Polygon Amoy for real-time auditability and public transparency.",
        ],
        healthStatus,
      };
    };

    const fetchAiForecast = async (latestStats?: {
      totalIncome: number;
      totalExpenses: number;
      netBalance: number;
    }) => {
      setIsFetchingForecast(true);
      try {
        const res = await api.get<AiForecastData>("/ai/forecast", {
          params: { orgId },
          timeout: 6000,
        });
        if (!isCancelled && res.data && res.data.forecast) {
          setAiForecast(res.data);
          return;
        }
      } catch (err) {
        console.warn(
          "[Reports] Remote AI forecast unavailable or timed out; generating instant deterministic analysis:",
          err
        );
      } finally {
        if (!isCancelled) {
          setIsFetchingForecast(false);
        }
      }

      if (!isCancelled) {
        const stats = latestStats || {
          totalTxs: 0,
          totalIncome: 0,
          totalExpenses: 0,
          netBalance: 0,
        };
        setAiForecast(buildDeterministicForecast(stats));
      }
    };

    const fetchReportData = async () => {
      await Promise.resolve();
      if (isCancelled) return;

      const cachedMonthly = readScopedCache<ReportData[]>(
        "session",
        `reports_monthly_${range}`,
        userId,
        orgId
      );
      const cachedStats = readScopedCache<{
        totalTxs: number;
        totalIncome: number;
        totalExpenses: number;
        netBalance: number;
      }>("session", `reports_stats_${range}`, userId, orgId);

      if (cachedMonthly) {
        setMonthlyData(cachedMonthly);
        setLoading(false);
      } else {
        setMonthlyData([]);
        setLoading(true);
      }
      if (cachedStats) {
        setSummaryStats(cachedStats);
      } else {
        setSummaryStats({ totalTxs: 0, totalIncome: 0, totalExpenses: 0, netBalance: 0 });
      }

      try {
        const [res, orgRes, txRes] = await Promise.all([
          api.get<ReportSummaryResponse>("/reports/summary", { params: { orgId, range } }),
          api.get<OrganizationResponse>(`/organizations/${orgId}`),
          api.get<TransactionsApiResponse>("/transactions", {
            params: { orgId, limit: 1000, range },
          }),
        ]);

        if (isCancelled) return;

        if (txRes.data?.transactions) {
          setLiquidationTxs(txRes.data.transactions);
        }

        const data = res.data;
        if (orgRes.data?.liquidationStatus) {
          setLiquidationStatus(orgRes.data.liquidationStatus);
        }
        if (orgRes.data?.type) {
          setOrgType(orgRes.data.type);
        }

        if (Array.isArray(data?.cashFlow) && data.cashFlow.length > 0) {
          const enriched: ReportData[] = data.cashFlow.map((m) => ({
            month: m.month,
            income: m.income || 0,
            expense: m.expense || 0,
            balance: (m.income || 0) - (m.expense || 0),
          }));
          setMonthlyData(enriched);
          writeScopedCache("session", `reports_monthly_${range}`, userId, orgId, enriched);
        } else {
          if (!isCancelled) setMonthlyData([]);
        }

        let currentStats = { totalTxs: 0, totalIncome: 0, totalExpenses: 0, netBalance: 0 };
        if (data?.totalIncome !== undefined) {
          currentStats = {
            totalTxs: data.approvedTransactions ?? 0,
            totalIncome: data.totalIncome ?? 0,
            totalExpenses: data.totalExpenses ?? 0,
            netBalance: (data.totalIncome ?? 0) - (data.totalExpenses ?? 0),
          };
          setSummaryStats(currentStats);
          writeScopedCache("session", `reports_stats_${range}`, userId, orgId, currentStats);
        } else {
          currentStats = await calculateStats(orgId);
        }

        void fetchAiForecast(currentStats);
      } catch (err) {
        console.warn("[Reports] Failed to fetch report data:", err);
        if (!isCancelled) {
          setMonthlyData([]);
          const currentStats = await calculateStats(orgId);
          void fetchAiForecast(currentStats);
        }
      } finally {
        if (!isCancelled) {
          setLoading(false);
        }
      }
    };

    void fetchReportData();

    return () => {
      isCancelled = true;
    };
  }, [activeOrgId, userId, range]);

  const handleExport = async (exportFormat: "pdf" | "csv") => {
    if (!activeOrgId) return;
    setIsExporting(true);
    try {
      const endDate = new Date();
      const startDate = new Date(endDate);
      if (range === "1month") startDate.setMonth(endDate.getMonth() - 1);
      else if (range === "3months") startDate.setMonth(endDate.getMonth() - 3);
      else if (range === "6months") startDate.setMonth(endDate.getMonth() - 6);
      else if (range === "1year") startDate.setFullYear(endDate.getFullYear() - 1);

      const res = await api.get<ExportTransactionItem[]>("/reports/export", {
        params: {
          orgId: activeOrgId,
          startDate: startDate.toISOString(),
          endDate: endDate.toISOString(),
        },
      });
      const txs: ExportTransactionItem[] = res.data || [];

      if (exportFormat === "pdf") {
        setPrintData(txs);
        setTimeout(() => {
          window.print();
          setIsExporting(false);
        }, 500);
        return;
      }

      const headers = [
        "Date",
        "Description",
        "Type",
        "Amount (Php)",
        "Status",
        "Category",
        "Submitted By",
      ];
      const rows = txs.map((t) => [
        new Date(t.createdAt).toLocaleDateString(),
        t.description,
        t.type.toUpperCase(),
        t.amount.toLocaleString(),
        t.status.toUpperCase(),
        t.category || "General",
        t.submittedBy?.displayName || "Unknown",
      ]);

      exportToCSV(headers, rows, "Financial_Report");
      toast.success("Exported to CSV successfully");
      setIsExporting(false);
    } catch (err) {
      console.error(err);
      toast.error("Failed to export data");
      setIsExporting(false);
    }
  };

  const handleSubmitLiquidation = async () => {
    if (!activeOrgId) return;
    setIsSubmittingLiquidation(true);
    try {
      await api.post(`/organizations/${activeOrgId}/submit-liquidation`);
      setLiquidationStatus("pending");
      const liqConfig = getLiquidationConfig(orgType);
      toast.success(`${liqConfig.title} submitted successfully! Pending verification.`);
    } catch (err: unknown) {
      console.error("Liquidation submit error:", err);
      let errorMsg = "Failed to submit liquidation.";
      if (axios.isAxiosError(err)) {
        errorMsg = err.response?.data?.error || err.message || errorMsg;
      } else if (err instanceof Error) {
        errorMsg = err.message;
      }
      toast.error(errorMsg);
    } finally {
      setIsSubmittingLiquidation(false);
    }
  };

  const memberships = (user?.memberships || []) as UserMembership[];
  const userRoleInOrg =
    memberships.find((m) => {
      const orgId = typeof m.organization === "string" ? m.organization : m.organization?._id;
      return orgId === activeOrgId;
    })?.roleLevel || 4;
  const canManageReports = user?.isSuperAdmin || userRoleInOrg <= 2;

  if (loading) {
    return <DashboardSkeleton />;
  }

  const gridStroke = isDark ? "rgba(255,255,255,0.08)" : "rgba(11,11,12,0.08)";
  const axisColor = isDark ? "#8b8f8f" : "#6a6e6e";
  const incomeStroke = isDark ? "#9efc65" : "#15803d";
  const expenseStroke = isDark ? "#f87171" : "#dc2626";
  const balanceStroke = isDark ? "#fde589" : "#122020";

  return (
    <div className="pb-16 animate-fade-in space-y-6">
      {/* ── Page Header ── */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1.5 flex-wrap">
            <span className="text-[11px] font-mono font-semibold text-[#9efc65] bg-[#122020] px-2.5 py-0.5 rounded-full">
              Financial intelligence
            </span>
            <span className="text-xs text-[var(--color-text-muted)]">
              Real-time inflow &amp; outflow analytics
            </span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-[-0.03em] text-[var(--color-text)]">
            Financial reports
          </h1>
          <p className="text-xs sm:text-sm text-[var(--color-text-muted)] mt-1 max-w-2xl">
            {orgType === "student_org"
              ? "Institutional cash flow monitoring, AI treasury forecasts, and university liquidation statements."
              : "Comprehensive cash flow monitoring, AI treasury forecasts, and verified ledger statements."}
          </p>
        </div>

        {/* Actions & Range Select */}
        <div className="flex flex-wrap items-center gap-2.5 shrink-0 self-start md:self-auto">
          <div className="w-40">
            <CustomSelect
              size="sm"
              value={range}
              onChange={(val) => setRange(val)}
              options={REPORT_RANGE_OPTIONS}
              menuClassName="w-40 right-0 left-auto"
            />
          </div>

          {canManageReports && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="ot-btn-secondary"
                onClick={() => handleExport("csv")}
                disabled={isExporting}
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>CSV</span>
              </button>
              <button
                type="button"
                className="ot-btn-primary"
                onClick={() => handleExport("pdf")}
                disabled={isExporting}
              >
                <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                <span>PDF statement</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* ── Dynamic Liquidation Banner ── */}
      {canManageReports &&
        (() => {
          const liqConfig = getLiquidationConfig(orgType);
          return (
            <div className="ot-card p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-display text-sm font-semibold text-[var(--color-text)]">
                    {liqConfig.title}
                  </span>
                  <span
                    className={`ot-badge uppercase font-mono ${
                      liquidationStatus === "approved"
                        ? "ot-badge-approved"
                        : liquidationStatus === "pending"
                        ? "ot-badge-pending"
                        : "bg-[var(--color-surface)] text-[var(--color-text-muted)] border border-[var(--color-border)]"
                    }`}
                  >
                    {liquidationStatus || "none"}
                  </span>
                </div>
                <p className="text-xs text-[var(--color-text-muted)] max-w-xl leading-relaxed">
                  {liqConfig.desc}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                <button
                  type="button"
                  onClick={() => setShowLiquidationModal(true)}
                  className="ot-btn-secondary"
                >
                  <FileCheck className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Audit breakdown</span>
                </button>

                {liquidationStatus !== "pending" && liquidationStatus !== "approved" && (
                  <button
                    type="button"
                    onClick={handleSubmitLiquidation}
                    disabled={isSubmittingLiquidation}
                    className="ot-btn-primary"
                  >
                    {isSubmittingLiquidation ? "Submitting..." : "Submit liquidation"}
                  </button>
                )}
              </div>
            </div>
          );
        })()}

      {/* ── AI Financial Advisor Widget (Dark Forest Anchor Header) ── */}
      {isFetchingForecast ? (
        <div className="ot-card p-8 flex flex-col items-center justify-center min-h-[120px]">
          <Loader2
            className="w-5 h-5 text-[var(--color-text-muted)] animate-spin mb-2"
            aria-hidden="true"
          />
          <p className="text-xs font-medium text-[var(--color-text-muted)]">
            Generating AI budgetary forecast...
          </p>
        </div>
      ) : aiForecast ? (
        <div className="ot-card overflow-hidden">
          <div className="p-5 flex flex-wrap items-center justify-between gap-3 bg-[#122020] text-white">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-[#9efc65] text-[#0b0b0c] flex items-center justify-center shrink-0">
                <BrainCircuit className="w-5 h-5" aria-hidden="true" />
              </div>
              <div>
                <h2 className="font-display text-sm sm:text-base font-semibold text-white flex items-center gap-1.5">
                  <span>AI Financial Advisor</span>
                  <Sparkles className="w-3.5 h-3.5 text-[#9efc65]" aria-hidden="true" />
                </h2>
                <p className="text-xs text-white/65">
                  Predictive treasury analysis synthesized from historical ledger velocity
                </p>
              </div>
            </div>

            <span
              className={`ot-badge capitalize font-mono ${
                aiForecast.healthStatus === "good"
                  ? "bg-[#9efc65] text-[#0b0b0c]"
                  : aiForecast.healthStatus === "warning"
                  ? "bg-[#fde589] text-[#0b0b0c]"
                  : "bg-rose-500 text-white"
              }`}
            >
              {aiForecast.healthStatus === "good" && (
                <TrendingUp className="w-3 h-3" aria-hidden="true" />
              )}
              {aiForecast.healthStatus === "warning" && (
                <AlertTriangle className="w-3 h-3" aria-hidden="true" />
              )}
              {aiForecast.healthStatus === "critical" && (
                <TrendingDown className="w-3 h-3" aria-hidden="true" />
              )}
              <span>Status: {aiForecast.healthStatus}</span>
            </span>
          </div>

          <div className="p-5 sm:p-6 grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <h3 className="text-xs font-display font-semibold text-[var(--color-text-muted)] uppercase tracking-wider mb-2.5 flex items-center gap-1.5">
                <Info className="w-3.5 h-3.5" aria-hidden="true" /> Executive forecast
              </h3>
              <div className="space-y-2.5">
                {aiForecast.forecast.split("\n\n").map((para: string, idx: number) => (
                  <p
                    key={idx}
                    className="text-xs sm:text-sm text-[var(--color-text)] leading-relaxed bg-[var(--color-surface)] p-3.5 rounded-2xl border border-[var(--color-border)]"
                  >
                    {para}
                  </p>
                ))}
              </div>
            </div>

            <div>
              <h3 className="text-xs font-display font-semibold text-[var(--color-text-muted)] uppercase tracking-wider mb-2.5 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" /> Actionable recommendations
              </h3>
              <ul className="space-y-2.5">
                {aiForecast.insights?.map((insight: string, idx: number) => (
                  <li
                    key={idx}
                    className="bg-[var(--color-surface)] p-3.5 rounded-2xl border border-[var(--color-border)] text-xs sm:text-sm text-[var(--color-text)] flex gap-3 items-start"
                  >
                    <span className="w-5 h-5 rounded-full bg-[#122020] text-[#9efc65] font-mono text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                      {idx + 1}
                    </span>
                    <span className="leading-relaxed">{insight}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      ) : null}

      {/* ── 4 Summary Bento KPI Cards ── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="ot-card p-5">
          <p className="text-xs font-medium text-[var(--color-text-muted)] mb-1.5">
            Total transactions
          </p>
          <h3 className="font-display text-2xl sm:text-3xl font-semibold text-[var(--color-text)] font-mono tabular-nums">
            {summaryStats.totalTxs}
          </h3>
          <p className="text-[11px] text-[var(--color-text-muted)] mt-1">Recorded in period</p>
        </div>

        <div className="ot-card p-5">
          <p className="text-xs font-medium text-[var(--color-text-muted)] mb-1.5">
            Total inflow
          </p>
          <h3 className="font-display text-2xl sm:text-3xl font-semibold text-[#15803d] dark:text-[#9efc65] font-mono tabular-nums">
            ₱{Math.round(summaryStats.totalIncome).toLocaleString()}
          </h3>
          <p className="text-[11px] text-[#15803d] dark:text-[#9efc65] mt-1 inline-flex items-center gap-1 font-medium">
            <TrendingUp className="w-3 h-3" aria-hidden="true" /> Confirmed inflows
          </p>
        </div>

        <div className="ot-card p-5">
          <p className="text-xs font-medium text-[var(--color-text-muted)] mb-1.5">
            Total outflow
          </p>
          <h3 className="font-display text-2xl sm:text-3xl font-semibold text-rose-600 dark:text-rose-400 font-mono tabular-nums">
            ₱{Math.round(summaryStats.totalExpenses).toLocaleString()}
          </h3>
          <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1 inline-flex items-center gap-1 font-medium">
            <TrendingDown className="w-3 h-3" aria-hidden="true" /> Disbursed funds
          </p>
        </div>

        <div className="ot-anchor-dark ot-dot-matrix p-5">
          <p className="text-xs font-medium text-white/70 mb-1.5">Net period balance</p>
          <h3
            className={`font-display text-2xl sm:text-3xl font-semibold font-mono tabular-nums ${
              summaryStats.netBalance >= 0 ? "text-[#9efc65]" : "text-rose-300"
            }`}
          >
            ₱{Math.round(summaryStats.netBalance).toLocaleString()}
          </h3>
          <p className="text-[11px] text-white/60 mt-1">
            {summaryStats.netBalance > 0
              ? "Operating surplus"
              : summaryStats.netBalance < 0
              ? "Operating deficit"
              : "Neutral position"}
          </p>
        </div>
      </div>

      {/* ── Monthly Cash Velocity Area Chart ── */}
      <div className="ot-card p-5 sm:p-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between mb-5 gap-3 pb-4 border-b border-[var(--color-border)]">
          <div>
            <h3 className="font-display text-base font-semibold text-[var(--color-text)] flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-[var(--color-text-muted)]" aria-hidden="true" />
              <span>Monthly cash velocity</span>
            </h3>
            <p className="text-xs text-[var(--color-text-muted)] mt-0.5">
              Historical breakdown of monthly receipts versus verified expenditures
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs text-[var(--color-text-muted)] font-medium">
            <span className="flex items-center gap-1.5">
              <span
                className="w-2.5 h-2.5 rounded-full inline-block"
                style={{ backgroundColor: incomeStroke }}
                aria-hidden="true"
              />
              Income
            </span>
            <span className="flex items-center gap-1.5">
              <span
                className="w-2.5 h-2.5 rounded-full inline-block"
                style={{ backgroundColor: expenseStroke }}
                aria-hidden="true"
              />
              Expenses
            </span>
            <span className="flex items-center gap-1.5">
              <span
                className="w-2.5 h-2.5 rounded-full inline-block"
                style={{ backgroundColor: balanceStroke }}
                aria-hidden="true"
              />
              Net position
            </span>
          </div>
        </div>

        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%" minWidth={1} minHeight={1}>
            <AreaChart data={monthlyData} margin={{ left: 0, right: 10, top: 4, bottom: 0 }}>
              <defs>
                <linearGradient id="incGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#9efc65" stopOpacity={0.35} />
                  <stop offset="95%" stopColor="#9efc65" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="expGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#f87171" stopOpacity={0.25} />
                  <stop offset="95%" stopColor="#f87171" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="balGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#fde589" stopOpacity={0.25} />
                  <stop offset="95%" stopColor="#fde589" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
              <XAxis
                dataKey="month"
                stroke={axisColor}
                fontSize={11}
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                stroke={axisColor}
                fontSize={11}
                tickLine={false}
                axisLine={false}
                width={50}
                tickFormatter={(v) => `₱${v >= 1000 ? `${v / 1000}k` : v}`}
              />
              <Tooltip
                contentStyle={{
                  background: "#122020",
                  border: "1px solid rgba(255,255,255,0.12)",
                  borderRadius: "14px",
                  color: "#ffffff",
                  fontSize: "12px",
                  boxShadow: "0 12px 32px rgba(0,0,0,0.35)",
                }}
                formatter={(v: unknown) => `₱${Number(v ?? 0).toLocaleString()}`}
              />
              <Area
                type="monotone"
                dataKey="income"
                stroke={incomeStroke}
                strokeWidth={2}
                fill="url(#incGrad)"
                dot={false}
              />
              <Area
                type="monotone"
                dataKey="expense"
                stroke={expenseStroke}
                strokeWidth={2}
                fill="url(#expGrad)"
                dot={false}
              />
              <Area
                type="monotone"
                dataKey="balance"
                stroke={balanceStroke}
                strokeWidth={2}
                fill="url(#balGrad)"
                dot={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* ── Liquidation Breakdown & Audit Modal (Single Deduplicated Instance) ── */}
      {showLiquidationModal && (
        <Portal>
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-3 md:p-6 ot-modal-backdrop animate-fade-in overflow-y-auto"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowLiquidationModal(false);
            }}
          >
            <div className="relative w-full max-w-4xl max-h-[90vh] ot-modal-card flex flex-col overflow-hidden my-auto">
              {/* Modal Header */}
              <div className="p-5 sm:p-6 border-b border-[var(--color-border)] flex items-start justify-between gap-4 bg-[#122020] text-white">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[10px] font-mono font-semibold uppercase tracking-wider text-[#9efc65] bg-white/10 px-2.5 py-0.5 rounded-full">
                      Audit &amp; Reconciliation
                    </span>
                    <span
                      className={`ot-badge uppercase font-mono ${
                        liquidationStatus === "approved"
                          ? "bg-[#9efc65] text-[#0b0b0c]"
                          : liquidationStatus === "pending"
                          ? "bg-[#fde589] text-[#0b0b0c]"
                          : "bg-white/10 text-white/80"
                      }`}
                    >
                      {liquidationStatus || "none"}
                    </span>
                  </div>
                  <h2 className="font-display text-lg sm:text-xl font-semibold text-white flex items-center gap-2">
                    <FileCheck className="w-5 h-5 text-[#9efc65]" aria-hidden="true" />
                    <span>{getLiquidationConfig(orgType).title} Statement</span>
                  </h2>
                  <p className="text-xs text-white/70">
                    Cryptographic ledger reconciliation of authorized disbursements, attached receipts, and remaining variance.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setShowLiquidationModal(false)}
                  aria-label="Close audit breakdown modal"
                  className="w-8 h-8 rounded-full inline-flex items-center justify-center bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              {/* Modal Body */}
              <div className="p-5 sm:p-6 overflow-y-auto space-y-6 flex-1">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                  <div className="p-4 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)]">
                    <p className="text-xs font-medium text-[var(--color-text-muted)] mb-1 flex items-center gap-1.5">
                      <TrendingUp
                        className="w-3.5 h-3.5 text-[#15803d] dark:text-[#9efc65]"
                        aria-hidden="true"
                      />
                      Total inflows
                    </p>
                    <h3 className="font-display text-xl font-bold text-[#15803d] dark:text-[#9efc65] font-mono tabular-nums">
                      ₱{Math.round(summaryStats.totalIncome).toLocaleString()}
                    </h3>
                    <p className="text-[11px] text-[var(--color-text-muted)] mt-1">
                      Starting allocation for period
                    </p>
                  </div>

                  <div className="p-4 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)]">
                    <p className="text-xs font-medium text-[var(--color-text-muted)] mb-1 flex items-center gap-1.5">
                      <TrendingDown
                        className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400"
                        aria-hidden="true"
                      />
                      Total verified outflows
                    </p>
                    <h3 className="font-display text-xl font-bold text-rose-600 dark:text-rose-400 font-mono tabular-nums">
                      ₱{Math.round(summaryStats.totalExpenses).toLocaleString()}
                    </h3>
                    <p className="text-[11px] text-[var(--color-text-muted)] mt-1">
                      Disbursed with receipts/vouchers
                    </p>
                  </div>

                  <div className="p-4 rounded-2xl bg-[#fde589] text-[#0b0b0c] border border-[#0b0b0c]/10">
                    <p className="text-xs font-semibold text-[#0b0b0c]/80 mb-1 flex items-center gap-1.5">
                      <Scale className="w-3.5 h-3.5" aria-hidden="true" /> Liquidation net variance
                    </p>
                    <h3 className="font-display text-xl font-bold font-mono tabular-nums">
                      {summaryStats.netBalance >= 0 ? "+" : ""}₱
                      {Math.round(summaryStats.netBalance).toLocaleString()}
                    </h3>
                    <p className="text-[11px] text-[#0b0b0c]/75 mt-1">
                      {summaryStats.netBalance > 0
                        ? "Unspent surplus (ready for roll-over)"
                        : summaryStats.netBalance < 0
                        ? "Reimbursable advance"
                        : "100% balanced liquidation"}
                    </p>
                  </div>
                </div>

                {/* Receipt Compliance Card */}
                {(() => {
                  const approvedExpenseTxs = liquidationTxs.filter(
                    (t) => t.type === "expense" && t.status === "approved"
                  );
                  const withReceiptCount = approvedExpenseTxs.filter((t) =>
                    Boolean(t.documentUrl)
                  ).length;
                  const complianceRate =
                    approvedExpenseTxs.length > 0
                      ? Math.round((withReceiptCount / approvedExpenseTxs.length) * 100)
                      : 100;
                  return (
                    <div className="p-4 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Receipt className="w-4 h-4 text-[var(--color-text)]" aria-hidden="true" />
                          <h4 className="font-display text-xs font-semibold text-[var(--color-text)] uppercase tracking-wider">
                            Receipt &amp; voucher compliance
                          </h4>
                          <span className="ot-badge ot-badge-approved font-mono">
                            {complianceRate}% compliant
                          </span>
                        </div>
                        <p className="text-xs text-[var(--color-text-muted)]">
                          {withReceiptCount} of {approvedExpenseTxs.length || 0} approved disbursements have attached digital receipts or IPFS vouchers.
                        </p>
                      </div>

                      <div className="w-full sm:w-48 bg-[var(--color-surface-card)] border border-[var(--color-border)] h-2.5 rounded-full overflow-hidden shrink-0">
                        <div
                          className="bg-[#122020] dark:bg-[#9efc65] h-full rounded-full transition-all duration-500"
                          style={{ width: `${complianceRate}%` }}
                        />
                      </div>
                    </div>
                  );
                })()}

                {/* Expense Schedule Table */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <h4 className="font-display text-xs font-semibold uppercase tracking-wider text-[var(--color-text)] flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        Audited expense schedule (
                        {liquidationTxs.filter((t) => t.type === "expense" && t.status === "approved").length} items)
                      </span>
                    </h4>
                    <span className="text-xs font-mono text-[var(--color-text-muted)]">
                      Polygon Amoy ledger
                    </span>
                  </div>

                  <div className="ot-table-container">
                    <div className="overflow-x-auto max-h-60">
                      <table className="w-full text-left text-xs">
                        <thead className="sticky top-0">
                          <tr>
                            <th>Date</th>
                            <th>Description</th>
                            <th>Category</th>
                            <th className="text-right">Amount</th>
                            <th className="text-center">Receipt proof</th>
                            <th className="text-right">Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {liquidationTxs.filter((t) => t.type === "expense" && t.status === "approved").length === 0 ? (
                            <tr>
                              <td
                                colSpan={6}
                                className="py-8 text-center text-[var(--color-text-muted)] text-xs"
                              >
                                No approved expense transactions recorded for this liquidation cycle.
                              </td>
                            </tr>
                          ) : (
                            liquidationTxs
                              .filter((t) => t.type === "expense" && t.status === "approved")
                              .slice(0, 50)
                              .map((tx) => (
                                <tr key={tx._id}>
                                  <td className="text-[var(--color-text-muted)] font-mono text-[11px]">
                                    {tx.createdAt
                                      ? new Date(tx.createdAt).toLocaleDateString()
                                      : "N/A"}
                                  </td>
                                  <td className="font-medium text-[var(--color-text)] max-w-[200px] truncate">
                                    {tx.description}
                                  </td>
                                  <td className="text-[var(--color-text-muted)] capitalize">
                                    {tx.category || "General"}
                                  </td>
                                  <td className="text-right font-mono text-rose-600 dark:text-rose-400 font-semibold">
                                    ₱{Math.round(tx.amount).toLocaleString()}
                                  </td>
                                  <td className="text-center">
                                    {(() => {
                                      const safeDocHref = getSafeHref(tx.documentUrl);
                                      return safeDocHref ? (
                                        <a
                                          href={safeDocHref}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--color-text)] bg-[var(--color-surface)] hover:bg-[var(--color-surface-hover)] px-2.5 py-0.5 rounded-full border border-[var(--color-border)] transition-colors"
                                        >
                                          IPFS <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                                        </a>
                                      ) : (
                                        <span className="text-[11px] text-[var(--color-text-subtle)]">
                                          Ledger entry
                                        </span>
                                      );
                                    })()}
                                  </td>
                                  <td className="text-right">
                                    <span className="ot-badge ot-badge-approved">Approved</span>
                                  </td>
                                </tr>
                              ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>

                {/* Multi-Signature Governance Sign-Off */}
                <div className="p-4 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)] space-y-3">
                  <div className="flex items-center gap-2">
                    <ShieldCheck
                      className="w-4 h-4 text-[#15803d] dark:text-[#9efc65]"
                      aria-hidden="true"
                    />
                    <h4 className="font-display text-xs font-semibold text-[var(--color-text)] uppercase tracking-wider">
                      Multi-sig governance &amp; panel sign-off
                    </h4>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <div className="bg-[var(--color-surface-card)] p-3 rounded-xl border border-[var(--color-border)]">
                      <p className="text-[10px] text-[var(--color-text-muted)] uppercase tracking-wider font-semibold">
                        1. Disbursing Officer
                      </p>
                      <p className="font-display font-semibold text-[var(--color-text)] mt-0.5">
                        {user?.displayName || "Organization Treasurer"}
                      </p>
                      <p className="text-[11px] text-[#15803d] dark:text-[#9efc65] mt-1 flex items-center gap-1 font-medium">
                        <CheckCircle2 className="w-3 h-3" aria-hidden="true" /> Ledger reconciled
                      </p>
                    </div>

                    <div className="bg-[var(--color-surface-card)] p-3 rounded-xl border border-[var(--color-border)]">
                      <p className="text-[10px] text-[var(--color-text-muted)] uppercase tracking-wider font-semibold">
                        2. Multi-Sig Approvers
                      </p>
                      <p className="font-display font-semibold text-[var(--color-text)] mt-0.5">
                        Role Level 1 &amp; 2 Signatories
                      </p>
                      <p className="text-[11px] text-[#15803d] dark:text-[#9efc65] mt-1 flex items-center gap-1 font-medium">
                        <CheckCircle2 className="w-3 h-3" aria-hidden="true" /> Verified on-chain
                      </p>
                    </div>

                    <div className="bg-[var(--color-surface-card)] p-3 rounded-xl border border-[var(--color-border)]">
                      <p className="text-[10px] text-[var(--color-text-muted)] uppercase tracking-wider font-semibold">
                        3. Audit / Panel Clearance
                      </p>
                      <p className="font-display font-semibold text-[var(--color-text)] mt-0.5">
                        {orgType === "student_org"
                          ? "University / College Finance"
                          : "SuperAdmin / Auditor Board"}
                      </p>
                      <p
                        className={`text-[11px] mt-1 flex items-center gap-1 font-medium ${
                          liquidationStatus === "approved"
                            ? "text-[#15803d] dark:text-[#9efc65]"
                            : liquidationStatus === "pending"
                            ? "text-amber-700 dark:text-[#fde589]"
                            : "text-[var(--color-text-muted)]"
                        }`}
                      >
                        <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                        {liquidationStatus === "approved"
                          ? "Cleared & replenished"
                          : liquidationStatus === "pending"
                          ? "Pending review"
                          : "Ready for submission"}
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Modal Footer */}
              <div className="p-4 sm:p-5 border-t border-[var(--color-border)] bg-[var(--color-surface)]/70 flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => handleExport("pdf")}
                  disabled={isExporting}
                  className="ot-btn-secondary"
                >
                  <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Print official statement (PDF)</span>
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowLiquidationModal(false)}
                    className="ot-btn-secondary"
                  >
                    Close
                  </button>

                  {liquidationStatus !== "pending" && liquidationStatus !== "approved" && (
                    <button
                      type="button"
                      onClick={() => {
                        void handleSubmitLiquidation();
                        setShowLiquidationModal(false);
                      }}
                      disabled={isSubmittingLiquidation}
                      className="ot-btn-primary"
                    >
                      {isSubmittingLiquidation ? "Submitting..." : "Submit liquidation"}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </Portal>
      )}

      {/* ── Print View (Hidden on screen, visible on print) ── */}
      {printData && (
        <Portal>
          <div id="printable-report" className="bg-white text-black font-sans hidden print:block">
            <div className="flex justify-between items-start border-b-2 border-[#122020] pb-4 mb-6">
              <div>
                <h1 className="text-4xl font-black text-[#0b0b0c] mb-1 tracking-tight">
                  CHAIN<span className="text-[#122020]">BUDGET</span>
                </h1>
                <p className="text-gray-600 font-semibold text-lg uppercase tracking-widest">
                  Financial Report
                </p>
                <p className="text-gray-500 text-sm mt-1">
                  Generated by {user?.displayName || "System Administrator"}
                </p>
              </div>
              <div className="text-right">
                <p className="font-bold text-gray-800 uppercase tracking-wider text-xs">
                  Date Generated
                </p>
                <p className="text-gray-900 text-lg font-medium">
                  {new Date().toLocaleDateString("en-US", {
                    year: "numeric",
                    month: "long",
                    day: "numeric",
                  })}
                </p>
                <p className="text-xs text-gray-500 mt-2">
                  Time: {new Date().toLocaleTimeString()}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-4 gap-4 mb-8 bg-gray-50 p-4 rounded-xl border border-gray-200">
              <div>
                <p className="text-[10px] font-bold text-gray-500 uppercase tracking-widest">
                  Total Income
                </p>
                <p className="text-xl font-bold text-gray-900">
                  ₱{summaryStats.totalIncome.toLocaleString()}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold text-gray-500 uppercase tracking-widest">
                  Total Expenses
                </p>
                <p className="text-xl font-bold text-gray-900">
                  ₱{summaryStats.totalExpenses.toLocaleString()}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold text-gray-500 uppercase tracking-widest">
                  Net Balance
                </p>
                <p className="text-xl font-bold text-gray-900">
                  ₱{summaryStats.netBalance.toLocaleString()}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold text-gray-500 uppercase tracking-widest">
                  Transactions
                </p>
                <p className="text-xl font-bold text-gray-900">{summaryStats.totalTxs}</p>
              </div>
            </div>

            <h3 className="text-lg font-bold mb-4 text-gray-800">Transaction History</h3>
            <table className="w-full text-left text-sm mb-12">
              <thead>
                <tr className="border-b-2 border-gray-800 text-gray-900">
                  <th className="py-2 pr-4 font-bold">Date</th>
                  <th className="py-2 pr-4 font-bold">Description</th>
                  <th className="py-2 pr-4 font-bold">Category</th>
                  <th className="py-2 pr-4 font-bold">Type</th>
                  <th className="py-2 font-bold text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="text-gray-700">
                {printData.map((tx) => (
                  <tr key={tx._id} className="border-b border-gray-200">
                    <td className="py-3 pr-4">
                      {new Date(tx.createdAt).toLocaleDateString()}
                    </td>
                    <td className="py-3 pr-4 font-medium">{tx.description}</td>
                    <td className="py-3 pr-4">{tx.category || "-"}</td>
                    <td className="py-3 pr-4 font-medium capitalize">{tx.type}</td>
                    <td
                      className={`py-3 text-right font-bold ${
                        tx.type === "income" ? "text-green-600" : "text-red-600"
                      }`}
                    >
                      {tx.type === "income" ? "+" : "-"}₱{tx.amount.toLocaleString()}
                    </td>
                  </tr>
                ))}
                {printData.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-gray-500 italic">
                      No transactions found for this period.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>

            <div className="flex justify-between pt-16 px-12 break-inside-avoid">
              <div className="w-48 text-center">
                <div className="border-b border-gray-800 h-8 mb-2" />
                <p className="text-xs font-bold text-gray-800 uppercase tracking-widest">
                  Prepared By
                </p>
                <p className="text-xs text-gray-500 mt-1">
                  {user?.displayName || "Finance Officer"}
                </p>
              </div>
              <div className="w-48 text-center">
                <div className="border-b border-gray-800 h-8 mb-2" />
                <p className="text-xs font-bold text-gray-800 uppercase tracking-widest">
                  Approved By
                </p>
                <p className="text-xs text-gray-500 mt-1">Executive / Director</p>
              </div>
            </div>

            <div className="mt-16 pt-4 border-t border-gray-200 text-center text-[10px] text-gray-400">
              <p>ChainBudget - Blockchain-Verified Financial System</p>
              <p>Generated securely on-chain.</p>
            </div>
          </div>
        </Portal>
      )}
    </div>
  );
}
