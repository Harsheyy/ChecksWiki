// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {IBlackCheckAccelerator} from "./interfaces/IBlackCheckAccelerator.sol";
import {IBlkChk} from "./interfaces/IBlkChk.sol";
import {IChecks} from "./interfaces/IChecks.sol";
import {ITokenStrategy} from "./interfaces/ITokenStrategy.sol";
import {Ladder} from "./libraries/Ladder.sol";
import {SafeUnits} from "./libraries/SafeUnits.sol";

/**
✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓
 ✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓
   ✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓
      ✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓
          ✓✓✓✓✓✓✓✓✓✓✓✓
             ✓✓✓✓✓✓
               ✓✓
                ✓
@title  BlackCheckAccelerator
@author Harsh (checks.0xharsh.eth)
@notice Many wallets, one check. Pools ETH from anyone, buys Checks, composites
        them into a single check, deposits it into the Black Check contract, and
        distributes the minted $BLKCHK pro-rata by wei contributed.
@dev    Written after the style of VV's Checks by jalil.eth. Not a VV contract.

        UNAUDITED. NOT DEPLOYED. The reasoning behind every decision here lives
        in contracts/docs/AUDIT-NOTES.md, which is the handoff document; the
        @dev notes below point into it rather than repeat it.

            Inactive ──first deposit──▶ Active (72h) ──execute──▶ Distributed
                                            │
                                            └──window expires──▶ Refunding

        There is no operator. `deposit` activates, `execute` and `expire` are
        both permissionless, and `claim` is pull-based. No participant ever
        depends on anyone's continued cooperation to recover funds.
*/
contract BlackCheckAccelerator is IBlackCheckAccelerator, ReentrancyGuard {
    using SafeUnits for IBlkChk;
    using Ladder for IChecks;

    /// @dev Hardcoded, never parameters: a settable target address is a way to
    ///      redirect pooled funds, and there is no reason to keep that door open.
    IChecks public constant CHECKS = IChecks(0x036721e5A769Cc48B3189EFbb9ccE4471E8A48B1);
    IBlkChk public constant BLKCHK = IBlkChk(0x718477C471B335ee0ca29B9f4b95Edd26d2eDE54);
    address public constant SEAPORT = 0x0000000000000068F116a894984e2DB1123eB395;
    ITokenStrategy public constant TOKEN_STRATEGY =
        ITokenStrategy(0x2090Dc81F42f6ddD8dEaCE0D3C3339017417b0Dc);

    /// @dev Resolved once from checks.0xharsh.eth. A name can be repointed by
    ///      whoever controls the parent; an address cannot.
    address public constant FEE_RECIPIENT = 0xb7b14847a686db0C9bE10c22A203836E47b5EbC5;

    /// @notice $BLKCHK minted by one single check: 1/64 of MAX_SUPPLY.
    uint256 public constant SINGLE_CHECK_UNITS = 15_625_000_000_000_000;

    /// @notice Service fee, in basis points of minted $BLKCHK. See AUDIT-NOTES.
    uint256 public constant FEE_BPS = 100; // 1%

    /// @notice How long a pool has to fund, once its first deposit lands.
    uint256 public constant WINDOW = 3 days;

    /// @notice Priority fee the pool will pay the executor above base fee.
    /// @dev    Caps the obvious attack: call `execute` with an enormous
    ///         `tx.gasprice` and drain the surplus. Five rather than three
    ///         because the sweep is ~18.2M gas — over half a block, and large
    ///         enough that a builder may pass it over at a thin bid. It is not
    ///         time-critical to any particular block, only to the window, so it
    ///         does not need to bid harder than that. See AUDIT-NOTES,
    ///         "Executor gas reimbursement".
    uint256 public constant MAX_PRIORITY_FEE = 5 gwei;

    /// @notice Ceiling on the executor's refund, as a share of what was raised.
    /// @dev    A backstop, not a target. The refund is already bounded by what
    ///         the sweep actually cost and by what the pool has not spent, so
    ///         this cannot hand anyone money they did not burn — it can only
    ///         stop a legitimate sweep from being repaid.
    ///
    ///         Set against the funding target this contract cannot see. A flat
    ///         percentage buffer makes the margin scale with the price of
    ///         checks, while the sweep's gas scales with the size of the bag,
    ///         so a cheap market is exactly where a tight ceiling bites: at a
    ///         6 ETH quote, 900 bps caps the refund below the cost of the
    ///         sweep it is meant to pay for. 1500 leaves room for a gas budget
    ///         computed off-chain from the plan rather than guessed as a
    ///         fraction of the quote. See AUDIT-NOTES.
    uint256 public constant MAX_REFUND_BPS = 1500; // 15%

    /// @dev `divisorIndex` of a single check. Above 5 Checks refuses to
    ///      composite, which is what terminates the ladder.
    uint8 internal constant SINGLE_DIVISOR_INDEX = 6;

    /// @dev Gas the refund accounting itself costs, which `gasleft()` cannot see.
    uint256 internal constant REFUND_OVERHEAD = 40_000;

    /// @dev We use these for persistent storage.
    mapping(uint256 => Pool) internal _pools;
    mapping(uint256 => address[]) internal _holders;
    mapping(uint256 => uint256[]) internal _acquired;

    /// @notice What each address put into a given pool, and whether they took it out.
    mapping(uint256 => mapping(address => uint256)) public depositedWei;
    mapping(uint256 => mapping(address => bool)) public claimed;

    /// @notice The pool accepting deposits.
    /// @dev    Every closed pool is immediately replaced, so a refunding pool
    ///         stays claimable while the product continues.
    uint256 public currentPoolId;

    /// @notice Absolute floor on the deposit that OPENS a position.
    /// @dev    Top-ups are exempt: the floor exists to stop dust positions, not
    ///         dust additions, because every position is an iteration in the
    ///         fee-dust loop at execution. Absolute rather than a share of the
    ///         target, which this contract never learns. See AUDIT-NOTES, "The minimum
    ///      deposit is absolute".
    uint256 public immutable minDepositWei;

    /// @dev Approves BlackCheck once, so `execute` can mint with an id list
    ///      rather than a safeTransferFrom per token.
    constructor(uint256 minDepositWei_) {
        minDepositWei = minDepositWei_;

        CHECKS.setApprovalForAll(address(BLKCHK), true);

        _pools[0].state = State.Inactive;
    }

    /// @notice Contribute ETH to the current pool. The first deposit starts the
    ///         72-hour window.
    /// @dev    The minimum applies only to a deposit that opens a position. A
    ///         holder whose share later falls below it — because the target grew
    ///         — is unaffected, and may top up by any amount.
    function deposit() external payable nonReentrant {
        uint256 id = currentPoolId;
        Pool storage pool = _pools[id];

        // The first deposit starts the clock.
        if (pool.state == State.Inactive) {
            pool.state = State.Active;
            pool.activatedAt = uint64(block.timestamp);

            emit Activated(id, pool.activatedAt);
        } else if (pool.state != State.Active) {
            revert WrongState();
        }

        if (block.timestamp > pool.activatedAt + WINDOW) revert WindowClosed();

        // Only a position's first deposit has to clear the floor.
        uint256 existing = depositedWei[id][msg.sender];
        if (existing == 0) {
            if (msg.value < minDepositWei) revert BelowMinimum();

            _holders[id].push(msg.sender);
        } else if (msg.value == 0) {
            revert BelowMinimum();
        }

        depositedWei[id][msg.sender] = existing + msg.value;
        pool.totalDepositedWei += msg.value;

        emit Deposited(id, msg.sender, msg.value, pool.totalDepositedWei);
    }

    /// @notice Buy the plan, composite it to a single check, mint $BLKCHK, and
    ///         close the pool as Distributed. Callable by anyone.
    /// @param  seaportCalls Raw Seaport fulfilment calldata, one per order.
    /// @param  seaportValues ETH to forward with each call.
    /// @param  tokenWorksIds TokenStrategy-held tokens to buy.
    /// @param  tokenWorksPrices `nftForSale()` price for each, in the same order.
    /// @param  tokenIds Every token the calls above are expected to yield.
    /// @dev    The plan is supplied rather than derived because it names live
    ///         listings, which only exist off-chain. It is not trusted: this
    ///         verifies it owns every `tokenIds` entry afterwards and derives
    ///         the ladder itself. A bad plan wastes the caller's gas and reverts.
    function execute(
        bytes[] calldata seaportCalls,
        uint256[] calldata seaportValues,
        uint256[] calldata tokenWorksIds,
        uint256[] calldata tokenWorksPrices,
        uint256[] calldata tokenIds
    ) external nonReentrant {
        uint256 gasStart = gasleft();
        uint256 id = currentPoolId;

        {
            Pool storage pool = _pools[id];
            if (pool.state != State.Active) revert WrongState();
            if (block.timestamp > pool.activatedAt + WINDOW) revert WindowClosed();
        }

        uint256 unitsBefore = BLKCHK.balanceOf(address(this));

        // Buy the bag, and verify we hold what the plan promised.
        _pools[id].ethSpentWei = _spendWithin(
            _pools[id].totalDepositedWei, seaportCalls, seaportValues, tokenWorksIds, tokenWorksPrices
        );
        _verifyOwned(tokenIds);
        _acquired[id] = tokenIds;

        // Merge it down to one check, and turn that check into everyone's shares.
        uint256 finalId = _runLadder(tokenIds);
        _pools[id].finalTokenId = finalId;
        _mintAndSettle(id, finalId, unitsBefore);

        uint256 refund = _reimburseExecutor(_pools[id], gasStart);

        emit Executed(id, msg.sender, _pools[id].ethSpentWei, _pools[id].blkchkMinted, finalId, refund);

        _openNextPool();
    }

    /// @notice Refund a pool whose window closed without executing.
    /// @dev    Anyone may call: recovery must never depend on a particular
    ///         party acting.
    function expire() external nonReentrant {
        uint256 id = currentPoolId;
        Pool storage pool = _pools[id];

        if (pool.state != State.Active) revert WrongState();
        if (block.timestamp <= pool.activatedAt + WINDOW) revert WindowStillOpen();

        pool.state = State.Refunding;
        pool.closedAt = uint64(block.timestamp);

        emit Expired(id, pool.closedAt);

        _openNextPool();
    }

    /// @notice Withdraw a position: $BLKCHK and surplus ETH from a distributed
    ///         pool, or the deposit in full from a refunding one.
    /// @param  poolId The pool to claim from.
    /// @dev    Pull-based. A push loop over every holder can be griefed by one
    ///         reverting recipient, and it would make `execute` dearer for the
    ///         executor the pool is already reimbursing.
    function claim(uint256 poolId) external nonReentrant {
        Pool storage pool = _pools[poolId];
        if (pool.state != State.Distributed && pool.state != State.Refunding) revert WrongState();

        uint256 stake = depositedWei[poolId][msg.sender];
        if (stake == 0) revert NothingToClaim();
        if (claimed[poolId][msg.sender]) revert AlreadyClaimed();

        claimed[poolId][msg.sender] = true;

        uint256 units;
        uint256 ethOut;
        if (pool.state == State.Distributed) {
            units = (pool.distributableUnits * stake) / pool.totalDepositedWei;

            uint256 surplus = pool.totalDepositedWei - pool.ethSpentWei - pool.executorRefundWei;
            ethOut = (surplus * stake) / pool.totalDepositedWei;
        } else {
            // No fee is ever charged in ETH, so a refund is the deposit whole.
            ethOut = stake;
        }

        if (units > 0) BLKCHK.send(msg.sender, units);
        if (ethOut > 0) {
            (bool ok,) = msg.sender.call{value: ethOut}("");
            if (! ok) revert CallFailed(0);
        }

        emit Claimed(poolId, msg.sender, units, ethOut);
    }

    /// @notice Get a pool and everything settled about it.
    /// @param  poolId The pool to fetch.
    /// @dev    The indexer rebuilds a pool from state rather than logs, because
    ///         Alchemy caps getLogs at a 10-block range. That makes an adequate
    ///         view surface a requirement here, not an indexer detail.
    function getPool(uint256 poolId) external view returns (Pool memory) {
        return _pools[poolId];
    }

    /// @notice Every address holding a position in a pool.
    function holders(uint256 poolId) external view returns (address[] memory) {
        return _holders[poolId];
    }

    /// @notice How many positions a pool carries.
    function holderCount(uint256 poolId) external view returns (uint256) {
        return _holders[poolId].length;
    }

    /// @notice The bag a pool bought.
    function acquiredTokenIds(uint256 poolId) external view returns (uint256[] memory) {
        return _acquired[poolId];
    }

    /// @notice When a pool's window closes. Zero while it is Inactive.
    function windowEndsAt(uint256 poolId) external view returns (uint256) {
        Pool storage pool = _pools[poolId];

        return pool.activatedAt == 0 ? 0 : pool.activatedAt + WINDOW;
    }

    /// @dev Checks arrive during `execute` and never leave except into
    ///      BlackCheck. Rejecting everything else keeps this from becoming an
    ///      unrelated NFT's resting place.
    function onERC721Received(address, address, uint256, bytes calldata) external view returns (bytes4) {
        if (msg.sender != address(CHECKS)) revert BadTarget();

        return this.onERC721Received.selector;
    }

    /// @dev Buys the plan, refusing to spend more than this pool raised.
    ///      Checked twice: before, so an unaffordable plan fails without burning
    ///      gas on fills, and after, because the declared prices are the
    ///      caller's claim and the balance delta is the fact. See AUDIT-NOTES,
    ///      "Per-pool ETH isolation".
    function _spendWithin(
        uint256 raised,
        bytes[] calldata seaportCalls,
        uint256[] calldata seaportValues,
        uint256[] calldata tokenWorksIds,
        uint256[] calldata tokenWorksPrices
    ) internal returns (uint256 spent) {
        uint256 planned = _sum(seaportValues) + _sum(tokenWorksPrices);
        if (planned > raised) revert Overspend(planned, raised);

        spent = _buy(seaportCalls, seaportValues, tokenWorksIds, tokenWorksPrices);

        if (spent > raised) revert Overspend(spent, raised);
    }

    /// @dev Spends pool ETH at the two whitelisted venues and reports the total.
    ///      No generic call with caller-supplied target: an arbitrary target
    ///      plus arbitrary calldata is a withdrawal path wearing a costume.
    function _buy(
        bytes[] calldata seaportCalls,
        uint256[] calldata seaportValues,
        uint256[] calldata tokenWorksIds,
        uint256[] calldata tokenWorksPrices
    ) internal returns (uint256 spent) {
        uint256 balanceBefore = address(this).balance;

        for (uint256 i; i < seaportCalls.length;) {
            (bool ok,) = SEAPORT.call{value: seaportValues[i]}(seaportCalls[i]);
            if (! ok) revert CallFailed(i);

            unchecked { ++i; }
        }

        for (uint256 i; i < tokenWorksIds.length;) {
            TOKEN_STRATEGY.sellTargetNFT{value: tokenWorksPrices[i]}(tokenWorksIds[i]);

            unchecked { ++i; }
        }

        spent = balanceBefore - address(this).balance;
    }

    /// @dev Ownership is checked, never assumed. A fill can succeed at the call
    ///      level and deliver nothing, and the ladder would then composite a set
    ///      the pool does not hold.
    function _verifyOwned(uint256[] calldata tokenIds) internal view {
        for (uint256 i; i < tokenIds.length;) {
            if (! CHECKS.ownedBy(address(this), tokenIds[i])) revert NotOwned(tokenIds[i]);

            unchecked { ++i; }
        }
    }

    /// @dev The deterministic ladder, derived on-chain from the tokens held.
    ///
    ///      Rung by rung, `divisorIndex` 0 → 5: take the tokens at that tier,
    ///      sort ascending, pair adjacent, and composite each pair keeping the
    ///      lower id. Nothing is submitted and nothing is trusted — Checks
    ///      reverts when two divisor indices differ, and deriving the ladder
    ///      rather than accepting one removes that failure mode entirely.
    ///
    ///      A bag whose tier weights sum to 64 always leaves an even pool at
    ///      every rung, so nothing is ever stranded. An odd pool means the plan
    ///      was malformed, and `LadderStalled` says so rather than looping.
    function _runLadder(uint256[] calldata tokenIds) internal returns (uint256) {
        uint256[] memory live = Ladder.sorted(tokenIds);

        for (uint8 divisor; divisor <= 5;) {
            uint256[] memory rung = CHECKS.atDivisor(address(this), live, divisor);

            if (rung.length > 0) {
                if (rung.length % 2 != 0) revert LadderStalled();

                (uint256[] memory keeps, uint256[] memory burns) = Ladder.pairs(rung);
                CHECKS.compositeMany(keeps, burns);
            }

            unchecked { ++divisor; }
        }

        // Whatever now sits at the single tier is the answer. The lowest id in
        // the bag always survives, but this reads it back from the chain rather
        // than asserting the arithmetic.
        uint256[] memory singles =
            CHECKS.atDivisor(address(this), Ladder.sorted(tokenIds), SINGLE_DIVISOR_INDEX);
        if (singles.length != 1) revert LadderStalled();

        return singles[0];
    }

    /// @dev Mints $BLKCHK against the surviving check, then splits it.
    ///
    ///      The pot pro-rata divides is the nominal net. The fee is the nominal
    ///      fee PLUS whatever truncation leaves behind, so shares and fee always
    ///      add back up to exactly what was minted. Deriving the pot from the
    ///      dust-inclusive fee instead would shrink every share by the dust and
    ///      silently under-distribute. See AUDIT-NOTES.
    function _mintAndSettle(uint256 id, uint256 finalId, uint256 unitsBefore) internal {
        uint256[] memory toMint = new uint256[](1);
        toMint[0] = finalId;

        // The bag becomes one check here, and the check becomes everyone's.
        BLKCHK.mint(toMint);

        uint256 minted = BLKCHK.balanceOf(address(this)) - unitsBefore;
        if (minted < SINGLE_CHECK_UNITS) revert MintTooSmall(minted);

        uint256 pot = minted - (minted * FEE_BPS) / 10_000;

        uint256 handedOut;
        address[] storage holderList = _holders[id];
        uint256 total = _pools[id].totalDepositedWei;
        for (uint256 i; i < holderList.length;) {
            handedOut += (pot * depositedWei[id][holderList[i]]) / total;

            unchecked { ++i; }
        }

        Pool storage pool = _pools[id];
        pool.blkchkMinted = minted;
        pool.distributableUnits = pot;
        pool.feeUnits = minted - handedOut;
        pool.state = State.Distributed;
        pool.closedAt = uint64(block.timestamp);

        BLKCHK.send(FEE_RECIPIENT, minted - handedOut);
    }

    /// @dev Pays the executor back for the sweep, out of pool funds. Bounded
    ///      three ways, because this is the one path that sends ETH to an
    ///      arbitrary caller: by gas price, by a share of the raise, and by what
    ///      is actually unspent. Anything the caps disallow is simply not paid;
    ///      the sweep still succeeds. The economics are in AUDIT-NOTES,
    ///      under "Executor gas reimbursement".
    function _reimburseExecutor(Pool storage pool, uint256 gasStart) internal returns (uint256) {
        uint256 gasUsed = gasStart - gasleft() + REFUND_OVERHEAD;

        uint256 price = block.basefee + MAX_PRIORITY_FEE;
        if (tx.gasprice < price) price = tx.gasprice;

        uint256 refund = gasUsed * price;

        uint256 byShare = (pool.totalDepositedWei * MAX_REFUND_BPS) / 10_000;
        if (refund > byShare) refund = byShare;

        uint256 unspent = pool.totalDepositedWei - pool.ethSpentWei;
        if (refund > unspent) refund = unspent;

        if (refund == 0) return 0;

        pool.executorRefundWei = refund;

        (bool ok,) = msg.sender.call{value: refund}("");
        if (! ok) revert CallFailed(type(uint256).max);

        return refund;
    }

    /// @dev A closed pool is replaced immediately, so claims on it stay open
    ///      while the next one funds.
    function _openNextPool() internal {
        currentPoolId += 1;

        _pools[currentPoolId].state = State.Inactive;
    }

    function _sum(uint256[] calldata values) internal pure returns (uint256 total) {
        for (uint256 i; i < values.length;) {
            total += values[i];

            unchecked { ++i; }
        }
    }

    /// @dev No receive/fallback. ETH enters through `deposit` only, so the
    ///      accounting can never disagree with the balance by an unexplained
    ///      donation. Refunds from a partially-filled Seaport order would be
    ///      rejected — orders must be filled exactly.
}
