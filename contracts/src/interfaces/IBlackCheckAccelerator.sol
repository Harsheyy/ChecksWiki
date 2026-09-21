// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title  IBlackCheckAccelerator
/// @notice The shape of a pool, and everything it can announce or refuse.
interface IBlackCheckAccelerator {

    enum State {
        Inactive,   // Waiting for its first deposit. Waits indefinitely.
        Active,     // Funding, with a 72-hour window running.
        Distributed,// Swept and settled. Claims pay units and surplus.
        Refunding   // The window closed unswept. Claims pay deposits back whole.
    }

    struct Pool {
        State state;
        uint64 activatedAt;         // When the window started. 0 while Inactive.
        uint64 closedAt;            // When it settled, either way.
        uint256 totalDepositedWei;  // What the pool raised.
        uint256 ethSpentWei;        // What the fills actually cost.
        uint256 executorRefundWei;  // What the sweep's caller was paid back.
        uint256 blkchkMinted;       // Units the deposit produced, gross.
        uint256 feeUnits;           // The service fee, plus truncation dust.
        uint256 distributableUnits; // The pot `claim` divides. Held rather than
                                    // derived, so a later change to the fee
                                    // cannot restate what depositors are owed.
        uint256 finalTokenId;       // The single check that went into BlackCheck.
    }

    event Activated(uint256 indexed poolId, uint64 at);
    event Deposited(uint256 indexed poolId, address indexed who, uint256 amount, uint256 total);
    event Executed(
        uint256 indexed poolId,
        address indexed executor,
        uint256 ethSpentWei,
        uint256 blkchkMinted,
        uint256 finalTokenId,
        uint256 executorRefundWei
    );
    event Expired(uint256 indexed poolId, uint64 at);
    event Claimed(uint256 indexed poolId, address indexed who, uint256 units, uint256 ethWei);

    error WrongState();
    error WindowClosed();
    error WindowStillOpen();
    error BelowMinimum();
    error NothingToClaim();
    error AlreadyClaimed();
    error NotOwned(uint256 tokenId);
    error MintTooSmall(uint256 minted);
    error LadderStalled();
    error CallFailed(uint256 index);
    error BadTarget();
    error Overspend(uint256 cost, uint256 raised);
}
