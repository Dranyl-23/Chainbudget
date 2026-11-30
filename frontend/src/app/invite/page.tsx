"use client";

import { useEffect, useState } from "react";

export default function InvitePage() {
  const [token, setToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const value = hash.get("token");
    setToken(value && /^[a-f0-9]{64}$/.test(value) ? value : null);
    window.history.replaceState(null, "", window.location.pathname);
  }, []);

  const appLink = token ? `chainbudget://invite?token=${token}` : null;

  const copyToken = async () => {
    if (!token) return;
    await navigator.clipboard.writeText(token);
    setCopied(true);
  };

  return (
    <main className="min-h-screen bg-zinc-950 flex items-center justify-center p-6">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-zinc-900 p-8 text-center">
        <p className="text-2xl font-extrabold text-fuchsia-400">ChainBudget</p>
        <h1 className="mt-6 text-xl font-bold text-white">You&apos;ve been invited</h1>

        {token ? (
          <>
            <p className="mt-3 text-sm text-white/60">
              Open the ChainBudget app to create your account. Use the same email address the invite was sent to.
            </p>
            <a
              href={appLink ?? "#"}
              className="mt-6 block rounded-xl bg-purple-600 px-6 py-3 font-semibold text-white hover:bg-purple-500"
            >
              Open in ChainBudget app
            </a>
            <p className="mt-6 text-xs text-white/40">
              Don&apos;t have the app yet? Install ChainBudget on your phone, then open this link again on that phone.
            </p>
            <button
              type="button"
              onClick={copyToken}
              className="mt-4 text-xs text-white/50 underline hover:text-white/80"
            >
              {copied ? "Invitation code copied" : "Copy invitation code instead"}
            </button>
          </>
        ) : (
          <p className="mt-3 text-sm text-white/60">
            This invitation link is incomplete or invalid. Ask your administrator to send a new invite.
          </p>
        )}
      </div>
    </main>
  );
}
