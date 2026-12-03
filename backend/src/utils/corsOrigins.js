"use strict";

const ALLOWED_SUFFIXES = [
  "chainbudget.cc",
  "chainbudget.vercel.app",
  "chainbudget-dranyl-23s-projects.vercel.app",
];

/**
 * M-08: Strict dot-boundary CORS origin check.
 * Rejects lookalike domains such as https://evilchainbudget.vercel.app while
 * allowing exact matches and genuine subdomains over HTTPS.
 */
function isAllowedCorsOrigin(origin, exactAllowedOrigins = [], nodeEnv = process.env.NODE_ENV) {
  if (!origin) return true;
  if (exactAllowedOrigins.includes(origin)) return true;

  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }

  const host = parsed.hostname.toLowerCase();
  const isHttps = parsed.protocol === "https:";

  if (
    isHttps &&
    ALLOWED_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`))
  ) {
    return true;
  }

  if (nodeEnv === "development") {
    if (
      host.endsWith(".trycloudflare.com") ||
      host.endsWith(".ngrok-free.app") ||
      host === "localhost" ||
      host === "127.0.0.1" ||
      host.startsWith("192.168.") ||
      host.startsWith("10.")
    ) {
      return true;
    }
  }

  return false;
}

module.exports = {
  isAllowedCorsOrigin,
  ALLOWED_SUFFIXES,
};
