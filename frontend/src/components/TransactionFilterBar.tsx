"use client";

import React from "react";
import { Search } from "lucide-react";
import CustomSelect from "@/components/CustomSelect";

export interface TransactionFilterState {
  search: string;
  type: string;
  status: string;
  range: string;
}

interface TransactionFilterBarProps {
  filters: TransactionFilterState;
  onFilterChange: (updated: TransactionFilterState) => void;
}

export default function TransactionFilterBar({
  filters,
  onFilterChange,
}: TransactionFilterBarProps) {
  return (
    <div className="p-2.5 rounded-[22px] bg-[var(--color-surface)] border border-[var(--color-border)] flex flex-col md:flex-row items-center gap-2.5 mb-4">
      <div className="flex-1 relative w-full">
        <Search
          className="w-4 h-4 text-[var(--color-text-muted)] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
          aria-hidden="true"
        />
        <input
          type="text"
          aria-label="Search transactions"
          placeholder="Search by description, reference, or recipient..."
          className="ot-pill-input pl-11 pr-4 py-2 text-xs"
          value={filters.search}
          onChange={(e) => onFilterChange({ ...filters, search: e.target.value })}
        />
      </div>

      <div className="grid grid-cols-3 gap-2 w-full md:w-auto shrink-0">
        <CustomSelect
          size="sm"
          value={filters.type}
          onChange={(val) => onFilterChange({ ...filters, type: val })}
          options={[
            { value: "", label: "All types" },
            { value: "income", label: "Inflows (+)" },
            { value: "expense", label: "Outflows (-)" },
          ]}
          placeholder="All types"
        />

        <CustomSelect
          size="sm"
          value={filters.status}
          onChange={(val) => onFilterChange({ ...filters, status: val })}
          options={[
            { value: "", label: "All statuses" },
            { value: "approved", label: "Approved" },
            { value: "pending_approval", label: "Multi-Sig" },
            { value: "requested", label: "Requested" },
            { value: "rejected", label: "Rejected" },
          ]}
          placeholder="All statuses"
        />

        <CustomSelect
          size="sm"
          value={filters.range || "all"}
          onChange={(val) => onFilterChange({ ...filters, range: val })}
          options={[
            { value: "all", label: "All time" },
            { value: "24h", label: "Past 24H" },
            { value: "7d", label: "Past 7 days" },
            { value: "30d", label: "Past 30 days" },
            { value: "90d", label: "Past 90 days" },
            { value: "1year", label: "Past year" },
          ]}
          placeholder="All time"
        />
      </div>
    </div>
  );
}
