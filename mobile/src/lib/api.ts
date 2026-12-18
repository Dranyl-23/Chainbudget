import axios, { InternalAxiosRequestConfig } from 'axios';
import Constants from 'expo-constants';
import { getSessionToken } from './secureStorage';

// Production cloud backend by default; overridable via EXPO_PUBLIC_API_URL, extra.apiUrl, or devHost
const devHost = Constants.expoConfig?.hostUri?.split(':')[0];
export const API_URL =
  process.env.EXPO_PUBLIC_API_URL ||
  Constants.expoConfig?.extra?.apiUrl ||
  (devHost ? `http://${devHost}:5001/api` : 'https://chainbudget-api.fly.dev/api');

export const BACKEND_BASE_URL = API_URL.replace(/\/api\/?$/, '');

const TRUSTED_PRODUCTION_HOST = 'chainbudget-api.fly.dev';

// L-32: Explicit machine-readable 401 error codes from backend middleware/routes
export const SESSION_EXPIRED_401_CODES = new Set([
  'AUTH_MISSING_TOKEN',
  'AUTH_TOKEN_INVALID',
  'AUTH_TOKEN_EXPIRED',
  'AUTH_USER_NOT_FOUND',
  'AUTH_USER_INACTIVE',
]);

export const NON_SESSION_401_CODES = new Set([
  'SIGNATURE_REQUIRED',
  'SIGNATURE_INVALID',
  'SIGNATURE_MISMATCH',
  'CHALLENGE_MISSING',
  'CHALLENGE_EXPIRED',
]);

function isTrustedProdHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === TRUSTED_PRODUCTION_HOST || lower.endsWith(`.${TRUSTED_PRODUCTION_HOST}`);
}

function isAllowedDevHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (lower === 'localhost' || lower === '127.0.0.1' || lower === '10.0.2.2') return true;
  if (devHost && lower === devHost.toLowerCase()) return true;
  // RFC1918 private LAN ranges only for local mobile development
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(lower)) return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(lower)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(lower)) return true;
  return false;
}

/**
 * M-24: Validates HTTPS transport security and trusted host integrity.
 * Never blanket-bypasses host validation in dev; restricts dev HTTP strictly to localhost / private LAN / devHost.
 */
export function validateHostSecurity(url: string): boolean {
  try {
    const fullUrl = url.startsWith('http://') || url.startsWith('https://') ? url : `${API_URL}${url.startsWith('/') ? '' : '/'}${url}`;
    const parsed = new URL(fullUrl);

    if (parsed.protocol === 'https:' && isTrustedProdHostname(parsed.hostname)) {
      return true;
    }

    if (typeof __DEV__ !== 'undefined' && __DEV__) {
      if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && isAllowedDevHostname(parsed.hostname)) {
        return true;
      }
      console.error('[Security] Untrusted host rejected in dev build:', fullUrl);
      return false;
    }

    if (parsed.protocol !== 'https:') {
      console.error('[Security] Insecure HTTP transport rejected in production:', fullUrl);
      return false;
    }

    console.error('[Security] Untrusted host connection rejected in production:', parsed.hostname);
    return false;
  } catch {
    console.error('[Security] Invalid URL format rejected:', url);
    return false;
  }
}

/**
 * M-24: Shared backend asset/avatar URL resolver replacing hardcoded BACKEND_BASE copies across screens.
 */
export function resolveBackendAssetUrl(uri?: string | null): string | undefined {
  if (!uri || typeof uri !== 'string') return undefined;
  const trimmed = uri.trim();
  if (!trimmed) return undefined;

  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(trimmed)) {
    return trimmed;
  }
  if (trimmed.startsWith('/uploads/')) {
    return `${BACKEND_BASE_URL}${trimmed}`;
  }
  if (trimmed.includes('localhost:5001') || trimmed.includes('127.0.0.1:5001')) {
    return trimmed.replace(/http:\/\/(localhost|127\.0\.0\.1):5001/, BACKEND_BASE_URL);
  }
  if (trimmed.startsWith('https://')) {
    return trimmed;
  }
  if (typeof __DEV__ !== 'undefined' && __DEV__ && trimmed.startsWith('http://')) {
    try {
      const parsed = new URL(trimmed);
      if (isAllowedDevHostname(parsed.hostname)) return trimmed;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function generateSecureIdempotencyKey(): string {
  try {
    const bytes = new Uint8Array(8);
    if (typeof globalThis.crypto?.getRandomValues === 'function') {
      globalThis.crypto.getRandomValues(bytes);
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      return `cb-mob-${Date.now()}-${hex}`;
    }
  } catch {}
  return `cb-mob-${Date.now()}-${Math.random().toString(36).substring(2, 10)}`;
}

const api = axios.create({
  baseURL: API_URL,
  timeout: 20000, // Global default 20s
});

// ── Module-level CSRF token (single-flight deduplicated + warmable) ───────────
let csrfToken: string | null = null;
let csrfInFlight: Promise<string | null> | null = null;

/** Fetch a fresh CSRF token through the single security-validated `api` instance (M-24). */
async function fetchCsrfToken(): Promise<string | null> {
  if (csrfInFlight) {
    return csrfInFlight;
  }
  csrfInFlight = api
    .get('/auth/csrf-token')
    .then((res) => {
      csrfToken = res.data?.csrfToken || null;
      return csrfToken;
    })
    .catch((err: any) => {
      console.warn('[api] Failed to fetch CSRF token:', err.message);
      return null;
    })
    .finally(() => {
      csrfInFlight = null;
    });
  return csrfInFlight;
}

/** Warm the CSRF token in the background after auth so the first mutation needs no extra round-trip. */
export function prefetchCsrfToken(): void {
  if (!csrfToken && !csrfInFlight) {
    fetchCsrfToken().catch(() => {});
  }
}

/** Clear cached CSRF token on logout. */
export function clearCsrfToken(): void {
  csrfToken = null;
  csrfInFlight = null;
}

// ── Request Interceptor ───────────────────────────────────────────────────────
api.interceptors.request.use(async (config) => {
  // 0. Host transport security validation (strict in prod & allowlisted in dev)
  const requestUrl = config.url || '';
  if (!validateHostSecurity(requestUrl)) {
    return Promise.reject(new Error('[Security] Connection to untrusted host rejected.'));
  }

  // 1. Dynamic Timeout Tuning: give complex AI / IPFS uploads more headroom
  const isAiUpload = requestUrl.includes('/ai/') || requestUrl.includes('/receipt') || requestUrl.includes('/ipfs');
  config.timeout = isAiUpload ? 45000 : 20000;

  // 2. Attach JWT Session Token from hardware SecureStore (skip if explicitly set)
  if (!config.headers?.Authorization) {
    const token = await getSessionToken();
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
  }

  // 3. Attach CSRF token & Idempotency Key for all state-mutating requests
  const method = (config.method || '').toUpperCase();
  const isMutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method);

  if (isMutating) {
    if (!csrfToken) {
      await fetchCsrfToken();
    }
    if (csrfToken) {
      config.headers['X-CSRF-Token'] = csrfToken;
    }

    if (!config.headers['X-Idempotency-Key']) {
      config.headers['X-Idempotency-Key'] = generateSecureIdempotencyKey();
    }
  }

  // 4. React Native FormData handling
  if (config.data instanceof FormData) {
    if (config.headers) {
      delete config.headers['Content-Type'];
      delete config.headers['content-type'];
    }
    config.timeout = 60000;
  }

  return config;
});

type RetryableConfig = InternalAxiosRequestConfig & { _csrfRetried?: boolean };

// ── Response Interceptor ──────────────────────────────────────────────────────
api.interceptors.response.use(
  (res) => res,
  async (err) => {
    const status = err.response?.status;
    const reqConfig = err.config as RetryableConfig | undefined;

    // ── 403: CSRF token expired ──────────────────────────────────────────────
    if (
      status === 403 &&
      !reqConfig?._csrfRetried &&
      String(err.response?.data?.error || '').toLowerCase().includes('csrf')
    ) {
      csrfToken = null;
      const freshToken = await fetchCsrfToken();
      if (freshToken && reqConfig) {
        reqConfig._csrfRetried = true;
        reqConfig.headers['X-CSRF-Token'] = freshToken;
        return api.request(reqConfig);
      }
    }

    // ── 401: Explicit error code classification (L-32) ───────────────────────
    if (status === 401) {
      const code = typeof err.response?.data?.code === 'string' ? err.response.data.code : '';
      const isNonSession401 = Boolean(code && NON_SESSION_401_CODES.has(code));
      const isExplicitSessionExpired = Boolean(code && SESSION_EXPIRED_401_CODES.has(code));

      if (!isNonSession401 && (isExplicitSessionExpired || !code) && sessionExpiredHandler) {
        sessionExpiredHandler();
      }
    }

    // ── Network / Offline Error Handling ─────────────────────────────────────
    if (!err.response || err.code === 'ERR_NETWORK' || err.message?.includes('Network Error')) {
      err.userFriendlyMessage = 'You are currently offline. Please check your internet connection and try again.';
    }

    return Promise.reject(err);
  }
);

// ── Session Expired Callback ──────────────────────────────────────────────────
let sessionExpiredHandler: (() => void) | null = null;

export function setSessionExpiredHandler(handler: () => void) {
  sessionExpiredHandler = handler;
}

export default api;
