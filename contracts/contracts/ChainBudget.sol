// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";

/// @title ChainBudget Vault & Escrow
/// @notice Multi-signature organizational vault with per-transaction threshold snapshots,
///         approver-removal vote invalidation, escrow balance segregation, timeout refunds,
///         and Multisig Safe audited dispute resolution.
/// @dev Phase 6 hardening (C-05/D-2, M-16, M-17/D-4, M-18, M-20):
///      - Admin `owner()` (Multisig Safe) is separated from `relayer` (backend automation).
///      - `relayer` may anchor/record transactions and trigger execution of ALREADY-APPROVED
///        transactions or submit cryptographically signed payee escrow releases, but can NEVER
///        auto-approve or unilaterally disburse native funds.
///      - Every disbursement requires `requiredApprovalsSnapshot` votes from active approvers.
///      - Removing an approver clears their votes on pending transactions and decrements counts.
///      - Already-funded escrow releases, timeout refunds, and Safe dispute resolutions remain
///        callable while paused so emergency pause never traps payee or refunded funds.
contract ChainBudget is Ownable2Step, Pausable, ReentrancyGuard {
    uint256 public constant MAX_APPROVERS = 50;
    uint256 public constant MAX_PENDING_TXS = 200;
    uint64 public constant MIN_ESCROW_DURATION = 1 days;
    uint64 public constant MAX_ESCROW_DURATION = 365 days;

    struct Transaction {
        uint256 id;
        bytes32 dataHash;
        uint256 amount;
        address payable to;
        bool isHighValue;
        bool isEscrow;
        bool isApproved;
        bool executed;
        bool exists;
        uint256 approvalCount;
        uint256 requiredApprovalsSnapshot;
        uint256 timestamp;
        address submittedBy;
        uint64 escrowDuration;
    }

    struct EscrowDetails {
        bool isFunded;
        bool payerApproved;
        bool payeeApproved;
        bool isReleased;
        bool isRefunded;
        uint64 fundedAt;
        uint64 deadline;
    }

    uint256 public requiredApprovals;
    uint256 public txCounter;
    uint256 public totalLockedEscrow;
    uint64 public defaultEscrowDuration = 30 days;
    address public relayer;

    mapping(uint256 => Transaction) private transactions;
    mapping(uint256 => EscrowDetails) public escrows;
    mapping(uint256 => mapping(address => bool)) private hasApproved;
    mapping(address => bool) public isApprover;
    address[] public approvers;

    // Bounded list of currently-unapproved transaction IDs for O(active) vote revocation on approver removal
    uint256[] private pendingTxIds;
    mapping(uint256 => uint256) private pendingTxPosPlusOne;
    mapping(uint256 => bool) public cancelledTransactions;

    event VaultDeposited(address indexed sender, uint256 amount);
    event TransactionCancelled(uint256 indexed txId, address indexed cancelledBy);
    event RelayerUpdated(address indexed previousRelayer, address indexed newRelayer);
    event DefaultEscrowDurationUpdated(uint64 oldDuration, uint64 newDuration);
    event TransactionRecorded(
        uint256 indexed txId,
        bytes32 dataHash,
        uint256 amount,
        address to,
        bool isHighValue,
        bool isEscrow,
        address submittedBy
    );
    event ApprovalSubmitted(uint256 indexed txId, address indexed approver, uint256 approvalCount);
    event ApprovalRevoked(uint256 indexed txId, address indexed approver, uint256 approvalCount);
    event TransactionApproved(uint256 indexed txId);
    event TransactionExecuted(uint256 indexed txId, address indexed to, uint256 amount);

    event EscrowFunded(uint256 indexed txId, uint256 amount, uint64 deadline);
    event EscrowApproved(uint256 indexed txId, address indexed approver, bool isPayer);
    event EscrowReleased(uint256 indexed txId, address indexed to, uint256 amount);
    event EscrowRefunded(uint256 indexed txId, uint256 amount, address indexed triggeredBy);
    event EscrowDisputeResolved(
        uint256 indexed txId,
        bool releasedToPayee,
        bytes32 indexed reasonHash,
        address indexed resolvedBy
    );

    event ApproverAdded(address indexed approver);
    event ApproverRemoved(address indexed approver);
    event RequiredApprovalsUpdated(uint256 newRequired);

    modifier onlyApprover() {
        require(isApprover[msg.sender], "ChainBudget: caller is not an approver");
        _;
    }

    modifier onlyRelayerOrOwner() {
        require(
            msg.sender == relayer || msg.sender == owner(),
            "ChainBudget: caller is not relayer or owner"
        );
        _;
    }

    modifier txExists(uint256 txId) {
        require(transactions[txId].exists, "ChainBudget: transaction does not exist");
        _;
    }

    constructor(
        address[] memory _initialApprovers,
        uint256 _requiredApprovals,
        address _initialOwner,
        address _initialRelayer
    ) Ownable(_initialOwner) {
        require(_initialOwner != address(0), "ChainBudget: zero initial owner");
        require(_initialRelayer != address(0), "ChainBudget: zero initial relayer");
        require(_requiredApprovals > 0, "ChainBudget: required approvals must be > 0");
        require(
            _initialApprovers.length >= _requiredApprovals,
            "ChainBudget: not enough approvers"
        );
        require(_initialApprovers.length <= MAX_APPROVERS, "ChainBudget: too many approvers");

        requiredApprovals = _requiredApprovals;
        relayer = _initialRelayer;
        emit RelayerUpdated(address(0), _initialRelayer);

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

    /// @notice Returns the balance available for new disbursements and escrows
    function getAvailableBalance() external view returns (uint256) {
        uint256 bal = address(this).balance;
        return bal > totalLockedEscrow ? bal - totalLockedEscrow : 0;
    }

    // ────────────────────────────────────────────────────────────────────────
    // Admin Controls (Multisig Safe / Owner Only)
    // ────────────────────────────────────────────────────────────────────────

    /// @notice Pauses new deposits, transaction recordings, approvals, and new outflows.
    /// @dev M-18: Already-funded escrow releases, timeout refunds, and dispute resolutions stay callable.
    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    function setRelayer(address newRelayer) external onlyOwner {
        require(newRelayer != address(0), "ChainBudget: zero relayer address");
        address prev = relayer;
        relayer = newRelayer;
        emit RelayerUpdated(prev, newRelayer);
    }

    function clearRelayer() external onlyOwner {
        address prev = relayer;
        relayer = address(0);
        emit RelayerUpdated(prev, address(0));
    }

    function setDefaultEscrowDuration(uint64 durationSeconds) external onlyOwner {
        require(
            durationSeconds >= MIN_ESCROW_DURATION && durationSeconds <= MAX_ESCROW_DURATION,
            "ChainBudget: invalid escrow duration"
        );
        uint64 prev = defaultEscrowDuration;
        defaultEscrowDuration = durationSeconds;
        emit DefaultEscrowDurationUpdated(prev, durationSeconds);
    }

    function addApprover(address approver) external onlyOwner {
        _addApprover(approver);
    }

    /// @notice Removes an approver and invalidates their pending votes on unapproved transactions (M-16)
    function removeApprover(address approver) external onlyOwner {
        require(isApprover[approver], "ChainBudget: not an approver");
        require(
            approvers.length - 1 >= requiredApprovals,
            "ChainBudget: cannot remove, would drop below required approvals"
        );

        isApprover[approver] = false;
        for (uint256 i = 0; i < approvers.length; i++) {
            if (approvers[i] == approver) {
                approvers[i] = approvers[approvers.length - 1];
                approvers.pop();
                break;
            }
        }

        // M-16: Clear the removed approver's votes on all pending unapproved transactions
        uint256 pendingLen = pendingTxIds.length;
        for (uint256 j = 0; j < pendingLen; j++) {
            uint256 pid = pendingTxIds[j];
            if (hasApproved[pid][approver]) {
                hasApproved[pid][approver] = false;
                if (transactions[pid].approvalCount > 0) {
                    transactions[pid].approvalCount -= 1;
                }
                emit ApprovalRevoked(pid, approver, transactions[pid].approvalCount);
            }
        }

        emit ApproverRemoved(approver);
    }

    /// @notice Updates required approvals for FUTURE transactions only (M-16 snapshots threshold per tx)
    function setRequiredApprovals(uint256 _required) external onlyOwner {
        require(_required > 0, "ChainBudget: must be > 0");
        require(approvers.length >= _required, "ChainBudget: not enough approvers");
        requiredApprovals = _required;
        emit RequiredApprovalsUpdated(_required);
    }

    // ────────────────────────────────────────────────────────────────────────
    // Transaction Recording & Multi-Sig Approval (C-05 / D-2 / M-16)
    // ────────────────────────────────────────────────────────────────────────

    /// @notice Records a transaction on-chain using the default escrow duration (30 days).
    /// @dev D-2 / C-05: Transactions NEVER auto-approve for native fund payout; every payout
    ///      must collect `requiredApprovalsSnapshot` votes from active approvers.
    function recordTransaction(
        bytes32 dataHash,
        uint256 amount,
        address payable to,
        bool isHighValue,
        bool isEscrow
    ) external onlyRelayerOrOwner whenNotPaused returns (uint256 txId) {
        return _recordTransaction(dataHash, amount, to, isHighValue, isEscrow, 0);
    }

    /// @notice Records an escrow transaction with an explicit configurable timeout duration (D-4 / M-17)
    function recordEscrowTransaction(
        bytes32 dataHash,
        uint256 amount,
        address payable to,
        bool isHighValue,
        uint64 escrowDurationSeconds
    ) external onlyRelayerOrOwner whenNotPaused returns (uint256 txId) {
        require(
            escrowDurationSeconds >= MIN_ESCROW_DURATION &&
                escrowDurationSeconds <= MAX_ESCROW_DURATION,
            "ChainBudget: invalid escrow duration"
        );
        return _recordTransaction(dataHash, amount, to, isHighValue, true, escrowDurationSeconds);
    }

    function _recordTransaction(
        bytes32 dataHash,
        uint256 amount,
        address payable to,
        bool isHighValue,
        bool isEscrow,
        uint64 escrowDurationSeconds
    ) internal returns (uint256 txId) {
        require(to != address(0), "ChainBudget: zero address recipient");
        require(amount > 0, "ChainBudget: amount must be > 0");
        require(pendingTxIds.length < MAX_PENDING_TXS, "ChainBudget: too many pending transactions");

        txCounter++;
        txId = txCounter;

        // C-05 & M-16: Always start unapproved and snapshot the active requiredApprovals threshold
        transactions[txId] = Transaction({
            id: txId,
            dataHash: dataHash,
            amount: amount,
            to: to,
            isHighValue: isHighValue,
            isEscrow: isEscrow,
            isApproved: false,
            executed: false,
            exists: true,
            approvalCount: 0,
            requiredApprovalsSnapshot: requiredApprovals,
            timestamp: block.timestamp,
            submittedBy: msg.sender,
            escrowDuration: escrowDurationSeconds
        });

        pendingTxIds.push(txId);
        pendingTxPosPlusOne[txId] = pendingTxIds.length;

        emit TransactionRecorded(txId, dataHash, amount, to, isHighValue, isEscrow, msg.sender);
    }

    /// @notice Active approvers vote on any unapproved transaction until its snapshotted threshold is met
    function submitApproval(uint256 txId) external onlyApprover txExists(txId) whenNotPaused {
        Transaction storage txn = transactions[txId];
        require(!cancelledTransactions[txId], "ChainBudget: transaction cancelled");
        require(!txn.isApproved, "ChainBudget: transaction already approved");
        require(!txn.executed, "ChainBudget: already executed");
        require(!hasApproved[txId][msg.sender], "ChainBudget: already approved");

        hasApproved[txId][msg.sender] = true;
        txn.approvalCount++;

        emit ApprovalSubmitted(txId, msg.sender, txn.approvalCount);

        if (txn.approvalCount >= txn.requiredApprovalsSnapshot) {
            txn.isApproved = true;
            _removePendingTx(txId);
            emit TransactionApproved(txId);
        }
    }

    /// @notice Owner/Safe cancels an unapproved pending transaction to free its pendingTxIds slot
    function cancelPendingTransaction(uint256 txId) external onlyOwner txExists(txId) {
        Transaction storage txn = transactions[txId];
        require(!txn.isApproved, "ChainBudget: transaction already approved");
        require(!txn.executed, "ChainBudget: already executed");
        require(!cancelledTransactions[txId], "ChainBudget: already cancelled");

        cancelledTransactions[txId] = true;
        _removePendingTx(txId);
        emit TransactionCancelled(txId, msg.sender);
    }

    /// @notice Executes an approver-approved transaction (direct payout or escrow funding)
    function executeTransaction(uint256 txId) external nonReentrant txExists(txId) whenNotPaused {
        require(
            msg.sender == owner() || msg.sender == relayer || isApprover[msg.sender],
            "ChainBudget: not authorized to execute"
        );
        Transaction storage txn = transactions[txId];
        require(txn.isApproved, "ChainBudget: transaction not approved yet");
        require(!txn.executed, "ChainBudget: already executed");
        require(
            address(this).balance >= totalLockedEscrow + txn.amount,
            "ChainBudget: insufficient available balance (escrow funds reserved)"
        );

        txn.executed = true;

        if (txn.isEscrow) {
            uint64 dur = txn.escrowDuration > 0 ? txn.escrowDuration : defaultEscrowDuration;
            uint64 deadline = uint64(block.timestamp) + dur;
            EscrowDetails storage esc = escrows[txId];
            esc.isFunded = true;
            esc.fundedAt = uint64(block.timestamp);
            esc.deadline = deadline;
            totalLockedEscrow += txn.amount;
            emit EscrowFunded(txId, txn.amount, deadline);
        } else {
            emit TransactionExecuted(txId, txn.to, txn.amount);
            // solhint-disable-next-line avoid-low-level-calls
            (bool success, ) = txn.to.call{value: txn.amount}("");
            require(success, "ChainBudget: MATIC transfer failed");
        }
    }

    // ────────────────────────────────────────────────────────────────────────
    // Escrow Release, Timeout Refund & Safe Dispute Override (D-4 / M-17 / M-18 / M-20)
    // ────────────────────────────────────────────────────────────────────────

    /// @notice Direct two-party escrow approval/release.
    /// @dev M-18: Exempt from `whenNotPaused` so already-funded payee funds cannot be frozen.
    ///      Maker-checker: if `msg.sender == txn.to`, only payeeApproved can be set (never payerApproved).
    ///      `relayer` cannot call this directly as payer — only `owner()` (Safe) or an active approver.
    function releaseEscrow(uint256 txId) external nonReentrant txExists(txId) {
        Transaction storage txn = transactions[txId];
        EscrowDetails storage esc = escrows[txId];

        require(txn.isEscrow, "ChainBudget: not an escrow transaction");
        require(esc.isFunded, "ChainBudget: escrow not funded yet");
        require(!esc.isReleased, "ChainBudget: escrow already released");
        require(!esc.isRefunded, "ChainBudget: escrow already refunded");

        if (msg.sender == txn.to) {
            require(!esc.payeeApproved, "ChainBudget: payee already approved");
            esc.payeeApproved = true;
            emit EscrowApproved(txId, msg.sender, false);
        } else if (msg.sender == owner() || isApprover[msg.sender]) {
            require(!esc.payerApproved, "ChainBudget: payer already approved");
            esc.payerApproved = true;
            emit EscrowApproved(txId, msg.sender, true);
        } else {
            revert("ChainBudget: not authorized to release this escrow");
        }

        _finalizeEscrowIfApproved(txId);
    }

    /// @notice Gasless payee confirmation using the payee's cryptographic ECDSA signature (M-20).
    /// @dev M-18: Exempt from `whenNotPaused` so already-funded escrows remain withdrawable.
    ///      OpenZeppelin `ECDSA.recover` rejects malleable high-s signatures and zero-address recoveries.
    function releaseEscrowWithPayeeSignature(uint256 txId, bytes calldata payeeSig)
        external
        nonReentrant
        txExists(txId)
    {
        Transaction storage txn = transactions[txId];
        EscrowDetails storage esc = escrows[txId];

        require(txn.isEscrow, "ChainBudget: not an escrow transaction");
        require(esc.isFunded, "ChainBudget: escrow not funded yet");
        require(!esc.isReleased, "ChainBudget: escrow already released");
        require(!esc.isRefunded, "ChainBudget: escrow already refunded");
        require(!esc.payeeApproved, "ChainBudget: payee already approved");

        bytes32 messageHash = keccak256(
            abi.encodePacked(address(this), block.chainid, txId, txn.amount, txn.to, "ESCROW_RELEASE")
        );
        bytes32 ethSignedDigest = MessageHashUtils.toEthSignedMessageHash(messageHash);
        address signer = ECDSA.recover(ethSignedDigest, payeeSig);

        require(signer == txn.to, "ChainBudget: invalid payee signature");

        esc.payeeApproved = true;
        emit EscrowApproved(txId, signer, false);

        _finalizeEscrowIfApproved(txId);
    }

    /// @notice Refunds an expired funded escrow back to available vault balance (D-4 / M-17).
    /// @dev M-18: Exempt from `whenNotPaused`. Only active approvers or Safe owner may trigger.
    function refundExpiredEscrow(uint256 txId) external nonReentrant txExists(txId) {
        require(
            msg.sender == owner() || isApprover[msg.sender],
            "ChainBudget: not authorized to refund"
        );
        Transaction storage txn = transactions[txId];
        EscrowDetails storage esc = escrows[txId];

        require(txn.isEscrow, "ChainBudget: not an escrow transaction");
        require(esc.isFunded, "ChainBudget: escrow not funded yet");
        require(!esc.isReleased, "ChainBudget: escrow already released");
        require(!esc.isRefunded, "ChainBudget: escrow already refunded");
        require(block.timestamp > esc.deadline, "ChainBudget: escrow has not expired");

        esc.isRefunded = true;
        totalLockedEscrow -= txn.amount;

        emit EscrowRefunded(txId, txn.amount, msg.sender);
    }

    /// @notice Multisig Safe audited dispute override for stuck or disputed escrows (D-4 / M-17).
    /// @dev Strictly `onlyOwner` (Multisig Safe — never callable by relayer or single approver).
    ///      Exempt from `whenNotPaused` (M-18) so disputes can be settled even during an incident.
    function resolveEscrowDispute(
        uint256 txId,
        bool releaseToPayee,
        bytes32 reasonHash
    ) external nonReentrant onlyOwner txExists(txId) {
        require(reasonHash != bytes32(0), "ChainBudget: reason hash required");
        Transaction storage txn = transactions[txId];
        EscrowDetails storage esc = escrows[txId];

        require(txn.isEscrow, "ChainBudget: not an escrow transaction");
        require(esc.isFunded, "ChainBudget: escrow not funded yet");
        require(!esc.isReleased, "ChainBudget: escrow already released");
        require(!esc.isRefunded, "ChainBudget: escrow already refunded");

        totalLockedEscrow -= txn.amount;

        if (releaseToPayee) {
            esc.isReleased = true;
            emit EscrowDisputeResolved(txId, true, reasonHash, msg.sender);
            emit EscrowReleased(txId, txn.to, txn.amount);
            // solhint-disable-next-line avoid-low-level-calls
            (bool success, ) = txn.to.call{value: txn.amount}("");
            require(success, "ChainBudget: MATIC transfer failed");
        } else {
            esc.isRefunded = true;
            emit EscrowDisputeResolved(txId, false, reasonHash, msg.sender);
            emit EscrowRefunded(txId, txn.amount, msg.sender);
        }
    }

    function _finalizeEscrowIfApproved(uint256 txId) internal {
        Transaction storage txn = transactions[txId];
        EscrowDetails storage esc = escrows[txId];

        if (esc.payerApproved && esc.payeeApproved && !esc.isReleased && !esc.isRefunded) {
            esc.isReleased = true;
            totalLockedEscrow -= txn.amount;
            emit EscrowReleased(txId, txn.to, txn.amount);
            // solhint-disable-next-line avoid-low-level-calls
            (bool success, ) = txn.to.call{value: txn.amount}("");
            require(success, "ChainBudget: MATIC transfer failed");
        }
    }

    // ────────────────────────────────────────────────────────────────────────
    // Views & Internals
    // ────────────────────────────────────────────────────────────────────────

    function getTransaction(uint256 txId)
        external
        view
        txExists(txId)
        returns (Transaction memory)
    {
        return transactions[txId];
    }

    function isTransactionApproved(uint256 txId) external view txExists(txId) returns (bool) {
        return transactions[txId].isApproved;
    }

    function hasApproverApproved(uint256 txId, address approver)
        external
        view
        txExists(txId)
        returns (bool)
    {
        return hasApproved[txId][approver];
    }

    function getApprovers() external view returns (address[] memory) {
        return approvers;
    }

    function getPendingTransactionIds() external view returns (uint256[] memory) {
        return pendingTxIds;
    }

    function _addApprover(address approver) internal {
        require(approver != address(0), "ChainBudget: zero address");
        require(!isApprover[approver], "ChainBudget: already an approver");
        require(approvers.length < MAX_APPROVERS, "ChainBudget: too many approvers");
        isApprover[approver] = true;
        approvers.push(approver);
        emit ApproverAdded(approver);
    }

    function _removePendingTx(uint256 txId) internal {
        uint256 posPlusOne = pendingTxPosPlusOne[txId];
        if (posPlusOne == 0) return;

        uint256 idx = posPlusOne - 1;
        uint256 lastIdx = pendingTxIds.length - 1;
        if (idx != lastIdx) {
            uint256 lastTxId = pendingTxIds[lastIdx];
            pendingTxIds[idx] = lastTxId;
            pendingTxPosPlusOne[lastTxId] = idx + 1;
        }
        pendingTxIds.pop();
        delete pendingTxPosPlusOne[txId];
    }
}
