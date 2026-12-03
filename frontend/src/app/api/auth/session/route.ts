/**
 * /api/auth/session/route.ts
 *
 * H-05 & L-13 FIX: Secure HttpOnly session proxy for Asgardeo authentication.
 *
 * - Stores the upstream session token exclusively in an HttpOnly, Secure,
 *   SameSite=Lax cookie (`cb_session`) so deep links work while preventing
 *   JavaScript access (`document.cookie` cannot read it).
 * - NEVER returns `token` in the JSON response body on POST or GET.
 * - Uses centralized `BACKEND_API_URL` from `@/lib/config` (L-19).
 */

import { NextRequest, NextResponse } from "next/server";
import { BACKEND_API_URL } from "@/lib/config";

const COOKIE_NAME = "cb_session";

const COOKIE_OPTIONS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge: 60 * 60 * 24, // 24 hours
};

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, private",
};

// ── POST /api/auth/session — Establish session ───────────────────────────────
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => null)) as { token?: unknown } | null;
    const token = body?.token;
    if (!token || typeof token !== "string") {
      return NextResponse.json(
        { error: "token is required" },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    // Validate the Asgardeo token by hitting the backend /auth/me
    const backendRes = await fetch(`${BACKEND_API_URL}/auth/me`, {
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      cache: "no-store",
    });

    if (!backendRes.ok) {
      const errData = (await backendRes.json().catch(() => ({}))) as { error?: string };
      return NextResponse.json(
        { error: errData.error || "Authentication failed" },
        { status: backendRes.status, headers: NO_STORE_HEADERS }
      );
    }

    const data = (await backendRes.json()) as { user?: object };
    const user = data.user || data;

    // H-05 FIX: Set the HttpOnly session cookie and return `user` ONLY (never `token`).
    const res = NextResponse.json({ user }, { status: 200, headers: NO_STORE_HEADERS });
    res.cookies.set(COOKIE_NAME, token, COOKIE_OPTIONS);
    return res;
  } catch (err) {
    console.error("[session/POST] Error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

// ── GET /api/auth/session — Restore session on page load ────────────────────
export async function GET(req: NextRequest) {
  try {
    const token = req.cookies.get(COOKIE_NAME)?.value;
    if (!token) {
      return NextResponse.json({ user: null }, { status: 200, headers: NO_STORE_HEADERS });
    }

    // Verify the stored token is still valid against backend /users/me
    const backendRes = await fetch(`${BACKEND_API_URL}/users/me`, {
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      cache: "no-store",
    });

    if (!backendRes.ok) {
      // Token expired or revoked — clear the stale cookie
      const res = NextResponse.json({ user: null }, { status: 200, headers: NO_STORE_HEADERS });
      res.cookies.delete(COOKIE_NAME);
      return res;
    }

    const data = (await backendRes.json()) as { user?: object };
    const user = data.user || data;
    // H-05 FIX: Never expose the raw token to JavaScript
    return NextResponse.json({ user }, { status: 200, headers: NO_STORE_HEADERS });
  } catch (err) {
    console.error("[session/GET] Error:", err);
    return NextResponse.json({ user: null }, { status: 200, headers: NO_STORE_HEADERS });
  }
}

// ── DELETE /api/auth/session — Destroy session (logout) ─────────────────────
export async function DELETE() {
  const res = NextResponse.json({ success: true }, { status: 200, headers: NO_STORE_HEADERS });
  res.cookies.delete(COOKIE_NAME);
  return res;
}
