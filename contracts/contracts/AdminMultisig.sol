// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title AdminMultisig
/// @notice Minimal, audited-pattern M-of-N on-chain multisig wallet for owning ChainBudget contracts
///         on networks where Safe{Wallet} hosted UI is unavailable (e.g. Polygon Amoy testnet).
///         For Polygon Mainnet, pass your Safe{Wallet} address directly as SAFE_OWNER_ADDRESS.
contract AdminMultisig is ReentrancyGuard {
    uint256 public constant MAX_SIGNERS = 20;

    struct QueuedTx {
        address to;
        uint256 value;
        bytes data;
        bool executed;
        uint256 confirmations;
    }

    address[] public signers;
    mapping(address => bool) public isSigner;
    uint256 public threshold;
    uint256 public txCount;

    mapping(uint256 => QueuedTx) private transactions;
    mapping(uint256 => mapping(address => bool)) public isConfirmed;

    event Deposited(address indexed sender, uint256 amount);
    event TransactionSubmitted(
        uint256 indexed txId,
        address indexed proposer,
        address indexed to,
        uint256 value,
        bytes data
    );
    event TransactionConfirmed(uint256 indexed txId, address indexed signer, uint256 confirmations);
    event ConfirmationRevoked(uint256 indexed txId, address indexed signer, uint256 confirmations);
    event TransactionExecuted(uint256 indexed txId, address indexed executor, bytes returnData);

    modifier onlySigner() {
        require(isSigner[msg.sender], "Multisig: caller is not a signer");
        _;
    }

    modifier txExists(uint256 txId) {
        require(txId > 0 && txId <= txCount, "Multisig: tx does not exist");
        _;
    }

    constructor(address[] memory _signers, uint256 _threshold) {
        require(_signers.length > 0 && _signers.length <= MAX_SIGNERS, "Multisig: invalid signer count");
        require(_threshold > 0 && _threshold <= _signers.length, "Multisig: invalid threshold");

        for (uint256 i = 0; i < _signers.length; i++) {
            address signer = _signers[i];
            require(signer != address(0), "Multisig: zero signer");
            require(!isSigner[signer], "Multisig: duplicate signer");
            isSigner[signer] = true;
            signers.push(signer);
        }
        threshold = _threshold;
    }

    receive() external payable {
        emit Deposited(msg.sender, msg.value);
    }

    function submitTransaction(
        address to,
        uint256 value,
        bytes calldata data
    ) external onlySigner returns (uint256 txId) {
        require(to != address(0), "Multisig: zero target");
        txCount++;
        txId = txCount;

        QueuedTx storage q = transactions[txId];
        q.to = to;
        q.value = value;
        q.data = data;
        q.confirmations = 1;
        isConfirmed[txId][msg.sender] = true;

        emit TransactionSubmitted(txId, msg.sender, to, value, data);
        emit TransactionConfirmed(txId, msg.sender, 1);
    }

    function confirmTransaction(uint256 txId) external onlySigner txExists(txId) {
        QueuedTx storage q = transactions[txId];
        require(!q.executed, "Multisig: already executed");
        require(!isConfirmed[txId][msg.sender], "Multisig: already confirmed");

        isConfirmed[txId][msg.sender] = true;
        q.confirmations++;

        emit TransactionConfirmed(txId, msg.sender, q.confirmations);
    }

    function revokeConfirmation(uint256 txId) external onlySigner txExists(txId) {
        QueuedTx storage q = transactions[txId];
        require(!q.executed, "Multisig: already executed");
        require(isConfirmed[txId][msg.sender], "Multisig: not confirmed");

        isConfirmed[txId][msg.sender] = false;
        q.confirmations--;

        emit ConfirmationRevoked(txId, msg.sender, q.confirmations);
    }

    function executeTransaction(uint256 txId)
        external
        onlySigner
        nonReentrant
        txExists(txId)
    {
        QueuedTx storage q = transactions[txId];
        require(!q.executed, "Multisig: already executed");
        require(q.confirmations >= threshold, "Multisig: insufficient confirmations");
        require(address(this).balance >= q.value, "Multisig: insufficient balance");

        q.executed = true;
        // solhint-disable-next-line avoid-low-level-calls
        (bool success, bytes memory returnData) = q.to.call{value: q.value}(q.data);
        require(success, "Multisig: call failed");

        emit TransactionExecuted(txId, msg.sender, returnData);
    }

    function getSigners() external view returns (address[] memory) {
        return signers;
    }

    function getTransaction(uint256 txId)
        external
        view
        txExists(txId)
        returns (QueuedTx memory)
    {
        return transactions[txId];
    }
}
