"use strict";

const SAFE_RASTER_DATA_URI =
  /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;
const SAFE_LOCAL_UPLOAD_PATH = /^\/uploads\/[a-zA-Z0-9._-]+(?:\?exp=\d+&sig=[a-f0-9]{64})?$/;

/**
 * H-11: Validates document/receipt URLs to prevent stored XSS (javascript:, vbscript:,
 * data:text/html, data:image/svg+xml) and arbitrary scheme injection.
 *
 * Allowed:
 *  - https:// URLs
 *  - same-origin /uploads/<safe-filename>
 *  - raster image base64 data URIs (png, jpeg, jpg, webp, gif — never svg+xml)
 *  - http://localhost or http://127.0.0.1 in non-production environments only
 */
function isSafeDocumentUrl(url) {
  if (typeof url !== "string") return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 5 * 1024 * 1024) return false;
  if (/[\x00-\x1f\x7f]/.test(trimmed)) return false;

  if (SAFE_LOCAL_UPLOAD_PATH.test(trimmed)) return true;
  if (SAFE_RASTER_DATA_URI.test(trimmed)) return true;

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (parsed.protocol === "https:") {
    return Boolean(parsed.hostname);
  }

  if (
    process.env.NODE_ENV !== "production" &&
    parsed.protocol === "http:" &&
    (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
  ) {
    return true;
  }

  return false;
}

function sanitizePublicDocumentUrl(url) {
  if (!url) return null;
  return isSafeDocumentUrl(url) ? url.trim() : null;
}

module.exports = {
  isSafeDocumentUrl,
  sanitizePublicDocumentUrl,
};
