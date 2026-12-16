// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title ChainBudgetDAO
/// @notice 1-member-1-vote organizational DAO with per-proposal quorum snapshots,
///         snapshot-enforced membership (no owner vote bypass), a 24h post-vote
///         execution delay, and a constrained on-chain executor (allow-listed targets
///         and per-proposal value cap).
/// @dev Phase 6 hardening (D-3, M-19):
///      - `quorumSnapshot` is locked at proposal creation; `setMinQuorum` only affects future proposals.
///      - `owner()` (Multisig Safe) has NO vote-snapshot bypass; Safe must be an eligible pre-snapshot
///        member to vote or propose, while retaining emergency cancel/pause/config powers.
///      - Passing proposals wait `executionDelay` (default 24h) after `endTime` before execution,
///        giving the Multisig Safe a veto/cancel window before any allow-listed target call runs.
///      - Bounded `memberCount <= maxMembers` prevents unbounded sybil flooding.
contract ChainBudgetDAO is Ownable2Step, Pausable, ReentrancyGuard {
    uint256 public constant MIN_VOTING_DURATION = 1 hours;
    uint256 public constant MIN_EXECUTION_DELAY = 1 hours;
    uint256 public constant MAX_EXECUTION_DELAY = 30 days;
    uint256 public constant ABSOLUTE_MAX_MEMBERS = 1000;

    uint256 public proposalCount;
    uint256 public minQuorum;
    uint256 public executionDelay = 24 hours;
    uint256 public maxExecutionValue;
    uint256 public maxMembers = 500;
    uint256 public memberCount;

    struct Proposal {
        uint256 id;
        string title;
        bytes32 dataHash;
        address creator;
        uint256 yesVotes;
        uint256 noVotes;
        uint256 startTime;
        uint256 endTime;
        uint256 executionTime;
        uint256 snapshotBlock;
        uint256 quorumSnapshot;
        address target;
        uint256 value;
        bytes callData;
        bool executed;
        bool cancelled;
        bool passed;
    }

    mapping(uint256 => Proposal) private proposals;
    mapping(uint256 => mapping(address => bool)) public hasVoted;

    // Membership tracking (snapshot block prevents post-creation sybil vote stuffing)
    mapping(address => bool) public isMember;
    mapping(address => uint256) public memberSinceBlock;

    // Constrained executor target allow-list (managed strictly by Multisig Safe owner)
    mapping(address => bool) public allowedTargets;

    event DaoFunded(address indexed sender, uint256 amount);
    event ProposalCreated(
        uint256 indexed id,
        string title,
        bytes32 dataHash,
        address indexed creator,
        uint256 endTime,
        uint256 executionTime,
        uint256 quorumSnapshot,
        address target,
        uint256 value
    );
    event Voted(
        uint256 indexed proposalId,
        address indexed voter,
        bool support,
        uint256 currentYes,
        uint256 currentNo
    );
    event ProposalExecuted(uint256 indexed id, bool passed, uint256 yesVotes, uint256 noVotes);
    event ProposalActionExecuted(
        uint256 indexed id,
        address indexed target,
        uint256 value,
        bytes returnData
    );
    event ProposalCancelled(uint256 indexed id, address indexed cancelledBy);
    event MinQuorumUpdated(uint256 oldQuorum, uint256 newQuorum);
    event ExecutionDelayUpdated(uint256 oldDelay, uint256 newDelay);
    event MaxExecutionValueUpdated(uint256 oldMax, uint256 newMax);
    event MaxMembersUpdated(uint256 oldMax, uint256 newMax);
    event AllowedTargetUpdated(address indexed target, bool allowed);
    event MemberAdded(address indexed member);
    event MemberRemoved(address indexed member);

    /// @dev M-19: Strict member check — NO owner() bypass
    modifier onlyMember() {
        require(isMember[msg.sender], "DAO: only members can vote or propose");
        _;
    }

    modifier proposalExists(uint256 _proposalId) {
        require(
            _proposalId > 0 && _proposalId <= proposalCount && proposals[_proposalId].id == _proposalId,
            "DAO: proposal does not exist"
        );
        _;
    }

    constructor(
        uint256 _initialQuorum,
        address _initialOwner,
        uint256 _maxExecutionValue
    ) Ownable(_initialOwner) {
        require(_initialOwner != address(0), "DAO: zero initial owner");
        require(_initialQuorum > 0, "DAO: initial quorum must be > 0");
        minQuorum = _initialQuorum;
        maxExecutionValue = _maxExecutionValue;
    }

    receive() external payable whenNotPaused {
        emit DaoFunded(msg.sender, msg.value);
    }

    // ────────────────────────────────────────────────────────────────────────
    // Membership & Governance Configuration (Multisig Safe / Owner Only)
    // ────────────────────────────────────────────────────────────────────────

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    function addMember(address _member) external onlyOwner {
        require(_member != address(0), "DAO: zero address");
        require(!isMember[_member], "DAO: already a member");
        require(memberCount < maxMembers, "DAO: max members reached");
        isMember[_member] = true;
        memberSinceBlock[_member] = block.number;
        memberCount++;
        emit MemberAdded(_member);
    }

    function removeMember(address _member) external onlyOwner {
        require(isMember[_member], "DAO: not a member");
        isMember[_member] = false;
        delete memberSinceBlock[_member];
        memberCount--;
        emit MemberRemoved(_member);
    }

    function setMinQuorum(uint256 _newQuorum) external onlyOwner {
        require(_newQuorum > 0, "DAO: quorum must be > 0");
        uint256 old = minQuorum;
        minQuorum = _newQuorum;
        emit MinQuorumUpdated(old, _newQuorum);
    }

    function setExecutionDelay(uint256 _newDelay) external onlyOwner {
        require(
            _newDelay >= MIN_EXECUTION_DELAY && _newDelay <= MAX_EXECUTION_DELAY,
            "DAO: invalid execution delay"
        );
        uint256 old = executionDelay;
        executionDelay = _newDelay;
        emit ExecutionDelayUpdated(old, _newDelay);
    }

    function setMaxExecutionValue(uint256 _newMax) external onlyOwner {
        uint256 old = maxExecutionValue;
        maxExecutionValue = _newMax;
        emit MaxExecutionValueUpdated(old, _newMax);
    }

    function setMaxMembers(uint256 _newMax) external onlyOwner {
        require(
            _newMax >= memberCount && _newMax <= ABSOLUTE_MAX_MEMBERS,
            "DAO: invalid max members"
        );
        uint256 old = maxMembers;
        maxMembers = _newMax;
        emit MaxMembersUpdated(old, _newMax);
    }

    function setAllowedTarget(address _target, bool _allowed) external onlyOwner {
        require(_target != address(0), "DAO: zero target address");
        require(_target != address(this), "DAO: self-target forbidden");
        allowedTargets[_target] = _allowed;
        emit AllowedTargetUpdated(_target, _allowed);
    }

    // ────────────────────────────────────────────────────────────────────────
    // Proposal Lifecycle & Constrained On-Chain Executor (D-3 / M-19)
    // ────────────────────────────────────────────────────────────────────────

    /// @notice Creates a signaling-only proposal (no on-chain target call)
    function createProposal(
        string calldata _title,
        bytes32 _dataHash,
        uint256 _durationSeconds
    ) external onlyMember whenNotPaused returns (uint256) {
        return _createProposal(_title, _dataHash, _durationSeconds, address(0), 0, "");
    }

    /// @notice Creates a proposal bound to an allow-listed execution target with capped value (D-3)
    function createExecutableProposal(
        string calldata _title,
        bytes32 _dataHash,
        uint256 _durationSeconds,
        address _target,
        uint256 _value,
        bytes calldata _callData
    ) external onlyMember whenNotPaused returns (uint256) {
        require(_target != address(0), "DAO: zero execution target");
        require(allowedTargets[_target], "DAO: target not allow-listed");
        require(_value <= maxExecutionValue, "DAO: value exceeds maxExecutionValue");
        return _createProposal(_title, _dataHash, _durationSeconds, _target, _value, _callData);
    }

    function _createProposal(
        string calldata _title,
        bytes32 _dataHash,
        uint256 _durationSeconds,
        address _target,
        uint256 _value,
        bytes memory _callData
    ) internal returns (uint256 pid) {
        require(bytes(_title).length > 0, "DAO: title cannot be empty");
        require(_durationSeconds >= MIN_VOTING_DURATION, "DAO: minimum voting duration is 1 hour");

        proposalCount++;
        pid = proposalCount;

        Proposal storage p = proposals[pid];
        p.id = pid;
        p.title = _title;
        p.dataHash = _dataHash;
        p.creator = msg.sender;
        p.startTime = block.timestamp;
        p.endTime = block.timestamp + _durationSeconds;
        p.executionTime = p.endTime + executionDelay;
        p.snapshotBlock = block.number;
        p.quorumSnapshot = minQuorum;
        p.target = _target;
        p.value = _value;
        p.callData = _callData;

        emit ProposalCreated(
            pid,
            _title,
            _dataHash,
            msg.sender,
            p.endTime,
            p.executionTime,
            p.quorumSnapshot,
            _target,
            _value
        );
    }

    /// @notice Casts a 1-member-1-vote ballot. Strictly requires pre-snapshot membership (M-19).
    function castVote(uint256 _proposalId, bool _support)
        external
        onlyMember
        whenNotPaused
        proposalExists(_proposalId)
    {
        Proposal storage p = proposals[_proposalId];
        require(!p.cancelled, "DAO: proposal is cancelled");
        require(!p.executed, "DAO: proposal already executed");
        require(block.timestamp < p.endTime, "DAO: voting period has ended");
        require(!hasVoted[_proposalId][msg.sender], "DAO: already voted on this proposal");
        require(
            memberSinceBlock[msg.sender] > 0 && memberSinceBlock[msg.sender] <= p.snapshotBlock,
            "DAO: membership postdates proposal snapshot"
        );

        hasVoted[_proposalId][msg.sender] = true;

        if (_support) {
            p.yesVotes++;
        } else {
            p.noVotes++;
        }

        emit Voted(_proposalId, msg.sender, _support, p.yesVotes, p.noVotes);
    }

    /// @notice Cancels a proposal: creator may cancel only before any vote; owner (Safe) may cancel
    ///         anytime prior to execution (including during the 24h post-vote execution delay).
    function cancelProposal(uint256 _proposalId) external proposalExists(_proposalId) {
        Proposal storage p = proposals[_proposalId];
        require(msg.sender == p.creator || msg.sender == owner(), "DAO: not authorized to cancel");
        require(!p.executed, "DAO: already executed");
        require(!p.cancelled, "DAO: already cancelled");

        if (msg.sender != owner()) {
            require(block.timestamp < p.endTime, "DAO: voting has ended");
            require(p.yesVotes + p.noVotes == 0, "DAO: cannot cancel after voting has started");
        }

        p.cancelled = true;
        emit ProposalCancelled(_proposalId, msg.sender);
    }

    /// @notice Finalizes a proposal after voting ends, enforcing snapshotted quorum and 24h delay
    ///         for passing proposals before invoking any allow-listed execution target.
    function executeProposal(uint256 _proposalId)
        external
        nonReentrant
        whenNotPaused
        proposalExists(_proposalId)
    {
        Proposal storage p = proposals[_proposalId];
        require(!p.cancelled, "DAO: proposal was cancelled");
        require(!p.executed, "DAO: proposal already executed");
        require(block.timestamp >= p.endTime, "DAO: voting still active");

        uint256 totalVotes = p.yesVotes + p.noVotes;
        require(totalVotes >= p.quorumSnapshot, "DAO: minimum quorum not reached");

        bool didPass = p.yesVotes > p.noVotes;

        if (!didPass) {
            p.executed = true;
            p.passed = false;
            emit ProposalExecuted(_proposalId, false, p.yesVotes, p.noVotes);
            return;
        }

        // D-3: Enforce 24h post-vote execution delay so Multisig Safe can veto malicious actions
        require(block.timestamp >= p.executionTime, "DAO: execution delay active");

        // Re-validate allow-list and value cap at execution time in case Safe revoked a target
        if (p.target != address(0)) {
            require(allowedTargets[p.target], "DAO: target no longer allow-listed");
            require(p.value <= maxExecutionValue, "DAO: value exceeds maxExecutionValue");
            require(address(this).balance >= p.value, "DAO: insufficient DAO balance");
        }

        // Checks-Effects-Interactions: mark executed before external call
        p.executed = true;
        p.passed = true;
        emit ProposalExecuted(_proposalId, true, p.yesVotes, p.noVotes);

        if (p.target != address(0)) {
            // solhint-disable-next-line avoid-low-level-calls
            (bool success, bytes memory returnData) = p.target.call{value: p.value}(p.callData);
            require(success, "DAO: execution call failed");
            emit ProposalActionExecuted(_proposalId, p.target, p.value, returnData);
        }
    }

    function getProposal(uint256 _proposalId)
        external
        view
        proposalExists(_proposalId)
        returns (Proposal memory)
    {
        return proposals[_proposalId];
    }
}
