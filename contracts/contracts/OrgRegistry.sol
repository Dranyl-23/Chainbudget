// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";

/// @title ChainBudget Organization Verification Registry
/// @notice Privacy-preserving on-chain registry of verified organization dossier hashes.
/// @dev Phase 6 hardening (D-2 / C-05, M-18, H-19):
///      - Admin `owner()` (Multisig Safe) controls pause, reinstatement, relayer assignment, and ownership.
///      - Dedicated `relayer` can perform automated `attestOrganization` and emergency `revokeAttestation`.
///      - M-18: `revokeAttestation` is exempt from `whenNotPaused` so fraudulent orgs can always be revoked
///        even during an emergency pause.
contract OrgRegistry is Ownable2Step, Pausable {
    uint8 public constant TIER_STANDARD = 1;
    uint8 public constant TIER_LIGHT = 2;

    struct Attestation {
        bytes32 dossierHash;
        uint8 tier;
        uint64 verifiedAt;
        uint64 revokedAt;
        bool revoked;
    }

    address public relayer;

    /// @notice Mapping from orgKey (keccak256(bytes(orgId))) to its on-chain attestation record
    mapping(bytes32 => Attestation) public attestations;

    error InvalidOwner();
    error InvalidRelayer();
    error UnauthorizedRelayerOrOwner(address caller);
    error InvalidOrgKey();
    error InvalidDossierHash();
    error InvalidTier(uint8 tier);
    error OrganizationNotAttested(bytes32 orgKey);
    error AttestationAlreadyRevoked(bytes32 orgKey);
    error AttestationRevoked(bytes32 orgKey);
    error AttestationNotRevoked(bytes32 orgKey);

    event RelayerUpdated(address indexed previousRelayer, address indexed newRelayer);

    event OrganizationVerified(
        bytes32 indexed orgKey,
        bytes32 indexed dossierHash,
        uint8 tier,
        uint64 verifiedAt
    );

    event OrganizationRevoked(
        bytes32 indexed orgKey,
        string reasonCode,
        uint64 revokedAt
    );

    event OrganizationReinstated(
        bytes32 indexed orgKey,
        bytes32 indexed dossierHash,
        uint8 tier,
        string reasonCode,
        uint64 reinstatedAt
    );

    modifier onlyRelayerOrOwner() {
        if (msg.sender != relayer && msg.sender != owner()) {
            revert UnauthorizedRelayerOrOwner(msg.sender);
        }
        _;
    }

    constructor(address initialOwner, address initialRelayer) Ownable(initialOwner) {
        if (initialOwner == address(0)) revert InvalidOwner();
        if (initialRelayer == address(0)) revert InvalidRelayer();
        relayer = initialRelayer;
        emit RelayerUpdated(address(0), initialRelayer);
    }

    /// @notice Pause new attestations and reinstatements in an emergency (revocations remain active)
    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    function setRelayer(address newRelayer) external onlyOwner {
        if (newRelayer == address(0)) revert InvalidRelayer();
        address prev = relayer;
        relayer = newRelayer;
        emit RelayerUpdated(prev, newRelayer);
    }

    function clearRelayer() external onlyOwner {
        address prev = relayer;
        relayer = address(0);
        emit RelayerUpdated(prev, address(0));
    }

    /// @notice Deterministic helper to compute orgKey from an off-chain MongoDB Organization ID string
    function computeOrgKey(string calldata orgId) external pure returns (bytes32) {
        return keccak256(bytes(orgId));
    }

    /// @notice Anchors or updates an organization's verification dossier hash on-chain
    function attestOrganization(
        bytes32 orgKey,
        bytes32 dossierHash,
        uint8 tier
    ) external onlyRelayerOrOwner whenNotPaused {
        if (orgKey == bytes32(0)) revert InvalidOrgKey();
        if (dossierHash == bytes32(0)) revert InvalidDossierHash();
        if (tier != TIER_STANDARD && tier != TIER_LIGHT) revert InvalidTier(tier);
        // H-19: Never silently clear a revocation flag via standard attestOrganization.
        if (attestations[orgKey].revoked) revert AttestationRevoked(orgKey);

        uint64 ts = uint64(block.timestamp);
        attestations[orgKey] = Attestation({
            dossierHash: dossierHash,
            tier: tier,
            verifiedAt: ts,
            revokedAt: 0,
            revoked: false
        });

        emit OrganizationVerified(orgKey, dossierHash, tier, ts);
    }

    /// @notice Explicitly reinstates a previously revoked organization (Multisig Safe owner only)
    function reinstateAttestation(
        bytes32 orgKey,
        bytes32 dossierHash,
        uint8 tier,
        string calldata reasonCode
    ) external onlyOwner whenNotPaused {
        if (orgKey == bytes32(0)) revert InvalidOrgKey();
        if (dossierHash == bytes32(0)) revert InvalidDossierHash();
        if (tier != TIER_STANDARD && tier != TIER_LIGHT) revert InvalidTier(tier);

        Attestation storage att = attestations[orgKey];
        if (!att.revoked) revert AttestationNotRevoked(orgKey);

        uint64 ts = uint64(block.timestamp);
        attestations[orgKey] = Attestation({
            dossierHash: dossierHash,
            tier: tier,
            verifiedAt: ts,
            revokedAt: 0,
            revoked: false
        });

        emit OrganizationReinstated(orgKey, dossierHash, tier, reasonCode, ts);
        emit OrganizationVerified(orgKey, dossierHash, tier, ts);
    }

    /// @notice Revokes an organization's on-chain verification attestation.
    /// @dev M-18: Intentionally exempt from `whenNotPaused` so fraud revocations work during incidents.
    function revokeAttestation(
        bytes32 orgKey,
        string calldata reasonCode
    ) external onlyRelayerOrOwner {
        Attestation storage att = attestations[orgKey];
        if (att.verifiedAt == 0) revert OrganizationNotAttested(orgKey);
        if (att.revoked) revert AttestationAlreadyRevoked(orgKey);

        uint64 ts = uint64(block.timestamp);
        att.revoked = true;
        att.revokedAt = ts;

        emit OrganizationRevoked(orgKey, reasonCode, ts);
    }

    function isVerified(bytes32 orgKey) external view returns (bool) {
        Attestation storage att = attestations[orgKey];
        return att.verifiedAt != 0 && !att.revoked;
    }

    function getAttestation(
        bytes32 orgKey
    )
        external
        view
        returns (
            bytes32 dossierHash,
            uint8 tier,
            uint64 verifiedAt,
            uint64 revokedAt,
            bool revoked
        )
    {
        Attestation storage att = attestations[orgKey];
        return (att.dossierHash, att.tier, att.verifiedAt, att.revokedAt, att.revoked);
    }
}
