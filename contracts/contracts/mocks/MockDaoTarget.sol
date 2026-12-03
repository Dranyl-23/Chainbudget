// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title MockDaoTarget (Test Mock Only)
/// @notice Records allow-listed execution calls from ChainBudgetDAO for test verification.
contract MockDaoTarget {
    uint256 public lastAmount;
    string public lastMemo;
    uint256 public totalReceived;
    uint256 public callCount;

    event TargetDisbursementRecorded(address indexed caller, uint256 value, string memo);

    function recordDisbursement(string calldata memo) external payable returns (uint256) {
        lastAmount = msg.value;
        lastMemo = memo;
        totalReceived += msg.value;
        callCount++;
        emit TargetDisbursementRecorded(msg.sender, msg.value, memo);
        return callCount;
    }

    receive() external payable {
        totalReceived += msg.value;
        callCount++;
    }
}
