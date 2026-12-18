"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { useTheme } from "@/context/ThemeContext";
import {
  ArrowUpRight,
  ArrowDownRight,
  ShieldCheck,
  FileText,
  BarChart3,
  AlertTriangle,
  ChevronRight,
  Plus,
  Layers,
  Vote,
} from "lucide-react";
import {
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  AreaChart,
  Area,
  PieChart,
  Pie,
  Cell,
} from "recharts";
import Link from "next/link";
import api from "@/lib/api";
import { readScopedCache, writeScopedCache } from "@/lib/cache";
import DashboardSkeleton from "@/components/DashboardSkeleton";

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

interface Transaction {
  _id: string;
  description: string;
  amount: number;
  type: "income" | "expense";
  createdAt: string;
  status: "approved" | "pending_approval" | "rejected";
  isRecordedOnChain: boolean;
  blockchainTxHash?: string;
}

interface TransactionsResponse {
  transactions?: Transaction[];
  total?: number;
}

interface CashFlowData {
  month: string;
  income: number;
  expense: number;
}

interface DashboardStats {
  totalBalance: number;
  totalIncome: number;
  totalExpenses: number;
  pendingCount: number;
}

interface TransparencyScore {
  approved: number;
  onChain: number;
  percentage: number;
}

interface BudgetItem {
  _id: string;
  name: string;
  allocated: number;
  spent: number;
}

interface BudgetAlert {
  name: string;
  allocated: number;
  spent: number;
  percentage: number;
}

interface ReportsSummaryResponse {
  totalIncome?: number;
  totalExpenses?: number;
  pendingApprovals?: number;
  approvedTransactions?: number;
  onChainTransactions?: number;
  cashFlow?: CashFlowData[];
}

function getOrgId(org?: string | UserOrgRef): string | undefined {
  if (!org) return undefined;
  return typeof org === "string" ? org : org._id;
}

export default function DashboardPage() {
  const { user, activeOrgId } = useAuth();
  const { isDark } = useTheme();
  const userId = user?.id;

  const [cashFlow, setCashFlow] = useState<CashFlowData[]>([]);
  const [recentTxs, setRecentTxs] = useState<Transaction[]>([]);
  const [stats, setStats] = useState<DashboardStats>({
    totalBalance: 0,
    totalIncome: 0,
    totalExpenses: 0,
    pendingCount: 0,
  });
  const [transparencyScore, setTransparencyScore] = useState<TransparencyScore>({
    approved: 0,
    onChain: 0,
    percentage: 0,
  });

  const [budgetAlerts, setBudgetAlerts] = useState<BudgetAlert[]>([]);
  const [budgets, setBudgets] = useState<BudgetItem[]>([]);
  const [loading, setLoading] = useState(true);

  const memberships = (user?.memberships || []) as UserMembership[];
  const userMembership = memberships.find((m) => getOrgId(m.organization) === activeOrgId);
  const roleLevel = user?.isSuperAdmin ? 1 : userMembership?.roleLevel || 4;

  useEffect(() => {
    if (!activeOrgId) return;

    let isCancelled = false;
    const orgId = activeOrgId;

    const fetchData = async () => {
      await Promise.resolve();
      if (isCancelled) return;

      // M-29: Hydrate from user+org scoped caches so switching accounts/orgs never leaks state
      const cachedCashFlow = readScopedCache<CashFlowData[]>(
        "session",
        "dash_cashflow",
        userId,
        orgId
      );
      const cachedTxs = readScopedCache<Transaction[]>("session", "dash_txs", userId, orgId);
      const cachedStats = readScopedCache<DashboardStats>("session", "dash_stats", userId, orgId);
      const cachedScore = readScopedCache<TransparencyScore>(
        "session",
        "dash_score",
        userId,
        orgId
      );

      setCashFlow(cachedCashFlow ?? []);
      setRecentTxs(cachedTxs ?? []);
      setStats(
        cachedStats ?? {
          totalBalance: 0,
          totalIncome: 0,
          totalExpenses: 0,
          pendingCount: 0,
        }
      );
      setTransparencyScore(cachedScore ?? { approved: 0, onChain: 0, percentage: 0 });
      setLoading(!cachedStats);

      // Fire all three independent requests concurrently instead of a serial waterfall.
      // Each promise gets a noop catch so an early rejection never raises an unhandled-rejection
      // warning while an earlier request is still being awaited.
      const txPromise = api.get<TransactionsResponse>("/transactions", {
        params: { orgId, limit: 5 },
      });
      const repPromise = api.get<ReportsSummaryResponse>("/reports/summary", {
        params: { orgId },
      });
      const budgetPromise = api.get<BudgetItem[]>("/budget", { params: { orgId } });
      txPromise.catch(() => undefined);
      repPromise.catch(() => undefined);
      budgetPromise.catch(() => undefined);

      try {
        try {
          const txRes = await txPromise;
          const txs = txRes.data.transactions || [];
          if (!isCancelled) {
            setRecentTxs(txs);
            writeScopedCache("session", "dash_txs", userId, orgId, txs);
          }
        } catch {
          if (!isCancelled) setRecentTxs([]);
        }

        try {
          const repRes = await repPromise;
          const data = repRes.data;

          const inc = data?.totalIncome ?? 0;
          const exp = data?.totalExpenses ?? 0;
          const pend = data?.pendingApprovals ?? 0;
          const bal = inc - exp;

          const newStats: DashboardStats = {
            totalBalance: bal,
            totalIncome: inc,
            totalExpenses: exp,
            pendingCount: pend,
          };

          if (!isCancelled) {
            setStats(newStats);
            writeScopedCache("session", "dash_stats", userId, orgId, newStats);
          }

          const approved = data?.approvedTransactions ?? 0;
          const onChain = data?.onChainTransactions ?? 0;
          const pct = approved > 0 ? Math.min(100, Math.round((onChain / approved) * 100)) : 100;

          if (!isCancelled) {
            setTransparencyScore({ approved, onChain, percentage: pct });
            writeScopedCache("session", "dash_score", userId, orgId, {
              approved,
              onChain,
              percentage: pct,
            });
          }

          if (Array.isArray(data?.cashFlow) && data.cashFlow.length > 0) {
            if (!isCancelled) {
              setCashFlow(data.cashFlow);
              writeScopedCache("session", "dash_cashflow", userId, orgId, data.cashFlow);
            }
          } else {
            if (!isCancelled) setCashFlow([]);
          }
        } catch {
          if (!isCancelled) setCashFlow([]);
        }

        // Core stats + transactions are ready: reveal the dashboard now. Budget alerts are
        // optional and stream in without keeping the skeleton on screen.
        if (!isCancelled) setLoading(false);

        try {
          const budgetRes = await budgetPromise;
          const budgetList = budgetRes.data || [];
          if (!isCancelled) {
            setBudgets(budgetList);
            const alerts: BudgetAlert[] = budgetList
              .map((b) => ({
                name: b.name,
                allocated: b.allocated,
                spent: b.spent,
                percentage: b.allocated > 0 ? Math.round((b.spent / b.allocated) * 100) : 0,
              }))
              .filter((b) => b.percentage >= 80)
              .sort((a, b) => b.percentage - a.percentage);
            setBudgetAlerts(alerts);
          }
        } catch {
          // budget is optional
        }
      } catch (err: unknown) {
        console.error("Dashboard fetch error:", err);
      } finally {
        if (!isCancelled) setLoading(false);
      }
    };

    void fetchData();

    return () => {
      isCancelled = true;
    };
  }, [activeOrgId, userId]);

  if (loading) {
    return <DashboardSkeleton />;
  }

  const netSavingsRate =
    stats.totalIncome > 0
      ? Math.round(((stats.totalIncome - stats.totalExpenses) / stats.totalIncome) * 100)
      : 0;

  const allocationData =
    budgets.length > 0
      ? budgets.slice(0, 4).map((b) => ({
          name: b.name,
          value: b.allocated || 0,
        }))
      : [
          { name: "Treasury Safe", value: Math.max(0, stats.totalBalance || 0) },
          { name: "Disbursed", value: stats.totalExpenses || 0 },
        ];

  const totalAllocationSum = allocationData.reduce((acc, curr) => acc + curr.value, 0);
  const DONUT_COLORS = isDark
    ? ["#9efc65", "#fde589", "#ffbcfc", "#ffffff"]
    : ["#122020", "#9efc65", "#fde589", "#ffbcfc"];

  const gridStroke = isDark ? "rgba(255,255,255,0.08)" : "rgba(11,11,12,0.08)";
  const axisColor = isDark ? "#8b8f8f" : "#6a6e6e";
  const incomeStroke = isDark ? "#9efc65" : "#122020";
  const expenseStroke = isDark ? "#ffbcfc" : "#c94fc4";

  return (
    <div className="space-y-5 pb-12 animate-fade-in font-sans">
      {/* ── Page Header / Top Action Bar ── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-[-0.03em] text-[var(--color-text)]">
            {roleLevel === 4 ? "Public transparency ledger" : "Finance overview"}
          </h1>
          <p className="text-xs sm:text-sm text-[var(--color-text-muted)] mt-1">
            Real-time institutional liquidity, multi-sig consensus status, and on-chain ledger records.
          </p>
        </div>

        {roleLevel <= 3 && (
          <div className="flex items-center gap-2">
            <Link href="/dashboard/reports" className="ot-btn-secondary">
              <FileText className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Export</span>
            </Link>

            <Link href="/dashboard/transactions" className="ot-btn-primary">
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Record expense</span>
            </Link>
          </div>
        )}
      </div>

      {/* ── 4 Overtake Bento KPI Cards ── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Card 1: Net Worth (Dark Forest Anchor with Electric Lime KPI) */}
        <div className="ot-anchor-dark ot-dot-matrix p-5 flex flex-col justify-between min-h-[148px]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-white/75">Net worth</span>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold font-mono bg-[#9efc65] text-[#0b0b0c]">
              {netSavingsRate >= 0 ? "+" : ""}
              {netSavingsRate}%
            </span>
          </div>
          <div className="my-2">
            <h2 className="font-display text-2xl sm:text-3xl font-semibold tracking-[-0.03em] text-[#9efc65] tabular-nums">
              ₱{Math.round(stats.totalBalance).toLocaleString()}
            </h2>
          </div>
          <p className="text-[11px] text-white/60 font-mono">
            {(() => {
              if (cashFlow.length >= 2) {
                const curr = cashFlow[cashFlow.length - 1];
                const prev = cashFlow[cashFlow.length - 2];
                const currNet = (curr?.income || 0) - (curr?.expense || 0);
                const prevNet = (prev?.income || 0) - (prev?.expense || 0);
                const delta = currNet - prevNet;
                const sign = delta >= 0 ? "+" : "-";
                return `${sign}₱${Math.round(Math.abs(delta)).toLocaleString()} vs ${prev?.month || "last month"}`;
              }
              return `${transparencyScore.approved} verified ledger entries`;
            })()}
          </p>
        </div>

        {/* Card 2: Available Cash / Inflow */}
        <div className="ot-card p-5 flex flex-col justify-between min-h-[148px]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[var(--color-text-muted)]">
              Total inflows
            </span>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold font-mono bg-[#9efc65]/35 text-[#15803d] dark:bg-[#9efc65]/20 dark:text-[#9efc65]">
              Inflow
            </span>
          </div>
          <div className="my-2">
            <h2 className="font-display text-2xl sm:text-3xl font-semibold tracking-[-0.03em] text-[var(--color-text)] tabular-nums">
              ₱{Math.round(stats.totalIncome).toLocaleString()}
            </h2>
          </div>
          <p className="text-[11px] text-[var(--color-text-muted)] font-mono">
            ₱{Math.round(stats.totalIncome / 30).toLocaleString()} daily average
          </p>
        </div>

        {/* Card 3: Monthly Spend / Outflow */}
        <div className="ot-card p-5 flex flex-col justify-between min-h-[148px]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[var(--color-text-muted)]">
              Total disbursements
            </span>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold font-mono bg-[#ffbcfc] text-[#0b0b0c]">
              Outflow
            </span>
          </div>
          <div className="my-2">
            <h2 className="font-display text-2xl sm:text-3xl font-semibold tracking-[-0.03em] text-[var(--color-text)] tabular-nums">
              ₱{Math.round(stats.totalExpenses).toLocaleString()}
            </h2>
          </div>
          <p className="text-[11px] text-[var(--color-text-muted)]">
            {recentTxs.length} recent ledger line items
          </p>
        </div>

        {/* Card 4: Multi-Sig Queue / Savings Rate (Warm Butter-Yellow Overtake Bento) */}
        <div className="rounded-[22px] bg-[#fde589] text-[#0b0b0c] border border-[#0b0b0c]/10 p-5 flex flex-col justify-between min-h-[148px]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#0b0b0c]/80">
              {roleLevel <= 2 ? "Multi-sig queue" : "Savings rate"}
            </span>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold font-mono bg-[#0b0b0c] text-[#fde589]">
              {roleLevel <= 2 ? `${stats.pendingCount} pending` : "Retained"}
            </span>
          </div>
          <div className="my-2">
            <h2 className="font-display text-2xl sm:text-3xl font-semibold tracking-[-0.03em] text-[#0b0b0c] tabular-nums">
              {roleLevel <= 2 ? `${stats.pendingCount} approvals` : `${netSavingsRate}%`}
            </h2>
          </div>
          <p className="text-[11px] text-[#0b0b0c]/75 font-medium">
            {roleLevel <= 2 ? "Requires EIP-712 quorum vote" : "Retained in treasury safe"}
          </p>
        </div>
      </div>

      {/* ── Budget Alert Banner ── */}
      {budgetAlerts.length > 0 && (
        <div className="p-4 rounded-[20px] bg-[#fde589] text-[#0b0b0c] border border-[#0b0b0c]/12 flex items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-xl bg-[#0b0b0c] text-[#fde589] inline-flex items-center justify-center shrink-0">
              <AlertTriangle className="w-4 h-4" aria-hidden="true" />
            </span>
            <span>
              <strong>Budget warning:</strong> &quot;{budgetAlerts[0].name}&quot; has utilized{" "}
              <strong>{budgetAlerts[0].percentage}%</strong> of its assigned cap.
            </span>
          </div>
          <Link
            href="/dashboard/budget"
            className="px-3.5 py-1.5 rounded-full bg-[#0b0b0c] text-white font-display font-semibold shrink-0 hover:opacity-90 transition-opacity"
          >
            Manage
          </Link>
        </div>
      )}

      {/* ── Charts Row: Spending Overview + Account Allocation Donut ── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Spending Overview Area Chart */}
        <div className="lg:col-span-2 ot-card p-5 sm:p-6 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-3 mb-5">
            <div>
              <h3 className="font-display text-base font-semibold tracking-[-0.02em] text-[var(--color-text)]">
                Spending overview
              </h3>
              <p className="text-xs text-[var(--color-text-muted)] mt-0.5">
                Monthly trajectory of inflows versus authorized disbursements
              </p>
            </div>

            <div className="flex items-center gap-3 text-[11px] font-medium">
              <span className="inline-flex items-center gap-1.5 text-[var(--color-text)]">
                <span
                  className="w-2.5 h-2.5 rounded-full"
                  style={{ backgroundColor: incomeStroke }}
                  aria-hidden="true"
                />
                Inflow
              </span>
              <span className="inline-flex items-center gap-1.5 text-[var(--color-text-muted)]">
                <span
                  className="w-2.5 h-2.5 rounded-full"
                  style={{ backgroundColor: expenseStroke }}
                  aria-hidden="true"
                />
                Outflow
              </span>
            </div>
          </div>

          <div className="h-64 w-full flex items-center justify-center">
            {cashFlow.length === 0 ? (
              <div className="text-center text-[var(--color-text-muted)] py-10">
                <BarChart3 className="w-8 h-8 mx-auto mb-2 opacity-35" aria-hidden="true" />
                <p className="text-xs">No cash velocity data recorded for this period.</p>
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={cashFlow} margin={{ top: 8, right: 10, left: -10, bottom: 0 }}>
                  <defs>
                    <linearGradient id="otIncomeGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#9efc65" stopOpacity={isDark ? 0.35 : 0.45} />
                      <stop offset="95%" stopColor="#9efc65" stopOpacity={0.0} />
                    </linearGradient>
                    <linearGradient id="otExpenseGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#ffbcfc" stopOpacity={isDark ? 0.25 : 0.35} />
                      <stop offset="95%" stopColor="#ffbcfc" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                  <XAxis
                    dataKey="month"
                    stroke={axisColor}
                    fontSize={11}
                    tickLine={false}
                    axisLine={false}
                    dy={6}
                  />
                  <YAxis
                    stroke={axisColor}
                    fontSize={11}
                    tickLine={false}
                    axisLine={false}
                    width={48}
                    tickFormatter={(val) =>
                      `₱${val >= 1000 ? `${(val / 1000).toFixed(0)}k` : val}`
                    }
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
                    formatter={(value: unknown) => `₱${Number(value || 0).toLocaleString()}`}
                  />
                  <Area
                    type="monotone"
                    dataKey="income"
                    stroke={incomeStroke}
                    strokeWidth={2}
                    fill="url(#otIncomeGrad)"
                    name="Inflow (₱)"
                  />
                  <Area
                    type="monotone"
                    dataKey="expense"
                    stroke={expenseStroke}
                    strokeWidth={2}
                    strokeDasharray="4 4"
                    fill="url(#otExpenseGrad)"
                    name="Outflow (₱)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* Account Allocation Donut Chart */}
        <div className="ot-card p-5 sm:p-6 flex flex-col justify-between">
          <div className="flex items-center justify-between mb-2">
            <h3 className="font-display text-base font-semibold tracking-[-0.02em] text-[var(--color-text)]">
              Budget allocation
            </h3>
            <span className="text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-[var(--color-surface)] text-[var(--color-text-muted)]">
              PHP
            </span>
          </div>

          <div className="flex items-center justify-between gap-4 my-auto py-3">
            <div className="relative w-36 h-36 shrink-0">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={allocationData}
                    cx="50%"
                    cy="50%"
                    innerRadius={44}
                    outerRadius={64}
                    paddingAngle={3}
                    dataKey="value"
                    stroke={isDark ? "#171718" : "#ffffff"}
                    strokeWidth={2}
                  >
                    {allocationData.map((_, index) => (
                      <Cell
                        key={`cell-${index}`}
                        fill={DONUT_COLORS[index % DONUT_COLORS.length]}
                      />
                    ))}
                  </Pie>
                </PieChart>
              </ResponsiveContainer>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
                <span className="text-[10px] text-[var(--color-text-muted)]">Total</span>
                <span className="font-display text-xs font-bold text-[var(--color-text)] font-mono">
                  ₱
                  {totalAllocationSum >= 1000
                    ? `${(totalAllocationSum / 1000).toFixed(0)}k`
                    : totalAllocationSum}
                </span>
              </div>
            </div>

            <div className="flex-1 space-y-2.5 text-xs">
              {allocationData.map((item, idx) => {
                const pct =
                  totalAllocationSum > 0
                    ? Math.round((item.value / totalAllocationSum) * 100)
                    : 0;
                return (
                  <div key={item.name} className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/10"
                        style={{ backgroundColor: DONUT_COLORS[idx % DONUT_COLORS.length] }}
                        aria-hidden="true"
                      />
                      <span className="text-[var(--color-text-muted)] truncate max-w-24 text-xs">
                        {item.name}
                      </span>
                    </div>
                    <span className="font-mono text-[var(--color-text)] text-xs font-semibold">
                      {pct}%
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="pt-3.5 border-t border-[var(--color-border)] flex items-center justify-between text-xs text-[var(--color-text-muted)]">
            <span>Verified on Polygon Amoy</span>
            <Link
              href="/dashboard/budget"
              className="font-display font-semibold text-[var(--color-text)] hover:underline"
            >
              View breakdown
            </Link>
          </div>
        </div>
      </div>

      {/* ── Bottom Row: Recent Ledger Activity + Quick Operations ── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Recent Ledger Transactions */}
        <div className="lg:col-span-2 ot-card p-5 sm:p-6">
          <div className="flex items-center justify-between pb-3.5 mb-3.5 border-b border-[var(--color-border)]">
            <div>
              <h3 className="font-display text-base font-semibold tracking-[-0.02em] text-[var(--color-text)]">
                Recent ledger transactions
              </h3>
              <p className="text-xs text-[var(--color-text-muted)]">
                Cryptographically committed disbursements and inflows
              </p>
            </div>
            <Link
              href="/dashboard/transactions"
              className="text-xs font-display font-semibold text-[var(--color-text)] hover:opacity-75 inline-flex items-center gap-0.5"
            >
              <span>View all</span>
              <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          </div>

          <div className="space-y-2">
            {recentTxs.length > 0 ? (
              recentTxs.map((tx) => (
                <div
                  key={tx._id}
                  className="flex items-center justify-between p-3 rounded-2xl bg-[var(--color-surface)]/75 hover:bg-[var(--color-surface)] border border-[var(--color-border)] transition-colors text-xs"
                >
                  <div className="flex items-center gap-3 min-w-0">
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
                    <div className="min-w-0">
                      <p className="font-display font-semibold text-sm text-[var(--color-text)] truncate max-w-44 sm:max-w-72">
                        {tx.description}
                      </p>
                      <div className="flex items-center gap-1.5 text-[11px] text-[var(--color-text-muted)]">
                        <span>
                          {new Date(tx.createdAt).toLocaleDateString(undefined, {
                            month: "short",
                            day: "numeric",
                          })}
                        </span>
                        {tx.isRecordedOnChain && (
                          <>
                            <span>·</span>
                            <span className="font-mono text-[#15803d] dark:text-[#9efc65] font-semibold">
                              On-chain
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="text-right shrink-0 ml-3">
                    <span
                      className={`font-mono text-sm font-bold block tabular-nums ${
                        tx.type === "income"
                          ? "text-[#15803d] dark:text-[#9efc65]"
                          : "text-[var(--color-text)]"
                      }`}
                    >
                      {tx.type === "income" ? "+" : "-"}₱{Math.round(tx.amount).toLocaleString()}
                    </span>
                    <span className="text-[10px] font-medium text-[var(--color-text-muted)] capitalize">
                      {tx.status.replace("_", " ")}
                    </span>
                  </div>
                </div>
              ))
            ) : (
              <div className="py-10 text-center text-[var(--color-text-muted)] text-xs">
                No transactions recorded yet in this workspace.
              </div>
            )}
          </div>
        </div>

        {/* Shortcuts & Transparency Score */}
        <div className="ot-card p-5 sm:p-6 flex flex-col justify-between">
          <div>
            <h3 className="font-display text-base font-semibold tracking-[-0.02em] text-[var(--color-text)] mb-4">
              Quick operations
            </h3>

            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <Link
                href="/dashboard/transactions"
                className="p-4 rounded-2xl bg-[var(--color-surface)] hover:bg-[var(--color-surface-hover)] border border-[var(--color-border)] text-center transition-colors flex flex-col items-center justify-center gap-2"
              >
                <span className="w-9 h-9 rounded-xl bg-[#9efc65] text-[#0b0b0c] inline-flex items-center justify-center">
                  <Plus className="w-4 h-4" aria-hidden="true" />
                </span>
                <span className="font-display font-semibold text-[var(--color-text)]">
                  Record expense
                </span>
              </Link>

              {roleLevel <= 2 ? (
                <Link
                  href="/dashboard/approvals"
                  className="p-4 rounded-2xl bg-[var(--color-surface)] hover:bg-[var(--color-surface-hover)] border border-[var(--color-border)] text-center transition-colors flex flex-col items-center justify-center gap-2"
                >
                  <span className="w-9 h-9 rounded-xl bg-[#fde589] text-[#0b0b0c] inline-flex items-center justify-center">
                    <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                  </span>
                  <span className="font-display font-semibold text-[var(--color-text)]">
                    Multi-sig queue
                  </span>
                </Link>
              ) : (
                <Link
                  href="/dashboard/dao"
                  className="p-4 rounded-2xl bg-[var(--color-surface)] hover:bg-[var(--color-surface-hover)] border border-[var(--color-border)] text-center transition-colors flex flex-col items-center justify-center gap-2"
                >
                  <span className="w-9 h-9 rounded-xl bg-[#fde589] text-[#0b0b0c] inline-flex items-center justify-center">
                    <Vote className="w-4 h-4" aria-hidden="true" />
                  </span>
                  <span className="font-display font-semibold text-[var(--color-text)]">
                    DAO proposals
                  </span>
                </Link>
              )}

              <Link
                href="/dashboard/budget"
                className="p-4 rounded-2xl bg-[var(--color-surface)] hover:bg-[var(--color-surface-hover)] border border-[var(--color-border)] text-center transition-colors flex flex-col items-center justify-center gap-2"
              >
                <span className="w-9 h-9 rounded-xl bg-[#ffbcfc] text-[#0b0b0c] inline-flex items-center justify-center">
                  <Layers className="w-4 h-4" aria-hidden="true" />
                </span>
                <span className="font-display font-semibold text-[var(--color-text)]">
                  Budgets
                </span>
              </Link>

              <Link
                href="/dashboard/reports"
                className="p-4 rounded-2xl bg-[var(--color-surface)] hover:bg-[var(--color-surface-hover)] border border-[var(--color-border)] text-center transition-colors flex flex-col items-center justify-center gap-2"
              >
                <span className="w-9 h-9 rounded-xl bg-[#122020] text-[#9efc65] inline-flex items-center justify-center">
                  <FileText className="w-4 h-4" aria-hidden="true" />
                </span>
                <span className="font-display font-semibold text-[var(--color-text)]">
                  Audit reports
                </span>
              </Link>
            </div>
          </div>

          <div className="mt-4 p-3.5 rounded-2xl bg-[#122020] text-white flex items-center justify-between gap-2">
            <div>
              <p className="text-[11px] text-white/65">On-chain transparency</p>
              <p className="font-display text-sm font-semibold text-white">Polygon Amoy</p>
            </div>
            <span className="font-display text-2xl font-bold text-[#9efc65] tabular-nums">
              {transparencyScore.percentage}%
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
