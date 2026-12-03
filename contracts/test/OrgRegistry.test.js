import { expect } from "chai";
import hardhat from "hardhat";
const { ethers } = hardhat;

describe("OrgRegistry Smart Contract", function () {
  let registry;
  let owner, relayer, newOwner, attacker;

  const sampleOrgId = "6650a1b2c3d4e5f601234567";
  const sampleOrgKey = ethers.keccak256(ethers.toUtf8Bytes(sampleOrgId));
  const sampleDossierHash = ethers.keccak256(
    ethers.toUtf8Bytes('salt123|{"id":"app1","type":"student_org"}')
  );

  beforeEach(async function () {
    [owner, relayer, newOwner, attacker] = await ethers.getSigners();
    const OrgRegistry = await ethers.getContractFactory("OrgRegistry");
    registry = await OrgRegistry.deploy(owner.address, relayer.address);
    await registry.waitForDeployment();
  });

  describe("Ownership, Relayer & Pause Controls (D-2 / M-18)", function () {
    it("sets the initial owner and relayer and enforces Ownable2Step transfer", async function () {
      expect(await registry.owner()).to.equal(owner.address);
      expect(await registry.relayer()).to.equal(relayer.address);

      await registry.transferOwnership(newOwner.address);
      expect(await registry.pendingOwner()).to.equal(newOwner.address);

      await expect(
        registry.connect(attacker).acceptOwnership()
      ).to.be.revertedWithCustomError(registry, "OwnableUnauthorizedAccount");

      await registry.connect(newOwner).acceptOwnership();
      expect(await registry.owner()).to.equal(newOwner.address);
    });

    it("blocks attestOrganization while paused, but ALLOWS revokeAttestation while paused (M-18)", async function () {
      // Attest first while unpaused (via relayer!)
      await registry.connect(relayer).attestOrganization(sampleOrgKey, sampleDossierHash, 1);
      expect(await registry.isVerified(sampleOrgKey)).to.equal(true);

      await registry.pause();
      expect(await registry.paused()).to.equal(true);

      const secondKey = ethers.keccak256(ethers.toUtf8Bytes("org-2"));
      await expect(
        registry.connect(relayer).attestOrganization(secondKey, sampleDossierHash, 1)
      ).to.be.revertedWithCustomError(registry, "EnforcedPause");

      // M-18: Revocations remain callable during pause so fraudulent orgs can always be revoked
      await expect(registry.connect(relayer).revokeAttestation(sampleOrgKey, "EMERGENCY_FRAUD"))
        .to.emit(registry, "OrganizationRevoked");
      expect(await registry.isVerified(sampleOrgKey)).to.equal(false);

      await registry.unpause();
      expect(await registry.paused()).to.equal(false);
    });
  });

  describe("Attestation & Revocation Lifecycle", function () {
    it("computes the exact keccak256 orgKey from an orgId string", async function () {
      expect(await registry.computeOrgKey(sampleOrgId)).to.equal(sampleOrgKey);
    });

    it("attests a standard-tier organization via relayer and marks it verified", async function () {
      expect(await registry.isVerified(sampleOrgKey)).to.equal(false);

      await expect(registry.connect(relayer).attestOrganization(sampleOrgKey, sampleDossierHash, 1))
        .to.emit(registry, "OrganizationVerified");

      expect(await registry.isVerified(sampleOrgKey)).to.equal(true);

      const [dossierHash, tier, verifiedAt, revokedAt, revoked] =
        await registry.getAttestation(sampleOrgKey);
      expect(dossierHash).to.equal(sampleDossierHash);
      expect(Number(tier)).to.equal(1);
      expect(Number(verifiedAt)).to.be.greaterThan(0);
      expect(Number(revokedAt)).to.equal(0);
      expect(revoked).to.equal(false);
    });

    it("rejects unauthorized callers and invalid inputs", async function () {
      await expect(
        registry.connect(attacker).attestOrganization(sampleOrgKey, sampleDossierHash, 1)
      ).to.be.revertedWithCustomError(registry, "UnauthorizedRelayerOrOwner");

      await expect(
        registry.attestOrganization(ethers.ZeroHash, sampleDossierHash, 1)
      ).to.be.revertedWithCustomError(registry, "InvalidOrgKey");

      await expect(
        registry.attestOrganization(sampleOrgKey, ethers.ZeroHash, 1)
      ).to.be.revertedWithCustomError(registry, "InvalidDossierHash");

      await expect(
        registry.attestOrganization(sampleOrgKey, sampleDossierHash, 3)
      ).to.be.revertedWithCustomError(registry, "InvalidTier");
    });

    it("revokes an active attestation and blocks double revocation", async function () {
      await expect(
        registry.revokeAttestation(sampleOrgKey, "POLICY_VIOLATION")
      ).to.be.revertedWithCustomError(registry, "OrganizationNotAttested");

      await registry.connect(relayer).attestOrganization(sampleOrgKey, sampleDossierHash, 2);
      expect(await registry.isVerified(sampleOrgKey)).to.equal(true);

      await expect(registry.connect(relayer).revokeAttestation(sampleOrgKey, "EXPIRED_CREDENTIALS"))
        .to.emit(registry, "OrganizationRevoked");

      expect(await registry.isVerified(sampleOrgKey)).to.equal(false);

      const [, , , revokedAt, revoked] = await registry.getAttestation(sampleOrgKey);
      expect(revoked).to.equal(true);
      expect(Number(revokedAt)).to.be.greaterThan(0);

      await expect(
        registry.revokeAttestation(sampleOrgKey, "DUPLICATE")
      ).to.be.revertedWithCustomError(registry, "AttestationAlreadyRevoked");
    });

    it("reverts attestOrganization when an organization is already revoked (H-19)", async function () {
      await registry.connect(relayer).attestOrganization(sampleOrgKey, sampleDossierHash, 1);
      await registry.connect(relayer).revokeAttestation(sampleOrgKey, "POLICY_VIOLATION");
      expect(await registry.isVerified(sampleOrgKey)).to.equal(false);

      const newDossierHash = ethers.keccak256(ethers.toUtf8Bytes("renewed-dossier-v2"));
      await expect(
        registry.connect(relayer).attestOrganization(sampleOrgKey, newDossierHash, 1)
      ).to.be.revertedWithCustomError(registry, "AttestationRevoked");

      expect(await registry.isVerified(sampleOrgKey)).to.equal(false);
      const [dossierHash, , , revokedAt, revoked] = await registry.getAttestation(sampleOrgKey);
      expect(dossierHash).to.equal(sampleDossierHash);
      expect(Number(revokedAt)).to.be.greaterThan(0);
      expect(revoked).to.equal(true);
    });

    it("requires explicit owner-only reinstateAttestation to un-revoke an organization (H-19 / D-2)", async function () {
      await registry.connect(relayer).attestOrganization(sampleOrgKey, sampleDossierHash, 1);
      const newDossierHash = ethers.keccak256(ethers.toUtf8Bytes("renewed-dossier-v2"));

      await expect(
        registry.reinstateAttestation(sampleOrgKey, newDossierHash, 1, "RENEWED")
      ).to.be.revertedWithCustomError(registry, "AttestationNotRevoked");

      await registry.connect(relayer).revokeAttestation(sampleOrgKey, "RENEWAL_REQUIRED");
      expect(await registry.isVerified(sampleOrgKey)).to.equal(false);

      // Neither attacker nor relayer can reinstate — strictly Multisig Safe owner only
      await expect(
        registry.connect(attacker).reinstateAttestation(sampleOrgKey, newDossierHash, 1, "RENEWED")
      ).to.be.revertedWithCustomError(registry, "OwnableUnauthorizedAccount");
      await expect(
        registry.connect(relayer).reinstateAttestation(sampleOrgKey, newDossierHash, 1, "RENEWED")
      ).to.be.revertedWithCustomError(registry, "OwnableUnauthorizedAccount");

      await expect(
        registry.reinstateAttestation(sampleOrgKey, newDossierHash, 1, "RENEWAL_APPROVED")
      )
        .to.emit(registry, "OrganizationReinstated")
        .and.to.emit(registry, "OrganizationVerified");

      expect(await registry.isVerified(sampleOrgKey)).to.equal(true);
      const [dossierHash, , , revokedAt, revoked] = await registry.getAttestation(sampleOrgKey);
      expect(dossierHash).to.equal(newDossierHash);
      expect(Number(revokedAt)).to.equal(0);
      expect(revoked).to.equal(false);
    });
  });
});
