import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  BACKEND_API_URL,
  BACKEND_URL,
  EXPLORER_BASE_URL,
  IPFS_GATEWAY_URL,
  RPC_ENDPOINTS,
} from "@/lib/config";

/**
 * Next.js Middleware — L-14, L-16, M-27 FIX
 *
 * 1. Server-side session verification (L-14):
 *    Protects `/dashboard`, `/admin`, `/organizations`, and `/chat` by verifying
 *    the HttpOnly `cb_session` cookie against `${BACKEND_API_URL}/users/me`
 *    (clearing stale/expired cookies and failing closed).
 * 2. Server-side SuperAdmin route guard (M-27):
 *    Redirects non-SuperAdmin users away from `/admin` before rendering HTML.
 * 3. Per-request nonce-based Content-Security-Policy (L-16):
 *    Eliminates `'unsafe-inline'` from `script-src` in production by generating
 *    a fresh cryptographic nonce per request and passing it via `x-nonce` and
 *    the request/response CSP headers for Next.js automatic script nonce injection.
 */

const COOKIE_NAME = "cb_session";

// Protected route prefixes that require a verified server-side session (L-14: includes /chat)
const PROTECTED_PREFIXES = ["/dashboard", "/admin", "/organizations", "/chat"];

// Static/internal prefixes skipped by middleware
const SKIP_PREFIXES = ["/api", "/_next", "/static", "/favicon.ico"];

function generateCspNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function toOrigin(rawUrl: string): string | null {
  try {
    return new URL(rawUrl).origin;
  } catch {
    return null;
  }
}

function toWebSocketOrigin(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
    return u.origin;
  } catch {
    return null;
  }
}

function buildContentSecurityPolicy(nonce: string): string {
  const isDev = process.env.NODE_ENV === "development";

  const connectSources = new Set<string>([
    "'self'",
    "https://api.asgardeo.io",
    "https://gateway.pinata.cloud",
    "https://*.pinata.cloud",
    "https://ipfs.io",
    "https://*.drpc.org",
    "https://*.polygon.technology",
    "https://rpc.ankr.com",
    "https://api.amoy.polygonscan.com",
    "https://*.walletconnect.com",
    "wss://*.walletconnect.org",
    "wss://*.walletconnect.com",
  ]);

  const backendOrigin = toOrigin(BACKEND_URL);
  const backendWsOrigin = toWebSocketOrigin(BACKEND_URL);
  if (backendOrigin) connectSources.add(backendOrigin);
  if (backendWsOrigin) connectSources.add(backendWsOrigin);

  const explorerOrigin = toOrigin(EXPLORER_BASE_URL);
  if (explorerOrigin) connectSources.add(explorerOrigin);

  const ipfsOrigin = toOrigin(IPFS_GATEWAY_URL);
  if (ipfsOrigin) connectSources.add(ipfsOrigin);

  for (const rpc of RPC_ENDPOINTS) {
    const rpcOrigin = toOrigin(rpc);
    if (rpcOrigin) connectSources.add(rpcOrigin);
  }

  if (isDev) {
    connectSources.add("http://localhost:*");
    connectSources.add("ws://localhost:*");
    connectSources.add("http://127.0.0.1:*");
    connectSources.add("ws://127.0.0.1:*");
  }

  const scriptSrc = isDev
    ? `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'unsafe-eval'`
    : `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`;

  return [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src ${Array.from(connectSources).join(" ")}`,
    "frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

interface VerifiedSessionUser {
  id?: string;
  _id?: string;
  isSuperAdmin?: boolean;
}

interface SessionVerificationResult {
  valid: boolean;
  clearCookie: boolean;
  user?: VerifiedSessionUser | null;
}

async function verifySessionWithBackend(
  sessionToken: string
): Promise<SessionVerificationResult> {
  try {
    const res = await fetch(`${BACKEND_API_URL}/users/me`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${sessionToken}`,
        "Content-Type": "application/json",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });

    if (res.ok) {
      const data = (await res.json().catch(() => null)) as
        | { user?: VerifiedSessionUser }
        | VerifiedSessionUser
        | null;
      const user =
        data && typeof data === "object" && "user" in data && data.user
          ? data.user
          : (data as VerifiedSessionUser | null);
      return { valid: Boolean(user), clearCookie: !user, user };
    }

    // 401/403 means invalid, revoked, or expired token — clear stale cookie
    if (res.status === 401 || res.status === 403) {
      return { valid: false, clearCookie: true };
    }

    // Upstream 5xx — fail closed without deleting a potentially valid cookie
    return { valid: false, clearCookie: false };
  } catch {
    // Network/timeout — fail closed without deleting cookie
    return { valid: false, clearCookie: false };
  }
}

// ── Short-lived per-instance cache of *successfully verified* sessions ───────────
// Right after login the browser calls POST /api/auth/session (which validates the token
// against the backend) and then immediately navigates to /dashboard, where this middleware
// would otherwise repeat the exact same backend round-trip. We cache only positive results,
// keyed by SHA-256(token) (the raw token is never stored), for a few seconds. Failures are
// never cached, so revoked/expired tokens are still rejected within the TTL window.
const VERIFIED_SESSION_TTL_MS = 20_000;
const VERIFIED_SESSION_MAX_ENTRIES = 500;
const verifiedSessionCache = new Map<
  string,
  { result: SessionVerificationResult; expiresAt: number }
>();
const inFlightVerifications = new Map<string, Promise<SessionVerificationResult>>();

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function verifySessionCached(sessionToken: string): Promise<SessionVerificationResult> {
  const key = await sha256Hex(sessionToken);
  const now = Date.now();

  const hit = verifiedSessionCache.get(key);
  if (hit) {
    if (hit.expiresAt > now) return hit.result;
    verifiedSessionCache.delete(key);
  }

  // Single-flight: parallel navigations/prefetches share one backend verification
  const pending = inFlightVerifications.get(key);
  if (pending) return pending;

  const promise = verifySessionWithBackend(sessionToken)
    .then((result) => {
      if (result.valid) {
        if (verifiedSessionCache.size >= VERIFIED_SESSION_MAX_ENTRIES) {
          const oldest = verifiedSessionCache.keys().next().value;
          if (oldest !== undefined) verifiedSessionCache.delete(oldest);
        }
        verifiedSessionCache.set(key, {
          result,
          expiresAt: Date.now() + VERIFIED_SESSION_TTL_MS,
        });
      }
      return result;
    })
    .finally(() => {
      inFlightVerifications.delete(key);
    });

  inFlightVerifications.set(key, promise);
  return promise;
}

function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (SKIP_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    return NextResponse.next();
  }

  // 1. Server-side session & role verification for protected routes (L-14, M-27)
  if (isProtectedPath(pathname)) {
    const sessionToken = request.cookies.get(COOKIE_NAME)?.value;
    const redirectTarget = `${pathname}${request.nextUrl.search || ""}`;

    if (!sessionToken) {
      const loginUrl = new URL("/", request.url);
      loginUrl.searchParams.set("redirect", redirectTarget);
      return NextResponse.redirect(loginUrl);
    }

    const verification = await verifySessionCached(sessionToken);
    if (!verification.valid) {
      const loginUrl = new URL("/", request.url);
      loginUrl.searchParams.set("redirect", redirectTarget);
      const redirectRes = NextResponse.redirect(loginUrl);
      if (verification.clearCookie) {
        redirectRes.cookies.delete(COOKIE_NAME);
      }
      return redirectRes;
    }

    // M-27: Enforce SuperAdmin access to /admin server-side before rendering
    if (
      (pathname === "/admin" || pathname.startsWith("/admin/")) &&
      !verification.user?.isSuperAdmin
    ) {
      return NextResponse.redirect(new URL("/dashboard", request.url));
    }
  }

  // 2. Nonce-based CSP for all rendered pages (L-16)
  const nonce = generateCspNonce();
  const cspHeader = buildContentSecurityPolicy(nonce);

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", cspHeader);

  const response = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });

  response.headers.set("Content-Security-Policy", cspHeader);
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");

  return response;
}

export const config = {
  matcher: [
    /*
     * Match all page routes (including /dashboard, /admin, /organizations, /chat,
     * and public pages for nonce-based CSP) unconditionally — never skip on
     * client-controlled prefetch headers (C-07). Excludes only:
     * - /api/* (handled by Next.js API Route Handlers)
     * - /_next/static, /_next/image
     * - static public files (images, icons, manifest, sw.js, fonts)
     */
    "/((?!api|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|json|js|css|woff|woff2|map|txt|xml)$).*)",
  ],
};
