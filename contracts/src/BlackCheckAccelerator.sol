// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/**
 * @title  BlackCheckAccelerator
 * @notice Pools ETH from anyone, buys Checks, composites them into a single
 *         check, deposits it into the Black Check contract, and distributes
 *         the minted $BLKCHK pro-rata by wei contributed.
 *
 * @dev    UNAUDITED. NOT DEPLOYED. Written against
 *         docs/superpowers/specs/2026-08-17-accelerator-lifecycle-design.md.
 *
 * ── Lifecycle ────────────────────────────────────────────────────────────────
 *
 *      Inactive ──first deposit──▶ Active (72h) ──execute──▶ Distributed
 *                                      │
 *                                      └──window expires──▶ Refunding
 *
 * There is no operator. `deposit` activates, `execute` and `expire` are both
 * permissionless, and `claim` is pull-based. No participant ever depends on
 * anyone's continued cooperation to recover funds.
 *
 * ── Notes for the audit ──────────────────────────────────────────────────────
 *
 * Four things deliberately differ from the spec, each flagged at its site:
 *
 * 1. MINIMUM DEPOSIT IS ABSOLUTE, NOT 1% OF THE TARGET. The spec wants the
 *    minimum to float at 1% of the live funding target. The target is
 *    `checkmath quote × (1 + buffer)`, and the quote lives off-chain — this
 *    contract never learns it (spec open item 5). A floating minimum would
 *    therefore need an oracle, and an oracle that can raise the minimum is an
 *    oracle that can lock out depositors. So the floor is an immutable wei
 *    amount and the 1% figure is UI guidance. See `minDepositWei`.
 *
 * 2. EXECUTION IS PERMISSIONLESS, NOT AUTOMATIC. The spec says the deposit
 *    that crosses the funding threshold triggers the sweep. It cannot: the
 *    sweep needs Seaport calldata, which is built off-chain against live
 *    listings. `execute` is instead open to anyone and reimburses its caller's
 *    gas, so the incentive to call it exists without a privileged role.
 *
 * 3. THE EXECUTOR'S GAS IS REIMBURSED FROM THE POOL. Measured at ~18M gas for
 *    a 64-fill sweep (test/AcceleratorSweepGas.t.sol), which is ~0.18 ETH at
 *    10 gwei. Charging that to whoever happens to cross the line would make
 *    depositors stall at 99% forever. The buffer — 10% over quote for a
 *    ladder, 3% for a single — exists to cover exactly this, so the cost is
 *    socialised across depositors rather than falling on one. Bounded three
 *    ways; see `_reimburseExecutor`.
 *
 * 4. THE FEE IS DENOMINATED IN $BLKCHK, NOT ETH. 1% of what was minted, plus
 *    truncation dust. A refunding pool returns every deposit whole.
 *
 * ── Known external risks, not mitigable here ─────────────────────────────────
 *
 * - `BlackCheck.exchange(checkId)` is permissionless: anyone holding 1/64 of
 *   supply can pull our deposited check straight back out. That is the Black
 *   Check contract's design, and it applies to every depositor equally.
 * - `BlackCheck.MAX_SUPPLY` is hard and shared. A third-party deposit can
 *   exhaust it mid-window, after which `execute` reverts and the pool can only
 *   expire into `Refunding`. Depositors get everything back.
 * - The pool's intent is public, so its listings can be front-run and relisted
 *   higher. `execute` simply reverts and the plan is rebuilt; a determined
 *   actor can hold a pool short at modest cost. Not solvable on-chain.
 */

interface IChecks {
    struct StoredCheck {
        uint16[6] composites;
        uint8[5] colorBands;
        uint8[5] gradients;
        uint8 divisorIndex;
        uint32 epoch;
        uint16 seed;
        uint24 day;
    }

    struct Check {
        StoredCheck stored;
        bool isRevealed;
        uint256 seed;
        uint8 checksCount;
        bool hasManyChecks;
        uint16 composite;
        bool isRoot;
        uint8 colorBand;
        uint8 gradient;
        uint8 direction;
        uint8 speed;
    }

    function getCheck(uint256 tokenId) external view returns (Check memory);
    function ownerOf(uint256 tokenId) external view returns (address);
    function compositeMany(uint256[] calldata tokenIds, uint256[] calldata burnIds) external;
    function setApprovalForAll(address operator, bool approved) external;
}

interface IBlkChk {
    function mint(uint256[] calldata tokenIds) external;
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
}

/// @dev Return values are checked rather than ignored. $BLKCHK returns a bool
///      like any ERC20, and a silent `false` here would mean a holder's claim
///      is marked settled while paying them nothing.
library SafeUnits {
    error TransferFailed(address to, uint256 amount);

    function send(IBlkChk token, address to, uint256 amount) internal {
        if (!token.transfer(to, amount)) revert TransferFailed(to, amount);
    }
}

/**
 * @dev `sellTargetNFT` takes ONE argument, with the price sent as `value`.
 *
 * Etherscan's write tab renders a synthetic `payableAmount (ether)` field above
 * a payable function's real inputs, and transcribing that as a parameter yields
 * a two-arg selector (0x7d7e5e66) that does not exist on the deployed
 * implementation — every call using it reverts. The live proxy's implementation
 * carries 0x24abf962 = sellTargetNFT(uint256). This contract had the two-arg
 * form until a fork test against the real vault caught it.
 */
interface ITokenStrategy {
    function nftForSale(uint256 tokenId) external view returns (uint256);
    function sellTargetNFT(uint256 tokenId) external payable;
}

contract BlackCheckAccelerator is ReentrancyGuard {
    using SafeUnits for IBlkChk;

    // ── Immutable wiring ─────────────────────────────────────────────────────
    // Hardcoded, never parameters: a settable target address is a way to
    // redirect pooled funds, and there is no reason to keep that door open.

    IChecks public constant CHECKS = IChecks(0x036721e5A769Cc48B3189EFbb9ccE4471E8A48B1);
    IBlkChk public constant BLKCHK = IBlkChk(0x718477C471B335ee0ca29B9f4b95Edd26d2eDE54);
    address public constant SEAPORT = 0x0000000000000068F116a894984e2DB1123eB395;
    ITokenStrategy public constant TOKEN_STRATEGY =
        ITokenStrategy(0x2090Dc81F42f6ddD8dEaCE0D3C3339017417b0Dc);

    /// Resolved once from checks.0xharsh.eth. An ENS name can be repointed by
    /// whoever controls the parent; an address cannot.
    address public constant FEE_RECIPIENT = 0xb7b14847a686db0C9bE10c22A203836E47b5EbC5;

    /// $BLKCHK minted by one single check: 1/64 of MAX_SUPPLY.
    uint256 public constant SINGLE_CHECK_UNITS = 15_625_000_000_000_000;

    /// Service fee, in basis points of minted $BLKCHK.
    uint256 public constant FEE_BPS = 100; // 1%

    uint256 public constant WINDOW = 3 days;

    /// `divisorIndex` of a single check. Above 5 the contract refuses to
    /// composite, which is what terminates the ladder.
    uint8 internal constant SINGLE_DIVISOR_INDEX = 6;

    // ── Executor reimbursement bounds ────────────────────────────────────────

    /// Priority fee the pool will pay above base fee. Caps the obvious attack:
    /// call `execute` with an enormous `tx.gasprice` and drain the surplus.
    uint256 public constant MAX_PRIORITY_FEE = 3 gwei;

    /// Hard ceiling on the refund as a share of what the pool raised, so a
    /// pathological gas market cannot eat the depositors' surplus.
    uint256 public constant MAX_REFUND_BPS = 500; // 5%

    /// Gas the refund accounting itself costs, which `gasleft()` cannot see.
    uint256 internal constant REFUND_OVERHEAD = 40_000;

    // ── Storage ──────────────────────────────────────────────────────────────

    enum State {
        Inactive,
        Active,
        Distributed,
        Refunding
    }

    struct Pool {
        State state;
        uint64 activatedAt;
        uint64 closedAt;
        uint256 totalDepositedWei;
        uint256 ethSpentWei;
        uint256 executorRefundWei;
        uint256 blkchkMinted;
        uint256 feeUnits;
        /// The pot `claim` divides. Held explicitly rather than derived so a
        /// later change to the fee cannot restate what depositors are owed.
        uint256 distributableUnits;
        uint256 finalTokenId;
    }

    mapping(uint256 => Pool) internal _pools;
    mapping(uint256 => address[]) internal _holders;
    mapping(uint256 => mapping(address => uint256)) public depositedWei;
    mapping(uint256 => mapping(address => bool)) public claimed;
    mapping(uint256 => uint256[]) internal _acquired;

    /// The pool accepting deposits. Every closed pool is immediately replaced,
    /// so a refunding pool stays claimable while the product continues.
    uint256 public currentPoolId;

    /// Absolute floor on the deposit that OPENS a position. Top-ups are exempt:
    /// the floor exists to stop dust positions, not dust additions, because
    /// every position is an iteration in the fee-dust loop at execution.
    uint256 public immutable minDepositWei;

    // ── Events ───────────────────────────────────────────────────────────────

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

    // ── Errors ───────────────────────────────────────────────────────────────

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

    constructor(uint256 minDepositWei_) {
        minDepositWei = minDepositWei_;
        // One-time approval so `execute` can use BLKCHK.mint(ids) rather than
        // a safeTransferFrom per token.
        CHECKS.setApprovalForAll(address(BLKCHK), true);
        _pools[0].state = State.Inactive;
    }

    // ── Deposits ─────────────────────────────────────────────────────────────

    /**
     * @notice Contribute ETH to the current pool. The first deposit starts the
     *         72-hour window.
     * @dev    The minimum applies only to a deposit that opens a position. A
     *         holder whose share later falls below it — because the target
     *         grew — is unaffected, and may top up by any amount.
     */
    function deposit() external payable nonReentrant {
        uint256 id = currentPoolId;
        Pool storage p = _pools[id];

        if (p.state == State.Inactive) {
            p.state = State.Active;
            p.activatedAt = uint64(block.timestamp);
            emit Activated(id, p.activatedAt);
        } else if (p.state != State.Active) {
            revert WrongState();
        }

        if (block.timestamp > p.activatedAt + WINDOW) revert WindowClosed();

        uint256 existing = depositedWei[id][msg.sender];
        if (existing == 0) {
            if (msg.value < minDepositWei) revert BelowMinimum();
            _holders[id].push(msg.sender);
        } else if (msg.value == 0) {
            revert BelowMinimum();
        }

        depositedWei[id][msg.sender] = existing + msg.value;
        p.totalDepositedWei += msg.value;

        emit Deposited(id, msg.sender, msg.value, p.totalDepositedWei);
    }

    // ── Execution ────────────────────────────────────────────────────────────

    /**
     * @notice Buy the plan, composite it to a single check, mint $BLKCHK, and
     *         close the pool as Distributed. Callable by anyone.
     *
     * @param  seaportCalls  Raw Seaport fulfilment calldata, one per order.
     * @param  seaportValues ETH to forward with each call.
     * @param  tokenWorksIds TokenStrategy-held tokens to buy.
     * @param  tokenWorksPrices `nftForSale()` price for each, in the same order.
     * @param  tokenIds      Every token the calls above are expected to yield.
     *
     * @dev    The plan is supplied rather than derived because it names live
     *         listings, which only exist off-chain. It is not trusted: the
     *         contract verifies it owns every `tokenIds` entry afterwards, and
     *         derives the composite ladder itself from the tokens it holds. A
     *         caller who supplies a bad plan wastes their own gas and reverts.
     */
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
            Pool storage p = _pools[id];
            if (p.state != State.Active) revert WrongState();
            if (block.timestamp > p.activatedAt + WINDOW) revert WindowClosed();
        }

        uint256 unitsBefore = BLKCHK.balanceOf(address(this));

        /**
         * A pool may only spend its own money.
         *
         * The contract holds every pool's ETH in one balance: deposits for the
         * pool that is funding, plus surplus and refunds that earlier pools'
         * depositors have not claimed yet. Claims are pull-based, so those
         * balances can sit here indefinitely — and nothing about
         * `address(this).balance` distinguishes them.
         *
         * Without this check a pool that raised 6 ETH could fill a 6.7 ETH
         * plan, paying the difference out of money that belongs to people who
         * simply had not claimed. It reverted anyway, but only because the
         * refund arithmetic below underflowed — protection by accident, which
         * disappears the moment someone reorders these lines. Checked twice:
         * before, so an unaffordable plan fails without burning gas on fills,
         * and after, because the declared prices are the caller's claim and
         * the balance delta is the fact.
         */
        _pools[id].ethSpentWei = _spendWithin(
            _pools[id].totalDepositedWei, seaportCalls, seaportValues, tokenWorksIds, tokenWorksPrices
        );
        _verifyOwned(tokenIds);
        _acquired[id] = tokenIds;

        uint256 finalId = _runLadder(tokenIds);
        _pools[id].finalTokenId = finalId;

        _mintAndSettle(id, finalId, unitsBefore);

        uint256 refund = _reimburseExecutor(_pools[id], gasStart);
        emit Executed(id, msg.sender, _pools[id].ethSpentWei, _pools[id].blkchkMinted, finalId, refund);
        _openNextPool();
    }

    function _sum(uint256[] calldata values) internal pure returns (uint256 total) {
        for (uint256 i; i < values.length; i++) total += values[i];
    }

    /// @dev Buys the plan, refusing to spend more than this pool raised.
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
        // The declared prices are the caller's claim; the balance delta is the
        // fact. A venue that charged more than it was told to must not be paid
        // out of another pool's money.
        if (spent > raised) revert Overspend(spent, raised);
    }

    /**
     * @dev Spends pool ETH at the two whitelisted venues and reports the total.
     *
     * No generic call with caller-supplied target: an arbitrary target plus
     * arbitrary calldata is a withdrawal path wearing a costume. Seaport and
     * the TokenStrategy vault are constants.
     */
    function _buy(
        bytes[] calldata seaportCalls,
        uint256[] calldata seaportValues,
        uint256[] calldata tokenWorksIds,
        uint256[] calldata tokenWorksPrices
    ) internal returns (uint256 spent) {
        uint256 balanceBefore = address(this).balance;

        for (uint256 i; i < seaportCalls.length; i++) {
            (bool ok,) = SEAPORT.call{value: seaportValues[i]}(seaportCalls[i]);
            if (!ok) revert CallFailed(i);
        }
        for (uint256 i; i < tokenWorksIds.length; i++) {
            TOKEN_STRATEGY.sellTargetNFT{value: tokenWorksPrices[i]}(tokenWorksIds[i]);
        }

        spent = balanceBefore - address(this).balance;
    }

    /**
     * @dev Ownership is checked, never assumed. A fill can succeed at the call
     *     level and deliver nothing, and the ladder would then composite a set
     *     the pool does not actually hold.
     */
    function _verifyOwned(uint256[] calldata tokenIds) internal view {
        for (uint256 i; i < tokenIds.length; i++) {
            if (!_ownedHere(tokenIds[i])) revert NotOwned(tokenIds[i]);
        }
    }

    /**
     * @dev Whether this contract holds `tokenId` right now.
     *
     * `ownerOf` REVERTS with ERC721__InvalidToken for a burned or nonexistent
     * token rather than returning the zero address — and by the second rung of
     * the ladder most of the bag has been burned by merges. Calling it bare
     * would therefore revert the entire sweep. The catch turns "no such token"
     * into the boolean the callers actually want.
     */
    function _ownedHere(uint256 tokenId) internal view returns (bool) {
        try CHECKS.ownerOf(tokenId) returns (address owner) {
            return owner == address(this);
        } catch {
            return false;
        }
    }

    /**
     * @dev Mints $BLKCHK against the surviving check, then splits it.
     *
     * The pot pro-rata divides is the nominal net. The fee is the nominal fee
     * PLUS whatever truncation leaves behind, so shares and fee always add back
     * up to exactly what was minted. Deriving the pot from the dust-inclusive
     * fee instead would shrink every share by the dust and silently
     * under-distribute — a bug this design had until a property test caught it
     * in the TypeScript mirror of this arithmetic.
     */
    function _mintAndSettle(uint256 id, uint256 finalId, uint256 unitsBefore) internal {
        uint256[] memory toMint = new uint256[](1);
        toMint[0] = finalId;
        BLKCHK.mint(toMint);

        uint256 minted = BLKCHK.balanceOf(address(this)) - unitsBefore;
        if (minted < SINGLE_CHECK_UNITS) revert MintTooSmall(minted);

        uint256 pot = minted - (minted * FEE_BPS) / 10_000;

        uint256 handedOut;
        address[] storage hs = _holders[id];
        uint256 total = _pools[id].totalDepositedWei;
        for (uint256 i; i < hs.length; i++) {
            handedOut += (pot * depositedWei[id][hs[i]]) / total;
        }

        Pool storage p = _pools[id];
        p.blkchkMinted = minted;
        p.distributableUnits = pot;
        p.feeUnits = minted - handedOut;
        p.state = State.Distributed;
        p.closedAt = uint64(block.timestamp);

        BLKCHK.send(FEE_RECIPIENT, minted - handedOut);
    }

    /**
     * @dev The deterministic ladder, derived on-chain from the tokens held.
     *
     * Rung by rung, `divisorIndex` 0 → 5: take the tokens at that tier, union
     * them with the survivors carried up from the rung below, sort ascending,
     * pair adjacent, and composite each pair keeping the lower id. Nothing is
     * submitted and nothing is trusted.
     *
     * Same-tier pairing is not a convention here — `_tokenOperation` reverts
     * with `NotAllowed()` when the two divisor indices differ, which would
     * revert this whole transaction. Deriving the ladder rather than accepting
     * one removes that failure mode entirely.
     *
     * A bag whose tier weights sum to 64 always leaves an even pool at every
     * rung, so nothing is ever stranded. An odd pool means the plan was
     * malformed, and `LadderStalled` says so rather than looping forever.
     */
    function _runLadder(uint256[] calldata tokenIds) internal returns (uint256) {
        uint256[] memory live = _sorted(tokenIds);

        for (uint8 divisor; divisor <= 5; divisor++) {
            uint256[] memory rung = _atDivisor(live, divisor);
            if (rung.length == 0) continue;
            if (rung.length % 2 != 0) revert LadderStalled();

            uint256 pairs = rung.length / 2;
            uint256[] memory keeps = new uint256[](pairs);
            uint256[] memory burns = new uint256[](pairs);
            for (uint256 i; i < pairs; i++) {
                keeps[i] = rung[2 * i];
                burns[i] = rung[2 * i + 1];
            }
            CHECKS.compositeMany(keeps, burns);
        }

        // Whatever now sits at the single tier is the answer. The lowest id in
        // the bag always survives, but this reads it back from the chain
        // rather than asserting the arithmetic.
        uint256[] memory singles = _atDivisor(_sorted(tokenIds), SINGLE_DIVISOR_INDEX);
        if (singles.length != 1) revert LadderStalled();
        return singles[0];
    }

    /// Tokens still owned here whose divisorIndex matches, ids ascending.
    function _atDivisor(uint256[] memory ids, uint8 divisor)
        internal
        view
        returns (uint256[] memory out)
    {
        uint256 n;
        uint256[] memory buf = new uint256[](ids.length);
        for (uint256 i; i < ids.length; i++) {
            // Burned by a merge on an earlier rung — see _ownedHere for why
            // this cannot be a bare ownerOf call.
            if (!_ownedHere(ids[i])) continue;
            if (CHECKS.getCheck(ids[i]).stored.divisorIndex != divisor) continue;
            buf[n++] = ids[i];
        }
        out = new uint256[](n);
        for (uint256 i; i < n; i++) out[i] = buf[i];
    }

    /// Insertion sort. Bounded by 64 tokens, so the quadratic term is fine and
    /// a simple algorithm is worth more than a clever one to a reader.
    function _sorted(uint256[] calldata ids) internal pure returns (uint256[] memory out) {
        out = new uint256[](ids.length);
        for (uint256 i; i < ids.length; i++) out[i] = ids[i];
        for (uint256 i = 1; i < out.length; i++) {
            uint256 key = out[i];
            uint256 j = i;
            while (j > 0 && out[j - 1] > key) {
                out[j] = out[j - 1];
                j--;
            }
            out[j] = key;
        }
    }

    /**
     * @dev Pays the executor back for the sweep, out of pool funds.
     *
     * Bounded three ways, because this is the one path that sends ETH to an
     * arbitrary caller:
     *   - gas price is capped at base fee plus MAX_PRIORITY_FEE, so a caller
     *     cannot inflate the bill with `tx.gasprice`
     *   - the refund cannot exceed MAX_REFUND_BPS of what the pool raised
     *   - the refund cannot exceed what is actually unspent
     *
     * Anything the caps disallow is simply not paid; the sweep still succeeds.
     */
    function _reimburseExecutor(Pool storage p, uint256 gasStart) internal returns (uint256) {
        uint256 gasUsed = gasStart - gasleft() + REFUND_OVERHEAD;
        uint256 price = block.basefee + MAX_PRIORITY_FEE;
        if (tx.gasprice < price) price = tx.gasprice;

        uint256 refund = gasUsed * price;
        uint256 byShare = (p.totalDepositedWei * MAX_REFUND_BPS) / 10_000;
        if (refund > byShare) refund = byShare;

        uint256 unspent = p.totalDepositedWei - p.ethSpentWei;
        if (refund > unspent) refund = unspent;
        if (refund == 0) return 0;

        p.executorRefundWei = refund;
        (bool ok,) = msg.sender.call{value: refund}("");
        if (!ok) revert CallFailed(type(uint256).max);
        return refund;
    }

    // ── Expiry and claims ────────────────────────────────────────────────────

    /// @notice Refund a pool whose window closed without executing. Anyone may
    ///         call: recovery must never depend on a particular party acting.
    function expire() external nonReentrant {
        uint256 id = currentPoolId;
        Pool storage p = _pools[id];
        if (p.state != State.Active) revert WrongState();
        if (block.timestamp <= p.activatedAt + WINDOW) revert WindowStillOpen();

        p.state = State.Refunding;
        p.closedAt = uint64(block.timestamp);
        emit Expired(id, p.closedAt);
        _openNextPool();
    }

    /**
     * @notice Withdraw a position: $BLKCHK and surplus ETH from a distributed
     *         pool, or the deposit in full from a refunding one.
     * @dev    Pull-based. A push loop over every holder can be griefed by one
     *         reverting recipient, and it would make `execute` dearer for the
     *         executor the pool is already reimbursing.
     */
    function claim(uint256 poolId) external nonReentrant {
        Pool storage p = _pools[poolId];
        if (p.state != State.Distributed && p.state != State.Refunding) revert WrongState();

        uint256 stake = depositedWei[poolId][msg.sender];
        if (stake == 0) revert NothingToClaim();
        if (claimed[poolId][msg.sender]) revert AlreadyClaimed();
        claimed[poolId][msg.sender] = true;

        uint256 units;
        uint256 ethOut;
        if (p.state == State.Distributed) {
            units = (p.distributableUnits * stake) / p.totalDepositedWei;
            uint256 surplus = p.totalDepositedWei - p.ethSpentWei - p.executorRefundWei;
            ethOut = (surplus * stake) / p.totalDepositedWei;
        } else {
            // No fee is ever charged in ETH, so a refund is the deposit whole.
            ethOut = stake;
        }

        if (units > 0) BLKCHK.send(msg.sender, units);
        if (ethOut > 0) {
            (bool ok,) = msg.sender.call{value: ethOut}("");
            if (!ok) revert CallFailed(0);
        }

        emit Claimed(poolId, msg.sender, units, ethOut);
    }

    function _openNextPool() internal {
        currentPoolId += 1;
        _pools[currentPoolId].state = State.Inactive;
    }

    // ── Views ────────────────────────────────────────────────────────────────
    // Spec 3's indexer rebuilds a pool from state rather than logs, because
    // Alchemy caps getLogs at a 10-block range. That makes an adequate view
    // surface a requirement on this contract, not an indexer detail.

    function getPool(uint256 poolId) external view returns (Pool memory) {
        return _pools[poolId];
    }

    function holders(uint256 poolId) external view returns (address[] memory) {
        return _holders[poolId];
    }

    function holderCount(uint256 poolId) external view returns (uint256) {
        return _holders[poolId].length;
    }

    function acquiredTokenIds(uint256 poolId) external view returns (uint256[] memory) {
        return _acquired[poolId];
    }

    function windowEndsAt(uint256 poolId) external view returns (uint256) {
        Pool storage p = _pools[poolId];
        return p.activatedAt == 0 ? 0 : p.activatedAt + WINDOW;
    }

    /// @dev Checks are received during `execute` and never leave except into
    ///      BlackCheck. Rejecting everything else keeps this from becoming an
    ///      unrelated NFT's resting place.
    function onERC721Received(address, address, uint256, bytes calldata) external view returns (bytes4) {
        if (msg.sender != address(CHECKS)) revert BadTarget();
        return this.onERC721Received.selector;
    }

    /// @dev No receive/fallback. ETH enters through `deposit` only, so the
    ///      accounting can never disagree with the balance by an unexplained
    ///      donation. Refunds from a partially-filled Seaport order would be
    ///      rejected — orders must be filled exactly.
}
