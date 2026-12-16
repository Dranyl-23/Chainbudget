"use client";

import React, { useState, useRef, useEffect, useMemo } from "react";
import { ChevronDown, Check, Search } from "lucide-react";

export interface CustomSelectOption {
  value: string;
  label: string;
  icon?: React.ReactNode;
  hint?: string;
  disabled?: boolean;
}

interface CustomSelectProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  options: CustomSelectOption[];
  placeholder?: string;
  className?: string;
  buttonClassName?: string;
  menuClassName?: string;
  disabled?: boolean;
  size?: "sm" | "md";
  searchable?: boolean;
}

export default function CustomSelect({
  id,
  value,
  onChange,
  options,
  placeholder = "Select an option",
  className = "",
  buttonClassName = "",
  menuClassName = "",
  disabled = false,
  size = "md",
  searchable = false,
}: CustomSelectProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
        setSearch("");
        setHighlightedIndex(-1);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsOpen(false);
        setSearch("");
        setHighlightedIndex(-1);
      }
    }
    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      document.addEventListener("keydown", handleKeyDown);
      if (searchable) {
        setTimeout(() => searchInputRef.current?.focus(), 50);
      }
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, searchable]);

  const selectedOption = options.find((opt) => opt.value === value);

  const filteredOptions = useMemo(() => {
    if (!searchable || !search.trim()) return options;
    const q = search.trim().toLowerCase();
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        (opt.hint && opt.hint.toLowerCase().includes(q)) ||
        opt.value.toLowerCase().includes(q)
    );
  }, [options, search, searchable]);

  const toggleDropdown = () => {
    if (disabled) return;
    const nextState = !isOpen;
    setIsOpen(nextState);
    if (nextState) {
      const idx = filteredOptions.findIndex((opt) => opt.value === value);
      setHighlightedIndex(idx >= 0 ? idx : 0);
    } else {
      setSearch("");
      setHighlightedIndex(-1);
    }
  };

  const handleKeyDownOnButton = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        const idx = filteredOptions.findIndex((opt) => opt.value === value);
        setHighlightedIndex(idx >= 0 ? idx : 0);
      } else if (e.key === "ArrowDown") {
        setHighlightedIndex((prev) => (prev + 1 < filteredOptions.length ? prev + 1 : 0));
      } else if (e.key === "ArrowUp") {
        setHighlightedIndex((prev) => (prev - 1 >= 0 ? prev - 1 : filteredOptions.length - 1));
      } else if (e.key === "Enter" || e.key === " ") {
        if (highlightedIndex >= 0 && highlightedIndex < filteredOptions.length) {
          const opt = filteredOptions[highlightedIndex];
          if (!opt.disabled) {
            onChange(opt.value);
            setIsOpen(false);
            setSearch("");
            setHighlightedIndex(-1);
          }
        }
      }
    }
  };

  const sizeClasses =
    size === "sm"
      ? "px-3.5 py-2 text-xs min-h-[38px]"
      : "px-4 py-2.5 text-sm min-h-[44px]";

  return (
    <div ref={containerRef} className={`relative w-full ${className}`}>
      <button
        id={id}
        type="button"
        disabled={disabled}
        onClick={toggleDropdown}
        onKeyDown={handleKeyDownOnButton}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        className={`w-full bg-[var(--color-surface-card)] border ${
          isOpen
            ? "border-[var(--color-border-strong)] ring-2 ring-[#9efc65]/35"
            : "border-[var(--color-border)] hover:border-[var(--color-border-strong)]"
        } rounded-full text-left flex items-center justify-between text-[var(--color-text)] transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed group ${sizeClasses} ${buttonClassName}`}
      >
        <span className="flex items-center gap-2 truncate">
          {selectedOption?.icon && (
            <span className="text-[var(--color-text-muted)] shrink-0" aria-hidden="true">
              {selectedOption.icon}
            </span>
          )}
          <span
            className={`truncate ${
              selectedOption || value
                ? "text-[var(--color-text)] font-medium"
                : "text-[var(--color-text-subtle)]"
            }`}
          >
            {selectedOption ? selectedOption.label : value || placeholder}
          </span>
        </span>
        <ChevronDown
          className={`w-4 h-4 text-[var(--color-text-muted)] transition-transform duration-200 shrink-0 ml-2 ${
            isOpen ? "rotate-180 text-[var(--color-text)]" : ""
          }`}
          aria-hidden="true"
        />
      </button>

      {isOpen && (
        <div
          className={`absolute right-0 top-full mt-2 z-50 min-w-full w-max max-w-[280px] sm:min-w-[220px] bg-[var(--color-surface-card)] border border-[var(--color-border)] rounded-[20px] shadow-2xl overflow-hidden flex flex-col animate-fade-in ${menuClassName}`}
        >
          {searchable && (
            <div className="p-2.5 border-b border-[var(--color-border)] shrink-0">
              <div className="relative flex items-center">
                <Search
                  className="w-3.5 h-3.5 text-[var(--color-text-muted)] absolute left-3 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search options..."
                  className="w-full bg-[var(--color-surface)] border border-[var(--color-border)] rounded-full pl-9 pr-3 py-1.5 text-xs text-[var(--color-text)] placeholder:text-[var(--color-text-subtle)] focus:outline-none focus:border-[var(--color-border-strong)]"
                  onClick={(e) => e.stopPropagation()}
                />
              </div>
            </div>
          )}

          <div
            ref={listRef}
            role="listbox"
            className="p-1.5 max-h-60 overflow-y-auto space-y-0.5 custom-scrollbar"
          >
            {filteredOptions.length === 0 ? (
              <div className="py-4 px-3 text-xs text-[var(--color-text-muted)] text-center">
                No matching options found
              </div>
            ) : (
              filteredOptions.map((option, idx) => {
                const isSelected = option.value === value;
                const isHighlighted = idx === highlightedIndex;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    disabled={option.disabled}
                    onClick={() => {
                      onChange(option.value);
                      setIsOpen(false);
                      setSearch("");
                    }}
                    onMouseEnter={() => setHighlightedIndex(idx)}
                    className={`w-full ${
                      size === "sm" ? "px-3 py-2 text-xs" : "px-3.5 py-2 text-xs sm:text-sm"
                    } rounded-xl text-left flex items-center justify-between transition-colors cursor-pointer ${
                      option.disabled
                        ? "opacity-40 cursor-not-allowed"
                        : isSelected
                        ? "bg-[#122020] text-[#9efc65] font-semibold"
                        : isHighlighted
                        ? "bg-[var(--color-surface)] text-[var(--color-text)]"
                        : "text-[var(--color-text-muted)] hover:bg-[var(--color-surface)] hover:text-[var(--color-text)]"
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {option.icon && (
                        <span className="shrink-0" aria-hidden="true">
                          {option.icon}
                        </span>
                      )}
                      <div className="min-w-0 truncate">
                        <span className="block truncate">{option.label}</span>
                        {option.hint && (
                          <span
                            className={`block text-[10px] font-normal truncate mt-0.5 ${
                              isSelected ? "text-white/70" : "text-[var(--color-text-subtle)]"
                            }`}
                          >
                            {option.hint}
                          </span>
                        )}
                      </div>
                    </div>
                    {isSelected && <Check className="w-4 h-4 text-[#9efc65] shrink-0 ml-2" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
