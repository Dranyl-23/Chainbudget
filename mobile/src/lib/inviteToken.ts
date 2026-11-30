/**
 * inviteToken.ts
 *
 * Holds the one-time invite token from a `chainbudget://invite?token=…` link
 * until the user registers. Kept in memory only: the token is single-use and
 * expires server-side, so a restart simply means the user taps the link again.
 */

const TOKEN_PATTERN = /^[a-f0-9]{64}$/;
const INVITE_LINK_PATTERN = /^chainbudget:\/\/invite\?(.*)$/i;

let pendingToken: string | null = null;
const listeners = new Set<() => void>();

export function parseInviteToken(url: string | null | undefined): string | null {
  if (!url) return null;
  const match = INVITE_LINK_PATTERN.exec(url.trim());
  if (!match) return null;
  const tokenParam = match[1]
    .split('&')
    .map((pair) => pair.split('='))
    .find(([key]) => key === 'token');
  const value = tokenParam?.[1] ?? '';
  return TOKEN_PATTERN.test(value) ? value : null;
}

export function setPendingInviteToken(token: string) {
  pendingToken = token;
  listeners.forEach((listener) => listener());
}

export function getPendingInviteToken(): string | null {
  return pendingToken;
}

export function clearPendingInviteToken() {
  pendingToken = null;
  listeners.forEach((listener) => listener());
}

export function subscribeInviteToken(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
