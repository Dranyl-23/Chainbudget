"use client";

import React from "react";
import Link from "next/link";
import { ArrowUpRight, Moon, Sun } from "lucide-react";
import { useTheme } from "@/context/ThemeContext";

/* ── Eyebrow Pill (`• Label •`) ───────────────────────────────────────────── */
export interface EyebrowPillProps {
  children: React.ReactNode;
  variant?: "surface" | "dark" | "lime" | "pink" | "yellow";
  className?: string;
}

export function EyebrowPill({
  children,
  variant = "surface",
  className = "",
}: EyebrowPillProps) {
  const variantStyles: Record<NonNullable<EyebrowPillProps["variant"]>, string> = {
    surface:
      "bg-[var(--color-surface-card)] text-[var(--color-text)] border border-[var(--color-border)]",
    dark: "bg-[#171718] text-white/90 border border-white/10",
    lime: "bg-[#9efc65] text-[#0b0b0c] border border-[#0b0b0c]/10",
    pink: "bg-[#ffbcfc] text-[#0b0b0c] border border-[#0b0b0c]/10",
    yellow: "bg-[#fde589] text-[#0b0b0c] border border-[#0b0b0c]/10",
  };

  const dotColor =
    variant === "dark"
      ? "bg-[#9efc65]"
      : variant === "surface"
      ? "bg-[#0b0b0c] dark:bg-[#9efc65]"
      : "bg-[#0b0b0c]";

  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-medium tracking-[-0.01em] ${variantStyles[variant]} ${className}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotColor}`} aria-hidden="true" />
      <span>{children}</span>
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotColor}`} aria-hidden="true" />
    </span>
  );
}

/* ── Overtake Kinetic Letter-Wave Text (cascading staggered slot-roll on hover) ─ */
function extractPlainText(node: React.ReactNode): string | null {
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    const parts: string[] = [];
    for (const child of node) {
      if (child === null || child === undefined || typeof child === "boolean") continue;
      const extracted = extractPlainText(child);
      if (extracted === null) return null;
      parts.push(extracted);
    }
    return parts.join("");
  }
  return null;
}

interface WaveToken {
  isSpace: boolean;
  chars: Array<{ char: string; delayMs: number }>;
}

function buildWaveTokens(text: string): WaveToken[] {
  const totalChars = Array.from(text).length;
  const stepMs = Math.min(20, Math.max(10, Math.round(280 / Math.max(totalChars, 1))));
  const rawTokens = text.split(/(\s+)/);
  const result: WaveToken[] = [];
  let charCursor = 0;

  for (const token of rawTokens) {
    if (/^\s+$/.test(token)) {
      charCursor += 1;
      result.push({ isSpace: true, chars: [] });
    } else if (token.length > 0) {
      const chars = Array.from(token).map((char) => {
        const delayMs = charCursor * stepMs;
        charCursor += 1;
        return { char, delayMs };
      });
      result.push({ isSpace: false, chars });
    }
  }

  return result;
}

export function WaveText({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const plainText = extractPlainText(children);
  if (!plainText) {
    return <span className={className}>{children}</span>;
  }

  const trimmed = plainText.trim();
  if (!trimmed) {
    return <span className={className}>{children}</span>;
  }

  const tokens = buildWaveTokens(trimmed);

  return (
    <span className={`inline-flex flex-wrap items-center justify-center leading-[1.25] ${className}`}>
      <span className="sr-only">{trimmed}</span>
      {tokens.map((token, tokenIdx) => {
        if (token.isSpace) {
          return (
            <span key={`sp-${tokenIdx}`} aria-hidden="true" className="inline-block">
              {"\u00A0"}
            </span>
          );
        }
        return (
          <span key={`w-${tokenIdx}`} aria-hidden="true" className="inline-flex">
            {token.chars.map(({ char, delayMs }, cIdx) => (
              <span
                key={`c-${tokenIdx}-${cIdx}`}
                className="relative inline-flex items-center overflow-hidden leading-[1.25] py-[0.06em] -my-[0.06em]"
              >
                <span
                  style={{ transitionDelay: `${delayMs}ms` }}
                  className="inline-flex items-center justify-center will-change-transform transition-transform duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:-translate-y-[125%] group-focus-visible:-translate-y-[125%] motion-reduce:transition-none motion-reduce:translate-y-0"
                >
                  {char}
                </span>
                <span
                  style={{ transitionDelay: `${delayMs}ms` }}
                  className="pointer-events-none select-none absolute inset-0 inline-flex items-center justify-center will-change-transform translate-y-[125%] transition-transform duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-y-0 group-focus-visible:translate-y-0 motion-reduce:hidden"
                >
                  {char}
                </span>
              </span>
            ))}
          </span>
        );
      })}
    </span>
  );
}

/* ── Overtake Pill Button (with embedded trailing circular ↗ badge) ───────── */
type ButtonVariant = "primary" | "dark" | "light" | "lime" | "outline" | "outline-dark";
type ButtonSize = "sm" | "md" | "lg";

function getButtonClasses(variant: ButtonVariant, size: ButtonSize, withIconCircle: boolean) {
  const sizeMap: Record<ButtonSize, string> = {
    sm: withIconCircle ? "pl-4 pr-1.5 py-1.5 text-xs min-h-[38px]" : "px-4 py-2 text-xs min-h-[38px]",
    md: withIconCircle ? "pl-5 pr-1.5 py-1.5 text-sm min-h-[46px]" : "px-5 py-2.5 text-sm min-h-[44px]",
    lg: withIconCircle ? "pl-6 pr-2 py-2 text-sm md:text-base min-h-[52px]" : "px-6 py-3 text-sm md:text-base min-h-[48px]",
  };

  const variantMap: Record<ButtonVariant, string> = {
    primary:
      "bg-[#0b0b0c] text-white hover:bg-[#1e2b2b] dark:bg-[#9efc65] dark:text-[#0b0b0c] dark:hover:bg-[#b1ff80] shadow-sm",
    dark: "bg-[#0b0b0c] text-white hover:bg-[#1e2b2b] shadow-sm",
    light: "bg-white text-[#0b0b0c] hover:bg-[#f0f0f0] shadow-sm",
    lime: "ot-pill-lime-glow",
    outline:
      "bg-transparent text-[var(--color-text)] border border-[var(--color-border-strong)] hover:bg-[var(--color-surface)]",
    "outline-dark":
      "bg-transparent text-white border border-white/20 hover:bg-white/10",
  };

  return `ot-pill-btn group disabled:pointer-events-none ${sizeMap[size]} ${variantMap[variant]}`;
}

function getCircleBadgeClasses(variant: ButtonVariant, size: ButtonSize) {
  const dims = size === "sm" ? "w-7 h-7" : size === "lg" ? "w-9 h-9" : "w-8 h-8";
  const colors: Record<ButtonVariant, string> = {
    primary: "bg-white text-[#0b0b0c] dark:bg-[#0b0b0c] dark:text-[#9efc65]",
    dark: "bg-white text-[#0b0b0c]",
    light: "bg-[#0b0b0c] text-white",
    lime: "bg-[#0b0b0c] text-[#9efc65]",
    outline: "bg-[#0b0b0c] text-white dark:bg-white dark:text-[#0b0b0c]",
    "outline-dark": "bg-white text-[#0b0b0c]",
  };
  return `${dims} relative overflow-hidden rounded-full inline-flex items-center justify-center shrink-0 ${colors[variant]}`;
}

export interface OvertakeButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  showArrow?: boolean;
  icon?: React.ReactNode;
}

export function OvertakeButton({
  children,
  variant = "primary",
  size = "md",
  showArrow = true,
  icon,
  className = "",
  type = "button",
  ...rest
}: OvertakeButtonProps) {
  const hasCircle = showArrow && variant !== "outline" && variant !== "outline-dark";
  const arrowSize = size === "sm" ? "w-3.5 h-3.5" : "w-4 h-4";
  return (
    <button
      type={type}
      className={`${getButtonClasses(variant, size, hasCircle)} ${className}`}
      {...rest}
    >
      {icon && <span className="shrink-0" aria-hidden="true">{icon}</span>}
      <WaveText>{children}</WaveText>
      {hasCircle && (
        <span className={getCircleBadgeClasses(variant, size)} aria-hidden="true">
          <ArrowUpRight
            className={`${arrowSize} will-change-transform transition-transform duration-[380ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-x-[150%] group-hover:-translate-y-[150%] group-focus-visible:translate-x-[150%] group-focus-visible:-translate-y-[150%] motion-reduce:transition-none motion-reduce:translate-x-0 motion-reduce:translate-y-0`}
          />
          <ArrowUpRight
            className={`${arrowSize} pointer-events-none absolute -translate-x-[150%] translate-y-[150%] will-change-transform transition-transform duration-[380ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-x-0 group-hover:translate-y-0 group-focus-visible:translate-x-0 group-focus-visible:translate-y-0 motion-reduce:hidden`}
          />
        </span>
      )}
    </button>
  );
}

export interface OvertakeLinkProps {
  href: string;
  children: React.ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
  showArrow?: boolean;
  icon?: React.ReactNode;
  className?: string;
  external?: boolean;
  onClick?: () => void;
}

export function OvertakeLink({
  href,
  children,
  variant = "primary",
  size = "md",
  showArrow = true,
  icon,
  className = "",
  external = false,
  onClick,
}: OvertakeLinkProps) {
  const hasCircle = showArrow && variant !== "outline" && variant !== "outline-dark";
  const arrowSize = size === "sm" ? "w-3.5 h-3.5" : "w-4 h-4";
  const classes = `${getButtonClasses(variant, size, hasCircle)} ${className}`;

  const inner = (
    <>
      {icon && <span className="shrink-0" aria-hidden="true">{icon}</span>}
      <WaveText>{children}</WaveText>
      {hasCircle && (
        <span className={getCircleBadgeClasses(variant, size)} aria-hidden="true">
          <ArrowUpRight
            className={`${arrowSize} will-change-transform transition-transform duration-[380ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-x-[150%] group-hover:-translate-y-[150%] group-focus-visible:translate-x-[150%] group-focus-visible:-translate-y-[150%] motion-reduce:transition-none motion-reduce:translate-x-0 motion-reduce:translate-y-0`}
          />
          <ArrowUpRight
            className={`${arrowSize} pointer-events-none absolute -translate-x-[150%] translate-y-[150%] will-change-transform transition-transform duration-[380ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-x-0 group-hover:translate-y-0 group-focus-visible:translate-x-0 group-focus-visible:translate-y-0 motion-reduce:hidden`}
          />
        </span>
      )}
    </>
  );

  if (href.startsWith("mailto:") || href.startsWith("tel:")) {
    return (
      <a href={href} className={classes} onClick={onClick}>
        {inner}
      </a>
    );
  }

  if (external) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className={classes}
        onClick={onClick}
      >
        {inner}
      </a>
    );
  }

  return (
    <Link href={href} className={classes} onClick={onClick}>
      {inner}
    </Link>
  );
}

/* ── Accessible Light / Dark Theme Toggle (Radial Expansion Trigger) ──────── */
export function ThemeToggle({ className = "" }: { className?: string }) {
  const { isDark, toggleTheme } = useTheme();

  return (
    <button
      type="button"
      onClick={(e) => toggleTheme(e)}
      aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
      aria-pressed={isDark}
      title={isDark ? "Switch to light mode" : "Switch to dark mode"}
      className={`group relative overflow-hidden w-10 h-10 rounded-full inline-flex items-center justify-center border border-[var(--color-border)] bg-[var(--color-surface)] hover:bg-[var(--color-surface-hover)] hover:border-[var(--color-border-strong)] text-[var(--color-text)] transition-all duration-200 active:scale-90 cursor-pointer shrink-0 ${className}`}
    >
      {isDark ? (
        <Sun
          className="w-4 h-4 text-[#fde589] transition-transform duration-300 group-hover:rotate-45 group-hover:scale-110"
          aria-hidden="true"
        />
      ) : (
        <Moon
          className="w-4 h-4 text-[#0b0b0c] transition-transform duration-300 group-hover:-rotate-12 group-hover:scale-110"
          aria-hidden="true"
        />
      )}
    </button>
  );
}
