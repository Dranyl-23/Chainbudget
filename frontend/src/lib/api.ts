import axios, { AxiosRequestConfig } from "axios";

/**
 * api.ts — H-05 & M-25 FIX
 *
 * The Asgardeo access token is NEVER stored in localStorage or React state.
 * Instead, it lives exclusively in an HttpOnly, Secure, SameSite=Lax cookie
 * (`cb_session`) set by `/api/auth/session`.
 *
 * Every request goes to the same-origin Next.js catch-all Route Handler
 * (`src/app/api/[...path]/route.ts`), which reads the HttpOnly `cb_session`
 * cookie server-side and attaches `Authorization: Bearer <token>` when
 * forwarding to the backend API.
 */
const api = axios.create({
  baseURL: "/api",
  headers: { "Content-Type": "application/json" },
  withCredentials: true,
  timeout: 45000,
});

// Store CSRF token in memory (never in localStorage)
let csrfToken: string | null = null;
let csrfInitPromise: Promise<string | null> | null = null;

// Fetch CSRF token on app initialization (deduped across concurrent requests)
async function fetchCSRFToken(): Promise<string | null> {
  if (csrfInitPromise) return csrfInitPromise;
  csrfInitPromise = axios
    .get<{ csrfToken?: string }>("/api/auth/csrf-token", {
      withCredentials: true,
    })
    .then((response) => {
      csrfToken = response.data?.csrfToken || null;
      return csrfToken;
    })
    .catch((error) => {
      console.warn("Failed to fetch CSRF token:", error);
      return null;
    })
    .finally(() => {
      csrfInitPromise = null;
    });
  return csrfInitPromise;
}

// Initialize CSRF token on app start
if (typeof window !== "undefined") {
  void fetchCSRFToken();
}

// Attach CSRF + Idempotency Key for mutating requests.
// NOTE: No Authorization header injection — the HttpOnly session cookie is
// forwarded server-side by `/api/[...path]/route.ts`.
api.interceptors.request.use(async (config) => {
  if (typeof window !== "undefined") {
    if (["post", "put", "patch", "delete"].includes(config.method?.toLowerCase() || "")) {
      if (!csrfToken) {
        await fetchCSRFToken();
      }
      if (csrfToken) {
        config.headers["X-CSRF-Token"] = csrfToken;
      }
      if (!config.headers["X-Idempotency-Key"]) {
        config.headers["X-Idempotency-Key"] = `cb-web-${Date.now()}-${Math.random().toString(36).substring(2, 10)}`;
      }
    }
  }
  return config;
});

type RetryableConfig = AxiosRequestConfig & { _csrfRetried?: boolean };

// Handle 401 globally — session cookie expired; dispatch event to trigger logout.
// Handle 403 CSRF expiry — re-fetch token and retry the request once.
api.interceptors.response.use(
  (res) => {
    const rotated = res.headers?.["x-csrf-token"];
    if (typeof rotated === "string" && rotated.length > 0) {
      csrfToken = rotated;
    }
    return res;
  },
  (err) => {
    const responseCode = err.response?.data?.code;
    if (
      err.response?.status === 401 &&
      responseCode !== "SIGNATURE_MISMATCH" &&
      typeof window !== "undefined"
    ) {
      // If a critical action is in progress (e.g. MetaMask signing flow),
      // do NOT trigger the session-expired modal — let the caller handle it.
      const actionInProgress = sessionStorage.getItem("cb_action_in_progress");
      if (!actionInProgress) {
        if (!sessionStorage.getItem("session_expired_alert")) {
          sessionStorage.setItem("session_expired_alert", "true");
          setTimeout(() => {
            window.dispatchEvent(new CustomEvent("cb_session_expired"));
          }, 100);
        }
      }
    }

    const originalConfig = err.config as RetryableConfig | undefined;
    if (
      err.response?.status === 403 &&
      typeof err.response?.data?.error === "string" &&
      err.response.data.error.includes("CSRF") &&
      originalConfig &&
      !originalConfig._csrfRetried
    ) {
      originalConfig._csrfRetried = true;
      return fetchCSRFToken().then((freshCsrf) => {
        if (freshCsrf) {
          originalConfig.headers = {
            ...(originalConfig.headers || {}),
            "X-CSRF-Token": freshCsrf,
          };
          return api(originalConfig);
        }
        return Promise.reject(err);
      });
    }

    return Promise.reject(err);
  }
);

export default api;
