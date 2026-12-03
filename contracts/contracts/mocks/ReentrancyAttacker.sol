// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

interface IChainBudgetReenter {
    function executeTransaction(uint256 txId) external;
    function releaseEscrow(uint256 txId) external;
}

interface ITreasuryReenter {
    function executeWithSignatures(
        string memory action,
        string memory txId,
        string memory amountStr,
        uint256 amountWei,
        string memory description,
        address payable to,
        uint256 deadline,
        bytes[] calldata signatures
    ) external;
}

interface IDaoReenter {
    function executeProposal(uint256 _proposalId) external;
}

/// @title ReentrancyAttacker (Test Mock Only)
/// @notice Attempts reentrancy on ETH receipt against ChainBudget, ChainBudgetTreasury, and ChainBudgetDAO.
contract ReentrancyAttacker {
    enum Mode {
        None,
        ChainBudgetExecute,
        ChainBudgetReleaseEscrow,
        DaoExecute
    }

    Mode public mode;
    address public target;
    uint256 public targetId;
    uint256 public attackAttempts;
    bool public reentrancySucceeded;

    function configure(Mode _mode, address _target, uint256 _targetId) external {
        mode = _mode;
        target = _target;
        targetId = _targetId;
        attackAttempts = 0;
        reentrancySucceeded = false;
    }

    function executeAction() external payable {
        _tryReenter();
    }

    receive() external payable {
        _tryReenter();
    }

    function _tryReenter() internal {
        if (mode == Mode.None || attackAttempts > 0) return;
        attackAttempts++;
        bool ok;
        if (mode == Mode.ChainBudgetExecute) {
            (ok, ) = target.call(
                abi.encodeWithSelector(IChainBudgetReenter.executeTransaction.selector, targetId)
            );
        } else if (mode == Mode.ChainBudgetReleaseEscrow) {
            (ok, ) = target.call(
                abi.encodeWithSelector(IChainBudgetReenter.releaseEscrow.selector, targetId)
            );
        } else if (mode == Mode.DaoExecute) {
            (ok, ) = target.call(
                abi.encodeWithSelector(IDaoReenter.executeProposal.selector, targetId)
            );
        }
        if (ok) {
            reentrancySucceeded = true;
        }
    }
}
