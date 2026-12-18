/**
 * /api/[...path]/route.ts
 *
 * M-25 FIX: Same-origin Next.js API proxy that reads the HttpOnly `cb_session`
 * cookie server-side and forwards it as an `Authorization: Bearer <token>` header
 * to the backend REST API.
 *
 * Static Next.js Route Handlers (`/api/auth/session` and `/api/rpc/tx`) take
 * precedence over this catch-all handler.
 */

import { NextRequest, NextResponse } from "next/server";
import { BACKEND_API_URL } from "@/lib/config";

export const dynamic = "force-dynamic";
export const preferredRegion = "sin1";

const COOKIE_NAME = "cb_session";

const FORWARDED_REQUEST_HEADERS = [
  "content-type",
  "accept",
  "x-csrf-token",
  "x-idempotency-key",
  "x-request-id",
  "user-agent",
];

const FORWARDED_RESPONSE_HEADERS = [
  "content-type",
  "content-disposition",
  "cache-control",
  "etag",
  "x-csrf-token",
  "x-request-id",
  "retry-after",
  "x-ratelimit-limit",
  "x-ratelimit-remaining",
  "x-ratelimit-reset",
];

function isValidPathSegments(segments: string[]): boolean {
  if (!Array.isArray(segments) || segments.length === 0) return false;
  return segments.every(
    (seg) =>
      typeof seg === "string" &&
      seg.length > 0 &&
      seg !== "." &&
      seg !== ".." &&
      !seg.includes("\\") &&
      !/[\u0000-\u001F\u007F]/.test(seg)
  );
}

async function proxyRequest(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> }
): Promise<NextResponse> {
  const { path: segments } = await context.params;
  if (!isValidPathSegments(segments)) {
    return NextResponse.json({ error: "Invalid API path" }, { status: 400 });
  }

  const encodedPath = segments.map((s) => encodeURIComponent(s)).join("/");
  const upstreamUrl = `${BACKEND_API_URL}/${encodedPath}${req.nextUrl.search}`;

  const upstreamHeaders = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const val = req.headers.get(name);
    if (val) upstreamHeaders.set(name, val);
  }

  // Forward client IP headers for rate limiting / audit trail
  const forwardedFor = req.headers.get("x-forwarded-for");
  if (forwardedFor) upstreamHeaders.set("x-forwarded-for", forwardedFor);

  // Forward cookies (e.g., CSRF cookie) and inject Bearer auth from HttpOnly `cb_session`
  const rawCookieHeader = req.headers.get("cookie");
  if (rawCookieHeader) {
    upstreamHeaders.set("cookie", rawCookieHeader);
  }

  const sessionToken = req.cookies.get(COOKIE_NAME)?.value;
  if (sessionToken) {
    upstreamHeaders.set("authorization", `Bearer ${sessionToken}`);
  } else {
    const incomingAuth = req.headers.get("authorization");
    if (incomingAuth) {
      upstreamHeaders.set("authorization", incomingAuth);
    }
  }

  const method = req.method.toUpperCase();
  const hasBody = method !== "GET" && method !== "HEAD";
  const body = hasBody ? await req.arrayBuffer() : undefined;

  try {
    const upstreamRes = await fetch(upstreamUrl, {
      method,
      headers: upstreamHeaders,
      body: hasBody && body && body.byteLength > 0 ? body : undefined,
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(45000),
    });

    const responseHeaders = new Headers();
    for (const name of FORWARDED_RESPONSE_HEADERS) {
      const val = upstreamRes.headers.get(name);
      if (val) responseHeaders.set(name, val);
    }
    if (!responseHeaders.has("cache-control")) {
      responseHeaders.set("cache-control", "no-store");
    }

    // Preserve any Set-Cookie headers from backend (e.g., CSRF cookie)
    const setCookies =
      typeof upstreamRes.headers.getSetCookie === "function"
        ? upstreamRes.headers.getSetCookie()
        : [];
    for (const cookie of setCookies) {
      responseHeaders.append("set-cookie", cookie);
    }

    const resBody =
      upstreamRes.status === 204 || upstreamRes.status === 304
        ? null
        : await upstreamRes.arrayBuffer();

    return new NextResponse(resBody, {
      status: upstreamRes.status,
      statusText: upstreamRes.statusText,
      headers: responseHeaders,
    });
  } catch (err) {
    console.error("[api-proxy] Upstream request failed:", err);
    return NextResponse.json(
      { error: "Upstream API service unavailable" },
      { status: 502, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function GET(req: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  return proxyRequest(req, context);
}

export async function POST(req: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  return proxyRequest(req, context);
}

export async function PUT(req: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  return proxyRequest(req, context);
}

export async function PATCH(req: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  return proxyRequest(req, context);
}

export async function DELETE(req: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  return proxyRequest(req, context);
}
