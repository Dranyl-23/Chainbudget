import { BACKEND_URL } from "./config";

/**
 * Shared URL validation helper (M-28 / L-15).
 *
 * Ensures every `<a href>` populated from backend data only allows `https:` URLs
 * or safe same-origin relative paths (plus `http://localhost` / `http://127.0.0.1`
 * during local development). Rejects `javascript:`, `data:`, `vbscript:`, `file:`,
 * `blob:`, protocol-relative (`//evil.com`), and control-character bypasses.
 */

const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/g;

function isLoopbackHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
}

function isAllowedAbsoluteUrl(parsed: URL): boolean {
  if (parsed.protocol === "https:") {
    return true;
  }
  if (
    parsed.protocol === "http:" &&
    process.env.NODE_ENV !== "production" &&
    isLoopbackHost(parsed.hostname)
  ) {
    return true;
  }
  return false;
}

/**
 * Returns a sanitized href string safe to pass to `<a href={...}>`,
 * or `null` if the URL is invalid or uses a disallowed scheme.
 */
export function getSafeHref(rawUrl?: string | null): string | null {
  if (!rawUrl || typeof rawUrl !== "string") return null;

  const cleaned = rawUrl.replace(CONTROL_CHAR_RE, "").trim();
  if (!cleaned) return null;

  // Reject protocol-relative URLs and backslash authority tricks
  if (cleaned.startsWith("//") || cleaned.startsWith("\\")) {
    return null;
  }

  // Same-origin relative path (e.g. "/uploads/receipt.pdf" or "/dashboard/transactions")
  if (cleaned.startsWith("/")) {
    // Guard against "/\evil.com" or control/scheme injection
    if (cleaned.includes("\\")) return null;

    // Backend-served upload paths resolve against BACKEND_URL
    if (cleaned.startsWith("/uploads/")) {
      try {
        const resolved = new URL(cleaned, BACKEND_URL);
        return isAllowedAbsoluteUrl(resolved) ? resolved.toString() : null;
      } catch {
        return null;
      }
    }

    return cleaned;
  }

  try {
    const parsed = new URL(cleaned);
    if (!isAllowedAbsoluteUrl(parsed)) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Boolean predicate for whether a URL is safe to render as a clickable link.
 */
export function isSafeHref(rawUrl?: string | null): boolean {
  return getSafeHref(rawUrl) !== null;
}
