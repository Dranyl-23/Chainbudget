import { io, ManagerOptions, Socket, SocketOptions } from "socket.io-client";
import api from "./api";
import { BACKEND_URL } from "./config";

/**
 * H-05 FIX: Authenticated Socket.IO client using short-lived, single-use tickets.
 *
 * Calls `POST /api/auth/socket-ticket` (authenticated via the HttpOnly `cb_session`
 * cookie through the same-origin proxy) on every connect and reconnect attempt.
 * The long-lived session JWT is NEVER exposed to browser JavaScript.
 */
export async function fetchSocketTicket(): Promise<string | null> {
  try {
    const res = await api.post<{ ticket?: string }>("/auth/socket-ticket");
    return typeof res.data?.ticket === "string" && res.data.ticket ? res.data.ticket : null;
  } catch {
    return null;
  }
}

export function createAuthenticatedSocket(
  options?: Partial<ManagerOptions & SocketOptions>
): Socket {
  return io(BACKEND_URL, {
    withCredentials: true,
    transports: ["websocket", "polling"],
    ...options,
    auth: (cb) => {
      void fetchSocketTicket()
        .then((ticket) => cb(ticket ? { ticket } : {}))
        .catch(() => cb({}));
    },
  });
}
