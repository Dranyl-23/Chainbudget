/**
 * wallet.ts
 *
 * HD wallet generation, key derivation, and signing using ethers.js v6.
 *
 * SECURITY CONTRACT:
 *  - The private key and mnemonic are NEVER sent to the backend.
 *  - They are generated locally using cryptographically secure entropy
 *    (react-native-get-random-values polyfills crypto.getRandomValues).
 *  - After generation they are immediately persisted to expo-secure-store
 *    (hardware-backed Keystore/Keychain) and cleared from JS memory ASAP.
 *  - The mnemonic is only read from SecureStore when the user explicitly
 *    requests it (backup screen) and is never stored in React state.
 *
 * Derivation:
 *   BIP-39 mnemonic (128-bit entropy → 12 words)
 *   BIP-44 path: m/44'/60'/0'/0/0  (Ethereum/Polygon compatible)
 */

import { ethers } from 'ethers';
import {
  buildApprovalTypedData,
  normalizeChecksumAddress,
  resolveVerifyingContract,
} from './eip712';
import {
  storePrivateKey,
  storeMnemonic,
  storeWalletAddress,
  getPrivateKey,
  getMnemonic,
  getWalletAddress,
  hasWallet,
  clearAll,
} from './secureStorage';
import { PINNED_CHAIN_ID, PROTOCOL_CONFIG } from '../config/contracts';

// BIP-44 derivation path for Ethereum / Polygon
const DERIVATION_PATH = "m/44'/60'/0'/0/0";

export type GeneratedWallet = {
  address: string;
  publicKey: string;
  registrationTimestamp?: number;
  registrationSignature?: string;
  // NOTE: privateKey and mnemonic are NOT returned here — they go straight to SecureStore
};

/**
 * generateAndStoreWallet
 *
 * Creates a new BIP-39/44 HD wallet from fresh entropy, persists the private
 * key + mnemonic to hardware-backed secure storage, and returns only the
 * public-facing values (address + publicKey + registration proof signature).
 *
 * Call this once during user registration.
 */
export async function generateAndStoreWallet(): Promise<GeneratedWallet> {
  // 1. Generate 128-bit (12-word) BIP-39 mnemonic using secure entropy.
  //    react-native-get-random-values must be imported in the app entry point
  //    (App.tsx already does `import 'react-native-get-random-values'`).
  const mnemonic = ethers.Mnemonic.entropyToPhrase(ethers.randomBytes(16));

  // 2. Derive HD wallet from BIP-44 path
  const hdWallet = ethers.HDNodeWallet.fromPhrase(mnemonic, undefined, DERIVATION_PATH);

  // 3. Sign a one-time registration proof (C-01) while wallet is in memory, avoiding a third biometric prompt
  const registrationTimestamp = Date.now();
  const registrationMessage = `ChainBudget Register: ${hdWallet.address.toLowerCase()}:${registrationTimestamp}`;
  const registrationSignature = await hdWallet.signMessage(registrationMessage);

  // 4. Persist sensitive material to hardware-backed storage BEFORE returning.
  //    IMPORTANT: Store sequentially, NOT with Promise.all — Android's BiometricPrompt
  //    only allows one authentication at a time. Concurrent prompts cause
  //    "Authentication is already in progress" rejection on physical devices.
  //    Persist privateKey & mnemonic first and commit walletAddress last so a
  //    failed/canceled prompt never leaves an orphan address without keys.
  try {
    await storePrivateKey(hdWallet.privateKey);      // biometric prompt #1 (when strong biometrics enrolled)
    await storeMnemonic(mnemonic);                   // biometric prompt #2 (when strong biometrics enrolled)
    await storeWalletAddress(hdWallet.address);      // non-gated commit marker
  } catch (err) {
    await clearAll().catch(() => {});
    throw err;
  }

  // 5. Return only public values — private key + mnemonic NEVER leave this function
  return {
    address: hdWallet.address,
    publicKey: hdWallet.publicKey,
    registrationTimestamp,
    registrationSignature,
  };
}

/**
 * restoreWalletFromPhrase
 *
 * Derives a wallet from an existing 12-word mnemonic (device restore flow).
 * M-23: Refuses to silently overwrite an existing wallet unless `overwriteExisting` is true.
 * Re-stores the derived keys in SecureStore sequentially.
 */
export async function restoreWalletFromPhrase(
  phrase: string,
  options: { overwriteExisting?: boolean } = {}
): Promise<GeneratedWallet> {
  // Validate mnemonic before deriving
  if (!ethers.Mnemonic.isValidMnemonic(phrase.trim())) {
    throw new Error('Invalid recovery phrase. Please check all 12 words and try again.');
  }

  const hdWallet = ethers.HDNodeWallet.fromPhrase(phrase.trim(), undefined, DERIVATION_PATH);

  const existingAddr = await getWalletAddress();
  const walletExists = await hasWallet();
  if (
    walletExists &&
    existingAddr &&
    existingAddr.toLowerCase() !== hdWallet.address.toLowerCase() &&
    !options.overwriteExisting
  ) {
    throw new Error(
      'An existing wallet is already stored on this device. Confirm overwrite before replacing it.'
    );
  }

  // Store sequentially to prevent concurrent BiometricPrompt rejection on Android.
  // Commit walletAddress last so a failed/canceled prompt doesn't corrupt the stored address.
  await storePrivateKey(hdWallet.privateKey);  // auth-gated (when strong biometrics enrolled)
  await storeMnemonic(phrase.trim());         // auth-gated (when strong biometrics enrolled)
  await storeWalletAddress(hdWallet.address); // non-gated commit marker

  return {
    address: hdWallet.address,
    publicKey: hdWallet.publicKey,
  };
}

/**
 * signLoginChallenge
 *
 * Signs a backend-issued nonce string using the device's stored private key.
 * This is the ECDSA personal_sign (EIP-191 prefixed) used for authentication.
 *
 * On real devices this will trigger the biometric prompt via SecureStore.
 *
 * Returns the hex signature string.
 */
export async function signLoginChallenge(nonce: string): Promise<string> {
  const privateKey = await getPrivateKey();
  if (!privateKey) {
    throw new Error('No wallet found on this device. Please register or restore your wallet.');
  }

  const wallet = new ethers.Wallet(privateKey);
  const signature = await wallet.signMessage(nonce);
  return signature;
}

/**
 * signApprovalAction
 *
 * Signs an EIP-712 typed data approval message (used in ApprovalsScreen).
 * This replaces the insecure /api/auth/keys API call.
 *
 * Returns the hex signature string.
 */
export async function signApprovalAction(
  txId: string,
  action: 'approved' | 'rejected',
  amount: string,
  description: string,
  to: string,
  amountWei: string,
  deadline: number,
  verifyingContract?: string | null,
  chainId?: number
): Promise<string> {
  const privateKey = await getPrivateKey();
  if (!privateKey) {
    throw new Error('No wallet found on this device. Please restore your wallet.');
  }

  const wallet = new ethers.Wallet(privateKey);

  // H-01 / H-02 / M-14 / M-15: Build canonical EIP-712 domain & message matching ChainBudgetTreasury.sol
  const resolvedContract = resolveVerifyingContract(verifyingContract);
  const { domain, types, message } = buildApprovalTypedData({
    chainId,
    verifyingContract: resolvedContract,
    action,
    txId: String(txId),
    amount: String(amount),
    amountWei: String(amountWei),
    description: String(description || ''),
    to,
    deadline,
  });

  const signature = await wallet.signTypedData(domain, types, message);
  return signature;
}

/**
 * computeEscrowReleaseDigest
 *
 * H-21: Computes the exact EIP-191 digest verified by ChainBudget.sol's
 * `releaseEscrowWithPayeeSignature` using build-pinned contract address and chainId.
 */
export function computeEscrowReleaseDigest(
  onChainTxId: number | string | bigint,
  amountWei: bigint | string | number,
  supplierAddress: string,
  contractAddress: string = PROTOCOL_CONFIG.contracts.masterTreasury,
  chainId: number | bigint = PINNED_CHAIN_ID
): {
  digest: string;
  contractAddress: string;
  chainId: number;
  onChainTxId: string;
  amountWei: string;
  supplierAddress: string;
} {
  const normalizedContract = normalizeChecksumAddress(contractAddress, 'contractAddress');
  const normalizedSupplier = normalizeChecksumAddress(supplierAddress, 'supplierAddress');
  const parsedChainId = Number(chainId);
  if (!Number.isSafeInteger(parsedChainId) || parsedChainId <= 0) {
    throw new Error('Valid positive integer chainId is required for escrow release.');
  }

  const parsedTxId = BigInt(onChainTxId);
  if (parsedTxId <= BigInt(0)) {
    throw new Error('Valid positive onChainTxId is required for escrow release.');
  }

  const parsedAmount = BigInt(amountWei);
  if (parsedAmount <= BigInt(0)) {
    throw new Error('Valid positive amount is required for escrow release.');
  }

  const digest = ethers.solidityPackedKeccak256(
    ['address', 'uint256', 'uint256', 'uint256', 'address', 'string'],
    [
      normalizedContract,
      BigInt(parsedChainId),
      parsedTxId,
      parsedAmount,
      normalizedSupplier,
      'ESCROW_RELEASE',
    ]
  );

  return {
    digest,
    contractAddress: normalizedContract,
    chainId: parsedChainId,
    onChainTxId: parsedTxId.toString(),
    amountWei: parsedAmount.toString(),
    supplierAddress: normalizedSupplier,
  };
}

/**
 * signEscrowRelease
 *
 * Cryptographically signs an EIP-191 escrow release authorization message
 * using build-pinned contract address & chainId (H-21) and device SecureStore key.
 */
export async function signEscrowRelease(
  contractAddress: string = PROTOCOL_CONFIG.contracts.masterTreasury,
  chainId: number | bigint = PINNED_CHAIN_ID,
  onChainTxId: number | string | bigint = 0,
  amountWei: bigint | string | number = 0,
  supplierAddress: string = ''
): Promise<string> {
  const { digest } = computeEscrowReleaseDigest(
    onChainTxId,
    amountWei,
    supplierAddress,
    contractAddress,
    chainId
  );

  const privateKey = await getPrivateKey();
  if (!privateKey) {
    throw new Error('No wallet found on this device. Please restore your wallet.');
  }

  const wallet = new ethers.Wallet(privateKey);
  const signature = await wallet.signMessage(ethers.getBytes(digest));
  return signature;
}

/**
 * getStoredWalletAddress
 *
 * Returns the locally stored wallet address without biometric prompt.
 * Used for display purposes and for making nonce requests.
 */
export async function getStoredWalletAddress(): Promise<string | null> {
  return getWalletAddress();
}

/**
 * validateMnemonic
 *
 * Checks if a user-entered phrase is a valid BIP-39 mnemonic.
 * Safe to call without triggering SecureStore.
 */
export function validateMnemonic(phrase: string): boolean {
  return ethers.Mnemonic.isValidMnemonic(phrase.trim());
}
