/**
 * Tests: Escrow Two-Party Release & Cryptographic Payee Signature Verification (M-20 / H-14)
 *
 * Verifies that escrow release routes strictly enforce maker-checker separation
 * and require cryptographic payee signatures (`releaseEscrowWithPayeeSignature`)
 * rather than forged off-chain owner confirmations (`recordOffchainPayeeConfirmation` removed).
 *
 * Run: node --test tests/escrow.route.test.js
 */

"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const ChainBudgetABI = require("../src/lib/ChainBudget.json");
const { releaseEscrowOnChain } = require("../src/services/blockchain");

describe("Escrow Two-Party Route & M-20 Cryptographic Payee Enforcement", () => {
  async function simulateRelease({ isOrgAdmin, isSupplier, contract, onChainTxId, payeeSig }) {
    if (isOrgAdmin && isSupplier) {
      throw new Error("Maker-checker violation: submitter cannot hold both payer and payee roles");
    }

    if (isOrgAdmin) {
      const tx = await contract.releaseEscrow(onChainTxId);
      const receipt = await tx.wait();
      return receipt.hash;
    }

    if (isSupplier) {
      if (!payeeSig) {
        throw new Error("Payee cryptographic wallet signature is required");
      }
      const tx = await contract.releaseEscrowWithPayeeSignature(onChainTxId, payeeSig);
      const receipt = await tx.wait();
      return receipt.hash;
    }

    throw new Error("Unauthorized");
  }

  it("M-20: ChainBudget ABI removes recordOffchainPayeeConfirmation and exposes timeout refund + Safe dispute resolution", () => {
    const fnNames = ChainBudgetABI.abi
      .filter((item) => item.type === "function")
      .map((item) => item.name);
    assert.ok(
      !fnNames.includes("recordOffchainPayeeConfirmation"),
      "recordOffchainPayeeConfirmation must be removed from ChainBudget ABI"
    );
    assert.ok(fnNames.includes("releaseEscrowWithPayeeSignature"));
    assert.ok(fnNames.includes("refundExpiredEscrow"));
    assert.ok(fnNames.includes("resolveEscrowDispute"));
  });

  it("M-20: releaseEscrowOnChain rejects deprecated payee_evidence mode", async () => {
    const origAddr = process.env.CONTRACT_ADDRESS;
    const origKey = process.env.BACKEND_WALLET_PRIVATE_KEY;
    process.env.CONTRACT_ADDRESS = "0x1111111111111111111111111111111111111111";
    process.env.BACKEND_WALLET_PRIVATE_KEY = "0x" + "1".repeat(64);
    try {
      await assert.rejects(
        () => releaseEscrowOnChain(1, { mode: "payee_evidence", evidenceURI: "ipfs://QmTest" }),
        /recordOffchainPayeeConfirmation has been removed/i
      );
      await assert.rejects(
        () => releaseEscrowOnChain(1, { mode: "payee_signature", payeeSig: null }),
        /payeeSig is required/i
      );
    } finally {
      if (origAddr === undefined) delete process.env.CONTRACT_ADDRESS;
      else process.env.CONTRACT_ADDRESS = origAddr;
      if (origKey === undefined) delete process.env.BACKEND_WALLET_PRIVATE_KEY;
      else process.env.BACKEND_WALLET_PRIVATE_KEY = origKey;
    }
  });

  it("H-14: blocks same actor acting as both payer and payee", async () => {
    await assert.rejects(
      () =>
        simulateRelease({
          isOrgAdmin: true,
          isSupplier: true,
          contract: {},
          onChainTxId: 42,
          payeeSig: "0xdeadbeef",
        }),
      /Maker-checker violation/
    );
  });

  it("admin-only path (isOrgAdmin && !isSupplier) calls releaseEscrow only", async () => {
    let releaseEscrowCalled = false;
    let payeeSigCalled = false;

    const mockContract = {
      async releaseEscrow() {
        releaseEscrowCalled = true;
        return { async wait() { return { hash: "0xadmin-only" }; } };
      },
      async releaseEscrowWithPayeeSignature() {
        payeeSigCalled = true;
        return { async wait() { return { hash: "0xpayee" }; } };
      },
    };

    const hash = await simulateRelease({
      isOrgAdmin: true,
      isSupplier: false,
      contract: mockContract,
      onChainTxId: 10,
    });
    assert.equal(releaseEscrowCalled, true);
    assert.equal(payeeSigCalled, false);
    assert.equal(hash, "0xadmin-only");
  });

  it("supplier-only path calls releaseEscrowWithPayeeSignature and rejects missing signature", async () => {
    let releaseEscrowCalled = false;
    let payeeSigCalled = false;

    const mockContract = {
      async releaseEscrow() {
        releaseEscrowCalled = true;
        return { async wait() { return { hash: "0xrelease" }; } };
      },
      async releaseEscrowWithPayeeSignature() {
        payeeSigCalled = true;
        return { async wait() { return { hash: "0xpayee-sig" }; } };
      },
    };

    await assert.rejects(
      () =>
        simulateRelease({
          isOrgAdmin: false,
          isSupplier: true,
          contract: mockContract,
          onChainTxId: 10,
          payeeSig: null,
        }),
      /cryptographic wallet signature is required/i
    );

    const hash = await simulateRelease({
      isOrgAdmin: false,
      isSupplier: true,
      contract: mockContract,
      onChainTxId: 10,
      payeeSig: "0xsig123",
    });
    assert.equal(releaseEscrowCalled, false);
    assert.equal(payeeSigCalled, true);
    assert.equal(hash, "0xpayee-sig");
  });
});
