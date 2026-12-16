"use client";

import { useState, useEffect } from "react";
import { useAuth } from "@/context/AuthContext";
import { useTheme } from "@/context/ThemeContext";
import {
  PiggyBank,
  Plus,
  X,
  Edit2,
  Trash2,
  PieChart as PieChartIcon,
  AlertTriangle,
  Layers,
  CheckCircle2,
} from "lucide-react";
import { PieChart, Pie, Cell, Tooltip, Legend, ResponsiveContainer } from "recharts";
import api from "@/lib/api";
import { readScopedCache, writeScopedCache } from "@/lib/cache";
import DashboardSkeleton from "@/components/DashboardSkeleton";
import Portal from "@/components/Portal";
import ConfirmModal from "@/components/ConfirmModal";
import axios from "axios";
import toast from "react-hot-toast";

interface BudgetCategory {
  _id: string;
  name: string;
  allocated: number;
  spent: number;
  color: string;
  organization?: string;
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

interface AddCategoryFormData {
  name: string;
  allocated: string;
  color: string;
}

const DISTINCT_CATEGORY_COLORS = [
  "#122020",
  "#9efc65",
  "#fde589",
  "#ffbcfc",
  "#3B82F6",
  "#10B981",
  "#F59E0B",
  "#EC4899",
  "#06B6D4",
  "#F97316",
];

export default function BudgetPage() {
  const { user, activeOrgId } = useAuth();
  const { isDark } = useTheme();
  const userId = user?.id;

  const [budgetCategories, setBudgetCategories] = useState<BudgetCategory[]>([]);
  const [loading, setLoading] = useState(true);

  const [error, setError] = useState<string | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [formData, setFormData] = useState<AddCategoryFormData>({
    name: "",
    allocated: "",
    color: "#9efc65",
  });

  const [editingCategory, setEditingCategory] = useState<BudgetCategory | null>(null);
  const [editFormData, setEditFormData] = useState<AddCategoryFormData>({
    name: "",
    allocated: "",
    color: "#9efc65",
  });
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [categoryToDelete, setCategoryToDelete] = useState<{ id: string; name: string } | null>(
    null
  );

  useEffect(() => {
    if (!activeOrgId) return;

    let isCancelled = false;

    const loadBudgets = async () => {
      await Promise.resolve();
      if (isCancelled) return;

      const cached = readScopedCache<BudgetCategory[]>("session", "budgets", userId, activeOrgId);
      if (cached) {
        setBudgetCategories(cached);
        setLoading(false);
      } else {
        setBudgetCategories([]);
        setLoading(true);
      }

      try {
        const res = await api.get<BudgetCategory[]>("/budget", {
          params: { orgId: activeOrgId },
        });
        const data = res.data || [];
        if (!isCancelled) {
          setBudgetCategories(data);
          writeScopedCache("session", "budgets", userId, activeOrgId, data);
        }
      } catch (err: unknown) {
        console.error("Failed to fetch budgets:", err);
        if (!isCancelled) {
          let msg = "Failed to load budgets";
          if (axios.isAxiosError(err)) {
            msg = err.response?.data?.error || err.message || msg;
          } else if (err instanceof Error) {
            msg = err.message;
          }
          setError(msg);
        }
      } finally {
        if (!isCancelled) {
          setLoading(false);
        }
      }
    };

    void loadBudgets();

    return () => {
      isCancelled = true;
    };
  }, [activeOrgId, userId]);

  const handleAddCategory = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!activeOrgId) return;

    if (!formData.name.trim() || !formData.allocated || isNaN(Number(formData.allocated))) {
      setError("Please fill out all required fields correctly.");
      return;
    }

    setIsSubmitting(true);
    setError(null);
    try {
      const res = await api.post<BudgetCategory>("/budget", {
        organizationId: activeOrgId,
        name: formData.name.trim(),
        allocated: Number(formData.allocated),
        color: formData.color,
      });
      setBudgetCategories((prev) => [...prev, res.data]);
      setShowAddModal(false);
      setFormData({ name: "", allocated: "", color: "#9efc65" });
      toast.success("Budget category created successfully!");
    } catch (err: unknown) {
      let msg = "Failed to create budget category.";
      if (axios.isAxiosError(err)) {
        msg = err.response?.data?.error || err.message || msg;
      }
      setError(msg);
      toast.error(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOpenEdit = (cat: BudgetCategory) => {
    setEditingCategory(cat);
    setEditFormData({
      name: cat.name,
      allocated: cat.allocated.toString(),
      color: cat.color || "#9efc65",
    });
    setError(null);
  };

  const handleUpdateCategory = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!editingCategory) return;
    if (
      !editFormData.name.trim() ||
      !editFormData.allocated ||
      isNaN(Number(editFormData.allocated))
    ) {
      setError("Please fill out all required fields correctly.");
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      const res = await api.put<BudgetCategory>(`/budget/${editingCategory._id}`, {
        name: editFormData.name.trim(),
        allocated: Number(editFormData.allocated),
        color: editFormData.color,
      });
      setBudgetCategories((prev) =>
        prev.map((c) => (c._id === editingCategory._id ? { ...c, ...res.data, spent: c.spent } : c))
      );
      setEditingCategory(null);
      toast.success("Budget category updated!");
    } catch (err: unknown) {
      let msg = "Failed to update category.";
      if (axios.isAxiosError(err)) {
        msg = err.response?.data?.error || err.message || msg;
      }
      setError(msg);
      toast.error(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteCategory = (id: string, name: string) => {
    setCategoryToDelete({ id, name });
  };

  const confirmDeleteCategory = async () => {
    if (!categoryToDelete) return;
    const { id } = categoryToDelete;
    setDeletingId(id);
    try {
      await api.delete(`/budget/${id}`);
      setBudgetCategories((prev) => prev.filter((c) => c._id !== id));
      toast.success("Budget category deleted!");
      setCategoryToDelete(null);
    } catch (err: unknown) {
      let msg = "Failed to delete category.";
      if (axios.isAxiosError(err)) {
        msg = err.response?.data?.error || err.message || msg;
      }
      toast.error(msg);
    } finally {
      setDeletingId(null);
    }
  };

  const totalAllocated = budgetCategories.reduce((s, c) => s + c.allocated, 0);
  const totalSpent = budgetCategories.reduce((s, c) => s + c.spent, 0);
  const totalRemaining = Math.max(0, totalAllocated - totalSpent);
  const overallUtilization =
    totalAllocated > 0 ? Math.round((totalSpent / totalAllocated) * 100) : 0;

  const memberships = (user?.memberships || []) as UserMembership[];
  const userRoleInOrg =
    memberships.find((m) => {
      const orgId = typeof m.organization === "string" ? m.organization : m.organization?._id;
      return orgId === activeOrgId;
    })?.roleLevel || 4;
  const canManageBudget = user?.isSuperAdmin || userRoleInOrg <= 2;

  if (loading) {
    return <DashboardSkeleton />;
  }

  return (
    <div className="space-y-6 pb-16 animate-fade-in">
      {/* ── Page Header ── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-[-0.03em] text-[var(--color-text)]">
              Budget planning &amp; limits
            </h1>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-mono font-semibold bg-[#ffbcfc] text-[#0b0b0c]">
              Fiscal control
            </span>
          </div>
          <p className="text-xs sm:text-sm text-[var(--color-text-muted)] mt-1">
            Establish organizational department caps and enforce automated spending thresholds.
          </p>
        </div>

        {canManageBudget && (
          <button
            type="button"
            onClick={() => {
              setShowAddModal(true);
              setError(null);
            }}
            className="ot-btn-primary self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Add category</span>
          </button>
        )}
      </div>

      {error && (
        <div className="p-4 rounded-2xl bg-rose-500/12 border border-rose-500/25 text-rose-700 dark:text-rose-300 text-xs">
          {error}
        </div>
      )}

      {/* ── 3 Overtake Summary Bento Cards ── */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {/* Total Allocated (Dark Forest Anchor) */}
        <div className="ot-anchor-dark ot-dot-matrix p-5 flex flex-col justify-between min-h-[140px]">
          <div className="flex items-center justify-between text-xs text-white/70">
            <span className="font-medium">Total allocation</span>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-mono font-semibold bg-white/10 text-[#9efc65]">
              {budgetCategories.length} envelopes
            </span>
          </div>
          <h2 className="font-display text-3xl font-semibold tracking-[-0.03em] text-[#9efc65] font-mono tabular-nums my-2">
            ₱{totalAllocated.toLocaleString()}
          </h2>
          <p className="text-[11px] text-white/60">Approved fiscal allocation</p>
        </div>

        {/* Total Spent */}
        <div className="ot-card p-5 flex flex-col justify-between min-h-[140px]">
          <div className="flex items-center justify-between text-xs text-[var(--color-text-muted)]">
            <span className="font-medium">Disbursed funds</span>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold bg-[#ffbcfc] text-[#0b0b0c]">
              {overallUtilization}%
            </span>
          </div>
          <h2 className="font-display text-3xl font-semibold tracking-[-0.03em] text-[var(--color-text)] font-mono tabular-nums my-2">
            ₱{totalSpent.toLocaleString()}
          </h2>
          <p className="text-[11px] text-[var(--color-text-muted)]">Overall consumption</p>
        </div>

        {/* Total Remaining (Butter Yellow Accent) */}
        <div className="rounded-[22px] bg-[#fde589] text-[#0b0b0c] border border-[#0b0b0c]/10 p-5 flex flex-col justify-between min-h-[140px]">
          <div className="flex items-center justify-between text-xs text-[#0b0b0c]/80">
            <span className="font-semibold">Remaining headroom</span>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-mono font-bold bg-[#0b0b0c] text-[#9efc65]">
              Available
            </span>
          </div>
          <h2 className="font-display text-3xl font-semibold tracking-[-0.03em] text-[#0b0b0c] font-mono tabular-nums my-2">
            ₱{totalRemaining.toLocaleString()}
          </h2>
          <p className="text-[11px] text-[#0b0b0c]/75 font-medium">Uncommitted balance</p>
        </div>
      </div>

      {/* ── Main Breakdown Chart & Categories Grid ── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Donut Chart Visual */}
        <div className="ot-card p-5 sm:p-6 flex flex-col justify-between">
          <div>
            <h3 className="font-display text-base font-semibold text-[var(--color-text)] flex items-center gap-2">
              <PieChartIcon className="w-4 h-4 text-[var(--color-text-muted)]" aria-hidden="true" />
              <span>Expenditure breakdown</span>
            </h3>
            <p className="text-xs text-[var(--color-text-muted)] mt-0.5">
              Proportional fund consumption by department
            </p>
          </div>

          <div className="h-64 my-4 flex items-center justify-center">
            {totalSpent > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={budgetCategories.filter((c) => c.spent > 0)}
                    cx="50%"
                    cy="50%"
                    innerRadius={54}
                    outerRadius={84}
                    dataKey="spent"
                    nameKey="name"
                    paddingAngle={4}
                  >
                    {budgetCategories
                      .filter((c) => c.spent > 0)
                      .map((entry, idx) => (
                        <Cell
                          key={entry._id}
                          fill={
                            entry.color ||
                            DISTINCT_CATEGORY_COLORS[idx % DISTINCT_CATEGORY_COLORS.length]
                          }
                          stroke={isDark ? "#171718" : "#ffffff"}
                          strokeWidth={2}
                        />
                      ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      background: "#122020",
                      border: "1px solid rgba(255,255,255,0.12)",
                      borderRadius: "14px",
                      color: "#fff",
                      fontSize: "12px",
                    }}
                    formatter={(val: unknown) => `₱${Number(val || 0).toLocaleString()}`}
                  />
                  <Legend
                    formatter={(value) => (
                      <span className="text-xs text-[var(--color-text-muted)] font-medium">
                        {value}
                      </span>
                    )}
                  />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <div className="text-center text-[var(--color-text-muted)] text-xs py-8">
                <PieChartIcon className="w-8 h-8 opacity-35 mx-auto mb-2" aria-hidden="true" />
                <span>No disbursements recorded yet to visualize breakdown.</span>
              </div>
            )}
          </div>

          <div className="p-3 rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)] text-xs text-[var(--color-text-muted)] flex items-center gap-2.5">
            <CheckCircle2
              className="w-4 h-4 text-[#15803d] dark:text-[#9efc65] shrink-0"
              aria-hidden="true"
            />
            <span>Categories automatically validate transactions against remaining balances.</span>
          </div>
        </div>

        {/* Category Envelopes List */}
        <div className="lg:col-span-2 ot-card p-5 sm:p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-4 mb-4 border-b border-[var(--color-border)]">
              <div>
                <h3 className="font-display text-base font-semibold text-[var(--color-text)] flex items-center gap-2">
                  <Layers className="w-4 h-4 text-[var(--color-text-muted)]" aria-hidden="true" />
                  <span>Category utilization &amp; caps</span>
                </h3>
                <p className="text-xs text-[var(--color-text-muted)] mt-0.5">
                  Real-time depletion trackers for each authorized envelope
                </p>
              </div>
              <span className="text-xs font-mono font-semibold px-3 py-1 rounded-full bg-[var(--color-surface)] text-[var(--color-text)]">
                {budgetCategories.length} envelopes
              </span>
            </div>

            {budgetCategories.length === 0 ? (
              <div className="text-center py-14 text-[var(--color-text-muted)]">
                <PiggyBank className="w-9 h-9 mx-auto mb-2 opacity-35" aria-hidden="true" />
                <p className="font-display text-sm font-semibold text-[var(--color-text)]">
                  No budget envelopes defined
                </p>
                <p className="text-xs mt-1">
                  Click &quot;Add category&quot; to establish spending limits.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {budgetCategories.map((cat, catIdx) => {
                  const pct =
                    cat.allocated > 0 ? Math.round((cat.spent / cat.allocated) * 100) : 0;
                  const remaining = Math.max(0, cat.allocated - cat.spent);
                  const envelopeColor =
                    cat.color ||
                    DISTINCT_CATEGORY_COLORS[catIdx % DISTINCT_CATEGORY_COLORS.length];

                  return (
                    <div
                      key={cat._id}
                      className="p-4 rounded-2xl bg-[var(--color-surface)]/75 border border-[var(--color-border)] hover:border-[var(--color-border-strong)] transition-colors space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
                          <span
                            className="w-3 h-3 rounded-full shrink-0 border border-black/15"
                            style={{ backgroundColor: envelopeColor }}
                            aria-hidden="true"
                          />
                          <span className="font-display font-semibold text-sm text-[var(--color-text)] truncate">
                            {cat.name}
                          </span>
                          {pct >= 90 && (
                            <span className="ot-badge bg-rose-600 text-white">
                              <AlertTriangle className="w-3 h-3" aria-hidden="true" /> High usage
                            </span>
                          )}
                        </div>

                        {canManageBudget && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleOpenEdit(cat)}
                              className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-card)] transition-colors cursor-pointer"
                              aria-label={`Edit ${cat.name}`}
                            >
                              <Edit2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteCategory(cat._id, cat.name)}
                              disabled={deletingId === cat._id}
                              className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[var(--color-text-muted)] hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                              aria-label={`Delete ${cat.name}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="w-full bg-[var(--color-surface-card)] border border-[var(--color-border)] rounded-full h-2 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${
                            pct >= 95
                              ? "bg-rose-500"
                              : pct >= 75
                              ? "bg-[#f8c74a]"
                              : "bg-[#122020] dark:bg-[#9efc65]"
                          }`}
                          style={{ width: `${Math.min(pct, 100)}%` }}
                        />
                      </div>

                      <div className="flex items-center justify-between text-xs font-mono flex-wrap gap-2">
                        <div>
                          <span className="font-semibold text-[var(--color-text)]">
                            ₱{cat.spent.toLocaleString()} spent
                          </span>
                          <span className="text-[var(--color-text-subtle)] mx-1.5">/</span>
                          <span className="text-[var(--color-text-muted)]">
                            ₱{cat.allocated.toLocaleString()} cap
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`font-bold ${
                              pct >= 95
                                ? "text-rose-600 dark:text-rose-400"
                                : pct >= 75
                                ? "text-amber-700 dark:text-[#fde589]"
                                : "text-[var(--color-text)]"
                            }`}
                          >
                            {pct}%
                          </span>
                          <span className="text-[var(--color-text-muted)] text-[11px]">
                            (₱{remaining.toLocaleString()} left)
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ── Add Category Modal ── */}
      {showAddModal && (
        <Portal>
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 ot-modal-backdrop animate-fade-in"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowAddModal(false);
            }}
          >
            <div className="ot-modal-card p-6 w-full max-w-md max-h-[90dvh] overflow-y-auto">
              <div className="flex items-center justify-between pb-3.5 mb-4 border-b border-[var(--color-border)]">
                <h3 className="font-display text-base font-semibold text-[var(--color-text)] flex items-center gap-2">
                  <PiggyBank className="w-4 h-4" aria-hidden="true" />
                  <span>New budget envelope</span>
                </h3>
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  aria-label="Close modal"
                  className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface)] cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              <form onSubmit={handleAddCategory} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-[var(--color-text)] mb-1.5">
                    Category name
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g., Marketing, Logistics, Venue"
                    className="ot-input"
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--color-text)] mb-1.5">
                    Allocated amount (₱)
                  </label>
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    required
                    placeholder="e.g., 25000"
                    className="ot-input font-mono"
                    value={formData.allocated}
                    onChange={(e) => setFormData({ ...formData, allocated: e.target.value })}
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--color-text)] mb-1.5">
                    Color indicator
                  </label>
                  <div className="flex items-center gap-2 flex-wrap pt-1">
                    {DISTINCT_CATEGORY_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        aria-label={`Select color ${c}`}
                        onClick={() => setFormData({ ...formData, color: c })}
                        className={`w-7 h-7 rounded-full transition-transform cursor-pointer border border-black/15 ${
                          formData.color === c
                            ? "scale-110 ring-2 ring-[var(--color-text)] ring-offset-2 ring-offset-[var(--color-surface-card)]"
                            : "hover:scale-105 opacity-85 hover:opacity-100"
                        }`}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-2.5 pt-3 border-t border-[var(--color-border)]">
                  <button
                    type="button"
                    onClick={() => setShowAddModal(false)}
                    className="ot-btn-secondary flex-1"
                  >
                    Cancel
                  </button>
                  <button type="submit" disabled={isSubmitting} className="ot-btn-primary flex-1">
                    {isSubmitting ? "Creating..." : "Save envelope"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </Portal>
      )}

      {/* ── Edit Category Modal ── */}
      {editingCategory && (
        <Portal>
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 ot-modal-backdrop animate-fade-in"
            onClick={(e) => {
              if (e.target === e.currentTarget) setEditingCategory(null);
            }}
          >
            <div className="ot-modal-card p-6 w-full max-w-md max-h-[90dvh] overflow-y-auto">
              <div className="flex items-center justify-between pb-3.5 mb-4 border-b border-[var(--color-border)]">
                <h3 className="font-display text-base font-semibold text-[var(--color-text)] flex items-center gap-2">
                  <Edit2 className="w-4 h-4" aria-hidden="true" />
                  <span>Edit budget envelope</span>
                </h3>
                <button
                  type="button"
                  onClick={() => setEditingCategory(null)}
                  aria-label="Close modal"
                  className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface)] cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              <form onSubmit={handleUpdateCategory} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-[var(--color-text)] mb-1.5">
                    Category name
                  </label>
                  <input
                    type="text"
                    required
                    className="ot-input"
                    value={editFormData.name}
                    onChange={(e) => setEditFormData({ ...editFormData, name: e.target.value })}
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--color-text)] mb-1.5">
                    Allocated amount (₱)
                  </label>
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    required
                    className="ot-input font-mono"
                    value={editFormData.allocated}
                    onChange={(e) =>
                      setEditFormData({ ...editFormData, allocated: e.target.value })
                    }
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[var(--color-text)] mb-1.5">
                    Color indicator
                  </label>
                  <div className="flex items-center gap-2 flex-wrap pt-1">
                    {DISTINCT_CATEGORY_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        aria-label={`Select color ${c}`}
                        onClick={() => setEditFormData({ ...editFormData, color: c })}
                        className={`w-7 h-7 rounded-full transition-transform cursor-pointer border border-black/15 ${
                          editFormData.color === c
                            ? "scale-110 ring-2 ring-[var(--color-text)] ring-offset-2 ring-offset-[var(--color-surface-card)]"
                            : "hover:scale-105 opacity-85 hover:opacity-100"
                        }`}
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-2.5 pt-3 border-t border-[var(--color-border)]">
                  <button
                    type="button"
                    onClick={() => setEditingCategory(null)}
                    className="ot-btn-secondary flex-1"
                  >
                    Cancel
                  </button>
                  <button type="submit" disabled={isSubmitting} className="ot-btn-primary flex-1">
                    {isSubmitting ? "Updating..." : "Update envelope"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </Portal>
      )}

      {/* ── Delete Confirmation Modal ── */}
      <ConfirmModal
        isOpen={Boolean(categoryToDelete)}
        title="Delete budget envelope"
        message={`Are you sure you want to delete the "${categoryToDelete?.name}" budget category? All transaction associations will remain in ledger history.`}
        confirmText="Delete envelope"
        variant="danger"
        isLoading={Boolean(deletingId)}
        onConfirm={confirmDeleteCategory}
        onCancel={() => setCategoryToDelete(null)}
      />
    </div>
  );
}
