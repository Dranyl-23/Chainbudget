import { ethers } from "ethers";
import api from "./api";
import type { User } from "@/context/AuthContext";
import {
  EXPLORER_BASE_URL,
  PRIMARY_RPC_URL,
  TARGET_CHAIN_ID_HEX,
  TARGET_CHAIN_NAME,
} from "./config";
import { clearAllCbStorage } from "./cache";

export interface WalletState {
  address: string;
  chainId: number;
  isConnected: boolean;
}

export type InjectedProvider = NonNullable<Window["ethereum"]>;

export interface Eip1193RpcError extends Error {
  code: number;
  data?: unknown;
}

interface ApiErrorResponse {
  response?: {
    data?:
      | string
      | {
          error?: string;
          message?: string;
        };
  };
  message?: string;
}

function getInjectedEthereumProvider(): InjectedProvider | null {
  if (typeof window === "undefined" || !window.ethereum) return null;
  const ethereumProvider = window.ethereum;
  if (ethereumProvider.providers?.length) {
    return ethereumProvider.providers.find((p: InjectedProvider) => p.isMetaMask) || ethereumProvider;
  }
  return ethereumProvider;
}

export function getProvider(): ethers.BrowserProvider | null {
  const injectedProvider = getInjectedEthereumProvider();
  if (!injectedProvider) return null;
  return new ethers.BrowserProvider(injectedProvider as ethers.Eip1193Provider);
}

export function isMetaMaskInstalled(): boolean {
  return typeof window !== "undefined" && Boolean(getInjectedEthereumProvider());
}

export async function connectWallet(): Promise<WalletState> {
  const provider = getProvider();
  if (!provider) throw new Error("MetaMask is not installed");

  await provider.send("eth_requestAccounts", []);
  const signer = await provider.getSigner();
  const address = await signer.getAddress();
  const network = await provider.getNetwork();

  return {
    address: address.toLowerCase(),
    chainId: Number(network.chainId),
    isConnected: true,
  };
}

export async function switchToAmoy(): Promise<void> {
  const ethereumProvider = getInjectedEthereumProvider();
  if (!ethereumProvider) throw new Error("MetaMask not installed");

  try {
    await ethereumProvider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: TARGET_CHAIN_ID_HEX }],
    });
  } catch (switchError: unknown) {
    const rpcError = switchError as Eip1193RpcError;
    if (rpcError.code === 4902) {
      await ethereumProvider.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: TARGET_CHAIN_ID_HEX,
            chainName: TARGET_CHAIN_NAME,
            nativeCurrency: { name: "POL", symbol: "POL", decimals: 18 },
            rpcUrls: [PRIMARY_RPC_URL],
            blockExplorerUrls: [`${EXPLORER_BASE_URL}/`],
          },
        ],
      });
    } else {
      throw switchError;
    }
  }
}

function isUnauthorizedAccountError(err: unknown): boolean {
  const rpcErr = err as Eip1193RpcError | null | undefined;
  const msg = String(rpcErr?.message || err || "").toLowerCase();
  return (
    rpcErr?.code === 4100 ||
    msg.includes("has not been authorized") ||
    msg.includes("not authorized")
  );
}

async function requestAuthorizedAccount(
  ethereumProvider: InjectedProvider,
  forcePermissionsPrompt = false
): Promise<string> {
  try {
    if (forcePermissionsPrompt) {
      try {
        await ethereumProvider.request({
          method: "wallet_requestPermissions",
          params: [{ eth_accounts: {} }],
        });
      } catch (permErr: unknown) {
        const rpcPermErr = permErr as Eip1193RpcError;
        if (rpcPermErr?.code === 4001) {
          throw new Error("User rejected the request to authorize MetaMask");
        }
        // Fallback to eth_requestAccounts if wallet doesn't support wallet_requestPermissions
      }
    }

    const accounts = (await ethereumProvider.request({
      method: "eth_requestAccounts",
    })) as string[];

    if (!accounts || accounts.length === 0) {
      throw new Error("No accounts found. Please unlock MetaMask.");
    }
    return accounts[0];
  } catch (accountError: unknown) {
    const rpcErr = accountError as Eip1193RpcError;
    if (rpcErr?.code === 4001) {
      throw new Error("User rejected the request to connect MetaMask");
    }
    if (accountError instanceof Error && accountError.message.startsWith("User rejected")) {
      throw accountError;
    }
    throw new Error(
      `Failed to request accounts: ${rpcErr?.message || String(accountError)}`
    );
  }
}

async function fetchAuthNonce(walletAddress: string): Promise<string> {
  try {
    const nonceRes = await api.get<{ nonce: string }>(
      `/auth/nonce/${encodeURIComponent(walletAddress)}`
    );
    return nonceRes.data.nonce;
  } catch (nonceError: unknown) {
    const apiErr = nonceError as ApiErrorResponse;
    const rawData = apiErr.response?.data;
    const serverMsg =
      typeof rawData === "string"
        ? rawData
        : rawData?.error || rawData?.message;
    throw new Error(
      `Failed to get nonce: ${serverMsg || apiErr.message || String(nonceError)}`
    );
  }
}

export async function linkWallet(): Promise<{ user: User }> {
  if (typeof window === "undefined") {
    throw new Error("MetaMask is not installed");
  }

  try {
    const ethereumProvider = getInjectedEthereumProvider();
    if (!ethereumProvider) throw new Error("MetaMask is not installed");

    // ── Step 1: Request initial account access ──────────────────────────────
    await requestAuthorizedAccount(ethereumProvider);

    // ── Step 2: Switch to Polygon Amoy BEFORE confirming account & signing ──
    try {
      await switchToAmoy();
    } catch (networkError: unknown) {
      const err = networkError as Error;
      throw new Error(
        `Failed to switch to Polygon Amoy: ${err.message || String(networkError)}`
      );
    }

    // Re-confirm authorized account on Polygon Amoy (newer MetaMask multi-chain
    // permissions can drop/re-scope account authorization across network switches)
    let confirmedAccounts = (await ethereumProvider.request({
      method: "eth_accounts",
    })) as string[];

    if (!confirmedAccounts || confirmedAccounts.length === 0) {
      const freshAccount = await requestAuthorizedAccount(ethereumProvider);
      confirmedAccounts = [freshAccount];
    }

    let activeAccount = confirmedAccounts[0];
    let walletAddress = activeAccount.toLowerCase();

    // ── Step 3: Get nonce from backend ───────────────────────────────────────
    let nonce = await fetchAuthNonce(walletAddress);

    // ── Step 4: Sign with personal_sign (with automatic 4100 re-auth retry) ─
    let signature: string;
    const signNonceWithAccount = async (nonceText: string, account: string) => {
      const messageHex = ethers.hexlify(ethers.toUtf8Bytes(nonceText));
      return (await ethereumProvider.request({
        method: "personal_sign",
        params: [messageHex, account],
      })) as string;
    };

    try {
      signature = await signNonceWithAccount(nonce, activeAccount);
    } catch (signError: unknown) {
      const rpcErr = signError as Eip1193RpcError;
      if (rpcErr?.code === 4001) {
        throw new Error("User rejected the signature request");
      }

      if (isUnauthorizedAccountError(signError)) {
        // Re-prompt explicit MetaMask account permission and retry once cleanly
        const reauthorizedAccount = await requestAuthorizedAccount(ethereumProvider, true);
        const reauthorizedLower = reauthorizedAccount.toLowerCase();
        if (reauthorizedLower !== walletAddress) {
          activeAccount = reauthorizedAccount;
          walletAddress = reauthorizedLower;
          nonce = await fetchAuthNonce(walletAddress);
        } else {
          activeAccount = reauthorizedAccount;
        }

        try {
          signature = await signNonceWithAccount(nonce, activeAccount);
        } catch (retryErr: unknown) {
          const retryRpc = retryErr as Eip1193RpcError;
          if (retryRpc?.code === 4001) {
            throw new Error("User rejected the signature request");
          }
          if (isUnauthorizedAccountError(retryErr)) {
            throw new Error(
              "MetaMask did not authorize this account. Open MetaMask, connect your active account to this site on Polygon Amoy, and try again."
            );
          }
          throw new Error(
            `Failed to sign message: ${retryRpc?.message || String(retryErr)}`
          );
        }
      } else {
        throw new Error(
          `Failed to sign message: ${rpcErr?.message || String(signError)}`
        );
      }
    }

    // ── Step 5: Verify and Link with backend ──────────────────────────────────
    let linkRes;
    try {
      linkRes = await api.post<{ user: User }>("/auth/link-wallet", { walletAddress, signature });
    } catch (verifyError: unknown) {
      const apiErr = verifyError as ApiErrorResponse;
      const rawData = apiErr.response?.data;
      const serverMsg =
        typeof rawData === "string"
          ? rawData
          : rawData?.error || rawData?.message;
      throw new Error(
        `Linking failed: ${serverMsg || apiErr.message || String(verifyError)}`
      );
    }

    const { user } = linkRes.data;

    return { user };
  } catch (error: unknown) {
    console.error("Wallet login error:", error);
    throw error;
  }
}

/**
 * getStoredUser
 *
 * CRIT-2: User state is no longer stored in localStorage. This function now
 * always returns null — session restoration is handled by GET /api/auth/session
 * (the Next.js HttpOnly cookie route) in AuthContext.
 *
 * @deprecated Use AuthContext.user instead.
 */
export function getStoredUser(): null {
  return null;
}

/**
 * clearSession
 *
 * CRIT-2: Clears local state. The HttpOnly session cookie is cleared by calling
 * DELETE /api/auth/session from AuthContext.logout().
 */
export function clearSession(): void {
  // M-29: Sweep every cb_* key from both localStorage and sessionStorage.
  // The HttpOnly session cookie is cleared server-side via DELETE /api/auth/session.
  clearAllCbStorage();
}