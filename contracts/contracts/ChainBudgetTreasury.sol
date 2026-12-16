// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title ChainBudgetTreasury
/// @notice Gasless EIP-712 multi-signature treasury for organizations.
/// @dev Phase 6 hardening (D-2 / C-05):
///      - Initial owner (Multisig Safe) is explicitly configured in the constructor.
///      - `executeWithSignatures` is permissionless for any relayer carrying >= requiredApprovals
///        valid unique EIP-712 signatures from active approvers (strictly zero relayer custody risk).
///      - OpenZeppelin `ECDSA.recover` rejects malleable high-s signatures and zero-address recoveries.
contract ChainBudgetTreasury is Ownable2Step, Pausable, EIP712, ReentrancyGuard {
    using ECDSA for bytes32;

    uint256 public constant MAX_APPROVERS = 50;

    uint256 public requiredApprovals;

    mapping(address => bool) public isApprover;
    address[] public approvers;

    // Replay protection per off-chain transaction ID
    mapping(string => bool) public executedTransactions;

    bytes32 private constant APPROVAL_TYPEHASH = keccak256(
        "Approval(string action,string txId,string amount,string description,address to,uint256 amountWei,uint256 deadline)"
    );

    event VaultDeposited(address indexed sender, uint256 amount);
    event TransactionExecuted(string indexed txId, address indexed to, uint256 amount);
    event TransactionCancelled(string indexed txId, address indexed cancelledBy);
    event ApproverAdded(address indexed approver);
    event ApproverRemoved(address indexed approver);
    event RequiredApprovalsUpdated(uint256 newRequired);

    constructor(
        address[] memory _initialApprovers,
        uint256 _requiredApprovals,
        address _initialOwner
    ) Ownable(_initialOwner) EIP712("ChainBudget", "1") {
        require(_initialOwner != address(0), "Treasury: zero initial owner");
        require(_requiredApprovals > 0, "Treasury: required approvals must be > 0");
        require(_initialApprovers.length >= _requiredApprovals, "Treasury: not enough approvers");
        require(_initialApprovers.length <= MAX_APPROVERS, "Treasury: too many approvers");

        requiredApprovals = _requiredApprovals;

        for (uint256 i = 0; i < _initialApprovers.length; i++) {
            _addApprover(_initialApprovers[i]);
        }
    }

    receive() external payable whenNotPaused {
        emit VaultDeposited(msg.sender, msg.value);
    }

    function getVaultBalance() external view returns (uint256) {
        return address(this).balance;
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    /// @notice Permanently invalidates an unexecuted txId (e.g., to revoke mistaken pre-deadline signatures)
    function cancelTransaction(string calldata txId) external onlyOwner {
        require(bytes(txId).length > 0, "Treasury: empty txId");
        require(!executedTransactions[txId], "Treasury: Transaction already finalized");
        executedTransactions[txId] = true;
        emit TransactionCancelled(txId, msg.sender);
    }

    /// @notice Executes a transfer after verifying >= requiredApprovals unique EIP-712 approver signatures.
    // Recipient and amount are cryptographically authorized by >= requiredApprovals EIP-712 approver signatures.
    // slither-disable-next-line arbitrary-send-eth
    function executeWithSignatures(
        string memory action,
        string memory txId,
        string memory amountStr,
        uint256 amountWei,
        string memory description,
        address payable to,
        uint256 deadline,
        bytes[] calldata signatures
    ) external nonReentrant whenNotPaused {
        bytes32 actionHash = keccak256(bytes(action));
        require(
            actionHash == keccak256(bytes("approved")) || actionHash == keccak256(bytes("APPROVED")),
            "Treasury: action must be approved"
        );
        require(bytes(txId).length > 0, "Treasury: empty txId");
        require(amountWei > 0, "Treasury: amount must be > 0");
        require(block.timestamp <= deadline, "Treasury: signature expired");
        require(!executedTransactions[txId], "Treasury: Transaction already executed");
        require(to != address(0), "Treasury: zero address recipient");
        require(signatures.length >= requiredApprovals, "Treasury: Not enough signatures provided");
        require(signatures.length <= MAX_APPROVERS, "Treasury: too many signatures");
        require(address(this).balance >= amountWei, "Treasury: Insufficient vault balance");

        bytes32 digest = _buildApprovalDigest(
            [
                keccak256(bytes(action)),
                keccak256(bytes(txId)),
                keccak256(bytes(amountStr)),
                keccak256(bytes(description))
            ],
            to,
            amountWei,
            deadline
        );
        _verifyApproverSignatures(digest, signatures);

        // Checks-Effects-Interactions: mark executed and emit before transferring funds
        executedTransactions[txId] = true;
        emit TransactionExecuted(txId, to, amountWei);

        // Recipient and amount are cryptographically authorized by >= requiredApprovals EIP-712 approver signatures.
        // slither-disable-next-line arbitrary-send-eth
        (bool success, ) = to.call{value: amountWei}(""); // solhint-disable-line avoid-low-level-calls
        require(success, "Treasury: MATIC transfer failed");
    }

    function _buildApprovalDigest(
        bytes32[4] memory strHashes,
        address to,
        uint256 amountWei,
        uint256 deadline
    ) internal view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(
                    APPROVAL_TYPEHASH,
                    strHashes[0],
                    strHashes[1],
                    strHashes[2],
                    strHashes[3],
                    to,
                    amountWei,
                    deadline
                )
            )
        );
    }

    function _verifyApproverSignatures(bytes32 hash, bytes[] calldata signatures) internal view {
        address[] memory recoveredAddresses = new address[](signatures.length);
        uint256 validSignatureCount = 0;

        for (uint256 i = 0; i < signatures.length; i++) {
            // ECDSA.recover strictly enforces low-s (anti-malleability) and valid v
            address recovered = ECDSA.recover(hash, signatures[i]);

            if (isApprover[recovered]) {
                bool isDuplicate = false;
                for (uint256 j = 0; j < validSignatureCount; j++) {
                    if (recoveredAddresses[j] == recovered) {
                        isDuplicate = true;
                        break;
                    }
                }

                if (!isDuplicate) {
                    recoveredAddresses[validSignatureCount] = recovered;
                    validSignatureCount++;
                }
            }
        }

        require(
            validSignatureCount >= requiredApprovals,
            "Treasury: Not enough valid unique signatures from approvers"
        );
    }

    function addApprover(address approver) external onlyOwner {
        _addApprover(approver);
    }

    function removeApprover(address approver) external onlyOwner {
        require(isApprover[approver], "Treasury: not an approver");
        require(
            approvers.length - 1 >= requiredApprovals,
            "Treasury: cannot remove, would drop below required approvals"
        );
        isApprover[approver] = false;

        for (uint256 i = 0; i < approvers.length; i++) {
            if (approvers[i] == approver) {
                approvers[i] = approvers[approvers.length - 1];
                approvers.pop();
                break;
            }
        }
        emit ApproverRemoved(approver);
    }

    function setRequiredApprovals(uint256 _required) external onlyOwner {
        require(_required > 0, "Treasury: must be > 0");
        require(approvers.length >= _required, "Treasury: not enough approvers");
        requiredApprovals = _required;
        emit RequiredApprovalsUpdated(_required);
    }

    function getApprovers() external view returns (address[] memory) {
        return approvers;
    }

    function _addApprover(address approver) internal {
        require(approver != address(0), "Treasury: zero address");
        require(!isApprover[approver], "Treasury: already an approver");
        require(approvers.length < MAX_APPROVERS, "Treasury: too many approvers");
        isApprover[approver] = true;
        approvers.push(approver);
        emit ApproverAdded(approver);
    }
}
