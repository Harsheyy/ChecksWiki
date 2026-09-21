// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {console} from "forge-std/Test.sol";
import {AcceleratorForkHarness} from "./helpers/AcceleratorForkHarness.sol";

/**
 * Can a pool funded to its own target pay for its own sweep?
 *
 * `execute` is permissionless, so nobody is obliged to call it. If the refund
 * is smaller than the gas the caller burned, the rational caller is nobody —
 * the pool sits funded and unswept until its window expires and refunds
 * everyone. That failure is invisible: no revert, no error, just a pool that
 * looks like it was never wanted.
 *
 * The funding target is set off-chain and the contract never learns it, so
 * every case here is really a test of a BUFFER POLICY, with the contract's
 * arithmetic underneath it.
 *
 * ── Measured versus modelled, kept strictly apart ───────────────────────────
 *
 * MEASURED comes from a real sweep on a mainnet fork: 4 real Seaport fills, 60
 * tokens moved in, 63 real merges. It proves what the contract does.
 *
 * But this harness pays for four listings and is given sixty, so it spends
 * ~0.75 ETH where a production pool spends its whole quote. Unspent is
 * therefore enormous here and the `unspent` cap never binds, while in
 * production it is one of the two caps that matters. Asserting policy
 * solvency against harness numbers would quietly model a pool sixteen times
 * richer than the real one.
 *
 * So policy questions are asked against a MODELLED pool — notional quote,
 * notional spend, projected gas — using the same three caps the contract
 * applies. The two are never mixed in one assertion.
 */
contract AcceleratorExecutorSolvencyTest is AcceleratorForkHarness {
    /// A real deep sweep, from AcceleratorSweepGas.t.sol, plus REFUND_OVERHEAD.
    uint256 constant PROJECTED_SWEEP_GAS = 18_221_795 + 40_000;

    /// What a production pool of this shape would be buying: 64 listings at
    /// these prices rather than the 4 the fixture pays for.
    uint256 constant NOTIONAL_QUOTE = FILL_TOTAL * 16; // ~11.98 ETH

    struct Outcome {
        uint256 raise;
        uint256 refund;
        uint256 measuredCost;
        uint256 price;
        uint256 usedGas;
    }

    // ── Policies ─────────────────────────────────────────────────────────────

    /// Today: a flat 10% of the quote, covering drift and gas together.
    function _flatBufferRaise() internal pure returns (uint256) {
        return (NOTIONAL_QUOTE * 11_000) / 10_000;
    }

    /// Proposed: 5% for drift, plus an absolute gas budget taken from the plan.
    function _gasBudgetedRaise(uint256 gweiAssumption) internal pure returns (uint256) {
        return (NOTIONAL_QUOTE * 10_500) / 10_000 + PROJECTED_SWEEP_GAS * gweiAssumption * 1 gwei;
    }

    /**
     * What a production pool could actually pay an executor: the same three
     * caps `_reimburseExecutor` applies, against a pool that spent its quote.
     */
    function _productionCap(uint256 raise, uint256 price) internal view returns (uint256 cap) {
        cap = PROJECTED_SWEEP_GAS * price;

        uint256 byShare = (raise * acc.MAX_REFUND_BPS()) / 10_000;
        if (cap > byShare) cap = byShare;

        uint256 unspent = raise - NOTIONAL_QUOTE;
        if (cap > unspent) cap = unspent;
    }

    // ── What the contract does ───────────────────────────────────────────────

    /**
     * The contract repays slightly less than the sweep costs, always.
     *
     * `gasStart` is taken inside `execute`, so everything before it is
     * invisible to the refund: the intrinsic 21,000, the calldata, the
     * dispatch. `REFUND_OVERHEAD = 40,000` exists to offset that and is too
     * small — measured here at ~60k of uncovered gas, and this measurement
     * does not even include the intrinsic or calldata a real transaction pays,
     * because forge charges neither.
     *
     * Pinned rather than fixed: at 45 gwei ~60k gas is ~0.0027 ETH, which is
     * not worth a constant nobody can change afterwards. But it is a standing
     * small tax on whoever sweeps, and it should be a known one.
     */
    function test_theRefundUnderCoversItsOwnOverhead() public {
        Outcome memory o = _sweepUnder(_flatBufferRaise(), 40, 45);

        assertLt(o.refund, o.measuredCost, "the refund cannot cover what it cannot see");

        uint256 gapGas = (o.measuredCost - o.refund) / o.price;
        console.log("uncovered overhead (gas):", gapGas);
        console.log("  at this price (wei)   :", o.measuredCost - o.refund);
        console.log("  REFUND_OVERHEAD       : 40000");

        assertGt(gapGas, 40_000, "the gap exceeds the overhead constant meant to cover it");
        assertLt(gapGas, 150_000, "but it stays small enough not to matter in ETH");
    }

    /// Below its caps, the refund is simply gas times price — no silent haircut.
    function test_theRefundIsGasTimesPriceWhenNoCapBinds() public {
        Outcome memory o = _sweepUnder(_flatBufferRaise(), 40, 45);

        assertLt(o.refund, (o.raise * acc.MAX_REFUND_BPS()) / 10_000, "bps cap must not bind here");
        assertApproxEqRel(o.refund, o.measuredCost, 0.01e18, "within 1% of measured cost");
    }

    /**
     * A caller bidding above basefee + MAX_PRIORITY_FEE eats the difference.
     *
     * This is the griefing bound: `tx.gasprice` is the caller's to inflate, and
     * the pool refuses to price the refund above what it would have cost at
     * basefee plus the cap. Asserted on the price the refund IMPLIES rather
     * than by running the sweep twice — two runs of a 64-token bag differ by a
     * couple of thousand gas, which says nothing about this property.
     */
    function test_biddingAboveThePriorityCapIsTheCallersOwnChoice() public {
        Outcome memory o = _sweepUnder(_flatBufferRaise(), 40, 400);

        uint256 impliedPrice = o.refund / o.usedGas;
        console.log("caller bid (gwei)      : 400");
        console.log("refund priced at (wei) :", impliedPrice);

        // basefee 40 + MAX_PRIORITY_FEE 5 = 45 gwei, not the 400 that was bid.
        assertApproxEqAbs(impliedPrice, 45 gwei, 1 gwei, "priced at the cap, not at the bid");
        assertLt(o.refund * 8, o.usedGas * 400 gwei, "the caller absorbs the rest of its own bid");
    }

    // ── What a production pool could afford ──────────────────────────────────

    /// Today's flat buffer, at an ordinary gas price. The control case.
    function test_flatBuffer_affordsASweepAtOrdinaryGas() public view {
        uint256 raise = _flatBufferRaise();
        uint256 price = 45 gwei;

        assertGe(_productionCap(raise, price), PROJECTED_SWEEP_GAS * price,
            "a 10%-buffered pool must afford its sweep at 45 gwei");
    }

    /**
     * Today's flat buffer under congestion — the accepted limit, pinned.
     *
     * `unspent` is the binding cap: a 10% buffer on a 11.98 ETH quote leaves
     * 1.198 ETH, which buys ~66 gwei. Above that the sweep is unaffordable and
     * a rational executor does not send it. AUDIT-NOTES records this as
     * accepted; this test is what stops it becoming accepted by accident.
     */
    function test_flatBuffer_cannotAffordCongestion() public view {
        uint256 raise = _flatBufferRaise();

        assertGe(_productionCap(raise, 60 gwei), PROJECTED_SWEEP_GAS * 60 gwei, "60 gwei is fine");
        assertLt(_productionCap(raise, 80 gwei), PROJECTED_SWEEP_GAS * 80 gwei, "80 gwei is not");

        console.log("flat 10%% breaks between 60 and 80 gwei on a 11.98 ETH quote");
    }

    /// The proposed policy, at the price it budgeted for. This is the point of
    /// budgeting gas as an amount: the target grows with the gas it must buy.
    function test_gasBudgetedBuffer_affordsWhatItBudgetedFor() public view {
        for (uint256 gwei_ = 45; gwei_ <= 120; gwei_ += 25) {
            uint256 raise = _gasBudgetedRaise(gwei_);
            assertGe(_productionCap(raise, gwei_ * 1 gwei), PROJECTED_SWEEP_GAS * gwei_ * 1 gwei,
                "a budgeted pool must afford the sweep it budgeted for");
        }
    }

    /**
     * Where the budgeted policy stops working, and why it is the ceiling's
     * fault rather than the policy's.
     *
     * A gas budget is absolute, so as gas rises it becomes an ever larger share
     * of the raise — and `MAX_REFUND_BPS` is a share of the raise. The two
     * cross. Solving `g / (1.05Q + g) = bps` gives the price where the ceiling
     * starts binding:
     *
     *     900 bps  ->  ~68 gwei
     *    1500 bps  -> ~122 gwei
     *    2000 bps  -> ~172 gwei
     *
     * This is why the constant went from 900 to 1500: at 900 a budgeted pool
     * could not outrun even moderate congestion. 1500 buys ~122 gwei, and no
     * percentage ceiling can buy an unbounded one.
     */
    function test_theCeilingIsWhatCapsTheBudgetedPolicy() public view {
        assertEq(acc.MAX_REFUND_BPS(), 1500, "the ceiling these bounds assume");

        uint256 ok = 110 gwei;
        assertGe(_productionCap(_gasBudgetedRaise(110), ok), PROJECTED_SWEEP_GAS * ok,
            "1500 bps still clears at 110 gwei");

        uint256 tooHigh = 140 gwei;
        assertLt(_productionCap(_gasBudgetedRaise(140), tooHigh), PROJECTED_SWEEP_GAS * tooHigh,
            "and stops somewhere before 140");

        // At 900 the same pool could not have cleared 110 gwei.
        uint256 raise110 = _gasBudgetedRaise(110);
        assertLt((raise110 * 900) / 10_000, PROJECTED_SWEEP_GAS * ok,
            "900 bps would have blocked this sweep");
    }

    // ── Machinery ────────────────────────────────────────────────────────────

    /**
     * Funds a pool to `raise`, runs the real sweep under a set gas market, and
     * reports what the executor spent against what it got back.
     *
     * Gas is measured with `gasleft()` around the call because forge does not
     * charge transaction gas to the sender — `executor.balance` shows the
     * refund and nothing else, so it cannot be used to derive a cost.
     */
    function _sweepUnder(uint256 raise, uint256 basefeeGwei, uint256 gasPriceGwei)
        internal
        returns (Outcome memory o)
    {
        _fund(raise / 2, raise - raise / 2);

        uint256[] memory bag = _bag();
        (bytes[] memory calls, uint256[] memory values) = _fills();
        uint256[] memory none = new uint256[](0);

        vm.fee(basefeeGwei * 1 gwei);
        vm.txGasPrice(gasPriceGwei * 1 gwei);
        vm.deal(executor, 100 ether);

        uint256 before = gasleft();
        vm.prank(executor);
        acc.execute(calls, values, none, none, bag);
        uint256 used = before - gasleft();

        // The same bound the contract applies: it never repays above
        // basefee + MAX_PRIORITY_FEE, so a caller bidding higher than that is
        // spending its own money by choice.
        uint256 capped = basefeeGwei * 1 gwei + acc.MAX_PRIORITY_FEE();
        uint256 price = gasPriceGwei * 1 gwei < capped ? gasPriceGwei * 1 gwei : capped;

        o = Outcome({
            raise: raise,
            refund: acc.getPool(0).executorRefundWei,
            measuredCost: used * price,
            price: price,
            usedGas: used
        });
    }
}
