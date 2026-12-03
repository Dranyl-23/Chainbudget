import type { NextConfig } from "next";
import path from "path";
// @ts-expect-error next-pwa lacks official TypeScript type definitions
import withPWAInit from "next-pwa";

const withPWA = withPWAInit({
  dest: "public",
  disable: process.env.NODE_ENV === "development",
  register: true,
  skipWaiting: true,
});

/**
 * Next.js configuration (L-16, M-25, L-19).
 *
 * - Content-Security-Policy is generated per request with a cryptographic nonce
 *   in `src/middleware.ts` (no static `'unsafe-inline'` `script-src` header here).
 * - `/api/*` requests are proxied by the same-origin Route Handler
 *   `src/app/api/[...path]/route.ts`, which forwards the HttpOnly `cb_session`
 *   cookie as an `Authorization: Bearer` header server-side.
 */
const nextConfig: NextConfig = {
  turbopack: {
    root: path.resolve(__dirname),
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          {
            key: "X-Frame-Options",
            value: "DENY",
          },
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
        ],
      },
    ];
  },
};

export default withPWA(nextConfig);
