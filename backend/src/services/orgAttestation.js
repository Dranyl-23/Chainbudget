"use strict";

/**
 * orgAttestation.js — Phase 4 On-Chain Organization Verification Attestation Service
 *
 * Bridges approved OrgApplication / Organization records to the OrgRegistry smart contract
 * on Polygon Amoy. Only the deterministic orgKey (keccak256(bytes(orgId))), salted
 * dossierHash, and numeric tier (1 = standard, 2 = light) are stored on-chain.
 */

const { ethers } = require("ethers");
const OrgRegistryABI = require("../lib/OrgRegistry.json");
const OrgApplication = require("../models/OrgApplication");
const Organization = require("../models/Organization");
const {
  getRelayerWallet,
  sendManagedTransaction,
  withTimeout,
} = require("./signer");

function getOrgRegistryAddress() {
  if (process.env.NODE_ENV === "test") return null;
  const registryAddress = process.env.ORG_REGISTRY_CONTRACT_ADDRESS;
  if (!registryAddress || !ethers.isAddress(registryAddress)) {
    return null;
  }
  return ethers.getAddress(registryAddress);
}

/**
 * Deterministic 32-byte key for an organization ID string: keccak256(utf8Bytes(orgId))
 */
function computeOrgKey(orgId) {
  const clean = String(orgId || "").trim();
  if (!clean) throw new Error("orgId is required to compute orgKey");
  return ethers.keccak256(ethers.toUtf8Bytes(clean));
}

/**
 * Maps string tier ("standard" | "light") to uint8 contract constant (1 | 2)
 */
function tierToUint8(tier) {
  return tier === "light" ? 2 : 1;
}

/**
 * Calls OrgRegistry.attestOrganization(orgKey, dossierHash, tier) on-chain.
 */
async function attestOrgOnChain({ orgId, dossierHash, tier }, contractOverride = null) {
  const orgKey = computeOrgKey(orgId);
  const tierNum = tierToUint8(tier);

  if (!dossierHash || !/^0x[0-9a-fA-F]{64}$/.test(String(dossierHash))) {
    throw new Error("Invalid dossierHash: expected 0x-prefixed 32-byte hex digest");
  }

  if (contractOverride) {
    const tx = await contractOverride.attestOrganization(orgKey, dossierHash, tierNum);
    const receipt = await withTimeout(
      tx.wait(),
      60000,
      "OrgRegistry transaction timeout (60s)"
    );
    if (!receipt || !receipt.hash) {
      throw new Error("OrgRegistry receipt missing transaction hash");
    }
    return {
      skipped: false,
      txHash: receipt.hash,
      orgKey,
      dossierHash,
      tier: tierNum,
    };
  }

  const registryAddress = getOrgRegistryAddress();
  if (!registryAddress || !getRelayerWallet()) {
    return {
      skipped: true,
      reason: "OrgRegistry not configured (ORG_REGISTRY_CONTRACT_ADDRESS missing)",
      orgKey,
      dossierHash,
      tier: tierNum,
    };
  }

  const { receipt } = await sendManagedTransaction(
    async ({ wallet, nonce }) => {
      const contract = new ethers.Contract(registryAddress, OrgRegistryABI.abi, wallet);
      return contract.attestOrganization(orgKey, dossierHash, tierNum, { nonce });
    },
    {
      waitForReceipt: true,
      timeoutMs: 60000,
      timeoutLabel: "OrgRegistry transaction timeout (60s)",
    }
  );

  if (!receipt || !receipt.hash) {
    throw new Error("OrgRegistry receipt missing transaction hash");
  }

  return {
    skipped: false,
    txHash: receipt.hash,
    orgKey,
    dossierHash,
    tier: tierNum,
  };
}

/**
 * Calls OrgRegistry.revokeAttestation(orgKey, reasonCode) on-chain.
 */
async function revokeOrgOnChain({ orgId, reasonCode }, contractOverride = null) {
  const orgKey = computeOrgKey(orgId);
  const cleanReason = String(reasonCode || "REVOKED").slice(0, 64);

  if (contractOverride) {
    const tx = await contractOverride.revokeAttestation(orgKey, cleanReason);
    const receipt = await withTimeout(
      tx.wait(),
      60000,
      "OrgRegistry revoke timeout (60s)"
    );
    return {
      skipped: false,
      txHash: receipt && receipt.hash ? receipt.hash : null,
      orgKey,
    };
  }

  const registryAddress = getOrgRegistryAddress();
  if (!registryAddress || !getRelayerWallet()) {
    return {
      skipped: true,
      reason: "OrgRegistry not configured",
      orgKey,
    };
  }

  const { receipt } = await sendManagedTransaction(
    async ({ wallet, nonce }) => {
      const contract = new ethers.Contract(registryAddress, OrgRegistryABI.abi, wallet);
      return contract.revokeAttestation(orgKey, cleanReason, { nonce });
    },
    {
      waitForReceipt: true,
      timeoutMs: 60000,
      timeoutLabel: "OrgRegistry revoke timeout (60s)",
    }
  );

  return {
    skipped: false,
    txHash: receipt && receipt.hash ? receipt.hash : null,
    orgKey,
  };
}

/**
 * Anchors a single approved application + organization pair and updates MongoDB state.
 */
async function anchorApplicationAttestation(appDoc, orgDoc, options = {}) {
  const { contractOverride = null, io = null } = options;

  const app =
    typeof appDoc === "string" ? await OrgApplication.findById(appDoc) : appDoc;
  if (!app) return { status: "not_found" };

  const org =
    orgDoc ||
    (app.organization ? await Organization.findById(app.organization) : null);
  if (!org) return { status: "org_not_found" };

  const tier =
    (org.verification && org.verification.tier) ||
    (app.basics && (app.basics.type === "family" || app.basics.type === "fundraising")
      ? "light"
      : "standard");

  try {
    const res = await attestOrgOnChain(
      {
        orgId: String(org._id),
        dossierHash: app.dossierHash,
        tier: (org.verification && org.verification.tier) || tier,
      },
      contractOverride
    );

    if (res.skipped) {
      return { status: "skipped", reason: res.reason };
    }

    const now = new Date();
    app.anchor = {
      status: "anchored",
      txHash: res.txHash,
      anchoredAt: now,
      attempts: ((app.anchor && app.anchor.attempts) || 0) + 1,
      lastError: undefined,
    };
    await app.save();

    org.verification = {
      ...(org.verification ? org.verification.toObject?.() || org.verification : {}),
      attestationTxHash: res.txHash,
    };
    await org.save();

    if (io && app.applicant) {
      const applicantId = String(app.applicant._id || app.applicant);
      io.to(`user:${applicantId}`).emit("org_verification_updated", {
        applicationId: String(app._id),
        organizationId: String(org._id),
        status: app.status,
        attestationTxHash: res.txHash,
      });
    }

    return {
      status: "anchored",
      txHash: res.txHash,
      orgKey: res.orgKey,
    };
  } catch (err) {
    const attempts = ((app.anchor && app.anchor.attempts) || 0) + 1;
    app.anchor = {
      status: attempts >= 5 ? "failed" : "pending",
      txHash: app.anchor && app.anchor.txHash,
      anchoredAt: app.anchor && app.anchor.anchoredAt,
      attempts,
      lastError: String(err.message || err).slice(0, 500),
    };
    await app.save();

    return {
      status: app.anchor.status,
      error: err.message,
      attempts,
    };
  }
}

/**
 * Fire-and-forget helper triggered right after admin approval.
 */
function triggerAsyncOrgAttestation(app, org, io = null, contractOverride = null) {
  setImmediate(async () => {
    try {
      await anchorApplicationAttestation(app, org, { io, contractOverride });
    } catch (err) {
      console.warn("[orgAttestation] Async attestation error:", err.message);
    }
  });
}

/**
 * Reconciles approved applications whose on-chain anchor is still pending.
 * Called periodically by blockchainSyncWorker.
 */
async function reconcilePendingOrgAttestations(options = {}) {
  const { io = null, contractOverride = null, limit = 10 } = options;

  const pendingApps = await OrgApplication.find({
    status: "approved",
    "anchor.status": "pending",
    "anchor.attempts": { $lt: 5 },
  })
    .sort({ updatedAt: 1 })
    .limit(limit);

  let anchored = 0;
  let skipped = 0;
  let failed = 0;

  for (const app of pendingApps) {
    if (!app.organization || !app.dossierHash) {
      skipped++;
      continue;
    }
    const org = await Organization.findById(app.organization);
    if (!org) {
      skipped++;
      continue;
    }
    const res = await anchorApplicationAttestation(app, org, { io, contractOverride });
    if (res.status === "anchored") anchored++;
    else if (res.status === "skipped") skipped++;
    else failed++;
  }

  return {
    processed: pendingApps.length,
    anchored,
    skipped,
    failed,
  };
}

/**
 * Fire-and-forget asynchronous on-chain revocation triggered after SuperAdmin revokes an org.
 */
function triggerAsyncOrgRevocation(org, reason, io) {
  setImmediate(async () => {
    try {
      if (!org || !org._id) return;
      const res = await revokeOrgOnChain({
        orgId: String(org._id),
        reason: reason || "Revoked by SuperAdmin",
      });
      if (!res.skipped && res.txHash) {
        await Organization.findByIdAndUpdate(org._id, {
          $set: { "verification.revocationTxHash": res.txHash },
        }).catch(() => {});
        if (io) {
          io.to(`org:${String(org._id)}`).emit("org_verification_updated", {
            organizationId: String(org._id),
            status: "revoked",
            revocationTxHash: res.txHash,
          });
        }
      }
    } catch (err) {
      console.error("[OrgAttestation] Async on-chain revocation failed:", err.message);
    }
  });
}

module.exports = {
  computeOrgKey,
  tierToUint8,
  attestOrgOnChain,
  revokeOrgOnChain,
  anchorApplicationAttestation,
  triggerAsyncOrgAttestation,
  triggerAsyncOrgRevocation,
  reconcilePendingOrgAttestations,
};
