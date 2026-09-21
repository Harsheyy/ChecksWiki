// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test, console} from "forge-std/Test.sol";
import {BlackCheckAccelerator} from "../src/BlackCheckAccelerator.sol";
import {IBlackCheckAccelerator} from "../src/interfaces/IBlackCheckAccelerator.sol";

/**
 * The end-to-end test: real OpenSea calldata, real Checks, real Black Check
 * contract, real $BLKCHK, on a mainnet fork.
 *
 * The lifecycle suite covers the money-handling paths without a fork. This one
 * covers `execute`, which the lifecycle suite deliberately could not: buying,
 * verifying ownership, deriving and running the composite ladder, minting,
 * splitting the mint, reimbursing the executor, and paying holders out.
 *
 * A full 64-listing sweep cannot be captured as calldata — that would be 64
 * live listings held open at one block. So the bag is assembled two ways, and
 * both halves are real:
 *
 *   - 4 tokens BOUGHT through Seaport with payloads captured from the live
 *     market-fulfillment function (the same fixture ChecksMarketMinter uses),
 *     which is what proves the fill-and-verify path
 *   - 60 more tier-80 tokens moved in from their real mainnet owners, standing
 *     in for the rest of a sweep, which is what makes the bag weight 64 so the
 *     ladder can terminate
 *
 * Everything after the fills — 63 merges, the mint, the fee, the payouts — is
 * exercised for real against mainnet state.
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
    function transferFrom(address from, address to, uint256 tokenId) external;
}

interface IBlkChk {
    function balanceOf(address account) external view returns (uint256);
}

contract BlackCheckAcceleratorExecuteTest is Test {
    BlackCheckAccelerator acc;

    IChecks constant CHECKS = IChecks(0x036721e5A769Cc48B3189EFbb9ccE4471E8A48B1);
    IBlkChk constant BLKCHK = IBlkChk(0x718477C471B335ee0ca29B9f4b95Edd26d2eDE54);
    address constant FEE_RECIPIENT = 0xb7b14847a686db0C9bE10c22A203836E47b5EbC5;

    /// The block the fixture's listings are live at.
    uint256 constant FORK_BLOCK = 25_772_781;

    uint256 constant T1 = 2146;
    uint256 constant T2 = 11625;
    uint256 constant T3 = 15048;
    uint256 constant T4 = 13746;

    uint256 constant V1 = 0.15479 ether;
    uint256 constant V2 = 0.1558 ether;
    uint256 constant V3 = 0.198 ether;
    uint256 constant V4 = 0.24 ether;

    uint256 constant FILL_TOTAL = V1 + V2 + V3 + V4;
    uint256 constant MIN_DEPOSIT = 0.05 ether;

    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address executor = makeAddr("executor");

    /// ETH sitting at the deploy address on mainnet before we ever ran.
    uint256 preExistingWei;

    function setUp() public {
        vm.createSelectFork(vm.envString("MAINNET_RPC_URL"), FORK_BLOCK);

        // makeAddr's derived addresses are not guaranteed to be empty on a
        // mainnet fork: alice's collides with a deployed forwarder that passes
        // any ETH it receives straight on, which made a correct payout look
        // like a lost one. Clear the code so these behave as the plain EOAs
        // the test intends.
        vm.etch(alice, "");
        vm.etch(bob, "");
        vm.etch(executor, "");

        acc = new BlackCheckAccelerator(MIN_DEPOSIT);

        // NOT assumed to be zero. The deterministic deploy address already
        // holds real ETH on mainnet, and the contract's spend accounting is
        // deltas by design — so that balance is left alone rather than
        // distributed. Subtracted from the stranded-dust assertion below.
        preExistingWei = address(acc).balance;
    }

    // ── Fixtures ─────────────────────────────────────────────────────────────

    function _fills() internal view returns (bytes[] memory calls, uint256[] memory values) {
        calls = vm.parseJsonBytesArray(vm.readFile("test/fixtures/opensea-fulfillment.json"), ".calls");
        values = new uint256[](4);
        (values[0], values[1], values[2], values[3]) = (V1, V2, V3, V4);
    }

    /// Moves `count` real tier-80 checks into the pool, skipping the four the
    /// fixture buys. Stands in for the rest of a sweep's purchases.
    function _deliverExtra80s(uint256 count) internal returns (uint256[] memory ids) {
        ids = new uint256[](count);
        uint256 found;
        for (uint256 id = 1; id < 6_000 && found < count; id++) {
            if (id == T1 || id == T2 || id == T3 || id == T4) continue;

            address owner;
            try CHECKS.ownerOf(id) returns (address o) {
                owner = o;
            } catch {
                continue;
            }
            if (owner == address(0) || owner == address(acc)) continue;

            try CHECKS.getCheck(id) returns (IChecks.Check memory c) {
                if (c.stored.divisorIndex != 0) continue;
            } catch {
                continue;
            }

            vm.prank(owner);
            try CHECKS.transferFrom(owner, address(acc), id) {
                ids[found++] = id;
            } catch {
                continue;
            }
        }
        require(found == count, "not enough tier-80 checks on this fork");
    }

    function _fund(uint256 aliceWei, uint256 bobWei) internal {
        vm.deal(alice, aliceWei);
        vm.prank(alice);
        acc.deposit{value: aliceWei}();

        vm.deal(bob, bobWei);
        vm.prank(bob);
        acc.deposit{value: bobWei}();
    }

    function _bag() internal returns (uint256[] memory all) {
        uint256[] memory extra = _deliverExtra80s(60);
        all = new uint256[](64);
        (all[0], all[1], all[2], all[3]) = (T1, T2, T3, T4);
        for (uint256 i; i < 60; i++) all[4 + i] = extra[i];
    }

    // ── The sweep ────────────────────────────────────────────────────────────

    function test_execute_buysCompositesMintsAndDistributes() public {
        _fund(2 ether, 6 ether); // 8 ETH raised, 25% / 75%

        uint256[] memory bag = _bag();
        (bytes[] memory calls, uint256[] memory values) = _fills();
        uint256[] memory none = new uint256[](0);

        uint256 feeUnitsBefore = BLKCHK.balanceOf(FEE_RECIPIENT);

        // A realistic gas market, so the reimbursement path actually runs:
        // forge defaults tx.gasprice to zero, which would silently skip it.
        vm.fee(8 gwei);
        vm.txGasPrice(10 gwei);
        vm.deal(executor, 1 ether);

        vm.prank(executor);
        acc.execute(calls, values, none, none, bag);

        BlackCheckAccelerator.Pool memory p = acc.getPool(0);

        // ── The fills really happened ────────────────────────────────────────
        assertEq(uint256(p.state), uint256(IBlackCheckAccelerator.State.Distributed));
        assertEq(p.ethSpentWei, FILL_TOTAL, "spend must equal the four listing prices exactly");

        // ── The ladder really ran ────────────────────────────────────────────
        // 64 tokens in, one out, and the survivor is the lowest id in the bag —
        // the same invariant compose.ts predicts off-chain, here confirmed by
        // the chain itself.
        assertEq(p.finalTokenId, _min(bag), "the lowest token id must survive");
        assertEq(CHECKS.ownerOf(p.finalTokenId), address(BLKCHK), "the check must end up in BlackCheck");
        assertEq(CHECKS.getCheck(p.finalTokenId).stored.divisorIndex, 6, "must be a single check");

        // ── The mint really landed ───────────────────────────────────────────
        assertGe(p.blkchkMinted, acc.SINGLE_CHECK_UNITS(), "one single check mints 1/64 of supply");

        // ── The split reconciles ─────────────────────────────────────────────
        uint256 aliceUnits = (p.distributableUnits * 2 ether) / 8 ether;
        uint256 bobUnits = (p.distributableUnits * 6 ether) / 8 ether;
        assertEq(aliceUnits + bobUnits + p.feeUnits, p.blkchkMinted, "units must reconcile exactly");
        assertGe(p.feeUnits, p.blkchkMinted / 100, "the fee absorbs the dust, never less than 1%");
        assertEq(
            BLKCHK.balanceOf(FEE_RECIPIENT) - feeUnitsBefore, p.feeUnits, "the fee must actually be sent"
        );

        // ── The executor was made whole, within bounds ───────────────────────
        assertGt(p.executorRefundWei, 0, "the executor must be reimbursed");
        assertLe(p.executorRefundWei, (8 ether * 500) / 10_000, "refund is capped at 5% of the raise");
        assertEq(executor.balance, 1 ether + p.executorRefundWei - _gasPaid(), "refund lands with caller");

        // ── A fresh pool took its place ──────────────────────────────────────
        assertEq(acc.currentPoolId(), 1);
        assertEq(uint256(acc.getPool(1).state), uint256(IBlackCheckAccelerator.State.Inactive));

        console.log("minted        ", p.blkchkMinted);
        console.log("fee units     ", p.feeUnits);
        console.log("eth spent     ", p.ethSpentWei);
        console.log("executor refund", p.executorRefundWei);
    }

    function test_claim_paysUnitsAndSurplusProRata() public {
        _fund(2 ether, 6 ether);
        uint256[] memory bag = _bag();
        (bytes[] memory calls, uint256[] memory values) = _fills();
        uint256[] memory none = new uint256[](0);

        vm.fee(8 gwei);
        vm.txGasPrice(10 gwei);
        vm.prank(executor);
        acc.execute(calls, values, none, none, bag);

        BlackCheckAccelerator.Pool memory p = acc.getPool(0);
        uint256 surplus = p.totalDepositedWei - p.ethSpentWei - p.executorRefundWei;

        vm.prank(alice);
        acc.claim(0);
        vm.prank(bob);
        acc.claim(0);

        // ETH: the unspent remainder, split by contribution.
        assertEq(alice.balance, (surplus * 2 ether) / 8 ether);
        assertEq(bob.balance, (surplus * 6 ether) / 8 ether);

        // $BLKCHK: the distributable pot, split the same way.
        assertEq(BLKCHK.balanceOf(alice), (p.distributableUnits * 2 ether) / 8 ether);
        assertEq(BLKCHK.balanceOf(bob), (p.distributableUnits * 6 ether) / 8 ether);

        // Every deposited wei is accounted for: only truncation dust may be
        // left behind, at most one wei per holder.
        assertLe(address(acc).balance - preExistingWei, 2, "no deposited ETH may be stranded");
    }

    // ── Failure paths ────────────────────────────────────────────────────────

    function test_execute_revertsWhenATokenWasNotDelivered() public {
        _fund(2 ether, 6 ether);
        uint256[] memory bag = _bag();
        (bytes[] memory calls, uint256[] memory values) = _fills();
        uint256[] memory none = new uint256[](0);

        // Claim a token the pool does not hold. A fill can succeed at the call
        // level and deliver nothing, so ownership is verified rather than
        // assumed — this is that check firing.
        bag[63] = 999_999;

        vm.expectRevert(abi.encodeWithSelector(IBlackCheckAccelerator.NotOwned.selector, 999_999));
        acc.execute(calls, values, none, none, bag);
    }

    function test_execute_revertsOnABagThatCannotComposite() public {
        _fund(2 ether, 6 ether);
        (bytes[] memory calls, uint256[] memory values) = _fills();
        uint256[] memory none = new uint256[](0);

        // Only the four bought tokens: weight 4, not 64. The ladder climbs to a
        // single tier-20 token and strands it.
        uint256[] memory small = new uint256[](4);
        (small[0], small[1], small[2], small[3]) = (T1, T2, T3, T4);

        vm.expectRevert(IBlackCheckAccelerator.LadderStalled.selector);
        acc.execute(calls, values, none, none, small);
    }

    /**
     * A pool may only spend what it raised.
     *
     * Every pool's ETH sits in one balance, and claims are pull-based, so an
     * earlier pool's unclaimed surplus can be here for weeks. This is the case
     * where a later pool would quietly spend it: a plan that costs more than
     * the pool holds, with the difference sitting in the contract.
     *
     * It reverted before this check existed too — but only because the refund
     * arithmetic underflowed, which is protection by accident and vanishes the
     * moment someone reorders those lines.
     */
    function test_execute_cannotSpendAnotherPoolsMoney() public {
        // A neighbouring balance that must not be reachable: simulate an
        // earlier pool's unclaimed surplus by funding the contract directly.
        vm.deal(address(acc), 10 ether);

        _fund(1 ether, 1 ether); // 2 ETH raised, against a 0.74859 ETH plan…
        uint256[] memory bag = _bag();
        (bytes[] memory calls, uint256[] memory values) = _seaportFillsCostingMoreThan(2 ether);
        uint256[] memory none = new uint256[](0);

        vm.expectRevert(
            abi.encodeWithSelector(IBlackCheckAccelerator.Overspend.selector, FILL_TOTAL * 4, 2 ether)
        );
        acc.execute(calls, values, none, none, bag);
    }

    /// The same fixture calls, with values inflated past what the pool raised.
    function _seaportFillsCostingMoreThan(uint256) internal view returns (bytes[] memory, uint256[] memory) {
        (bytes[] memory calls, uint256[] memory values) = _fills();
        for (uint256 i; i < values.length; i++) values[i] = values[i] * 4;
        return (calls, values);
    }

    function test_execute_revertsAfterTheWindow() public {
        _fund(2 ether, 6 ether);
        uint256[] memory bag = _bag();
        (bytes[] memory calls, uint256[] memory values) = _fills();
        uint256[] memory none = new uint256[](0);

        vm.warp(block.timestamp + 3 days + 1);
        vm.expectRevert(IBlackCheckAccelerator.WindowClosed.selector);
        acc.execute(calls, values, none, none, bag);
    }

    // ── Helpers ──────────────────────────────────────────────────────────────

    function _min(uint256[] memory xs) internal pure returns (uint256 m) {
        m = xs[0];
        for (uint256 i = 1; i < xs.length; i++) if (xs[i] < m) m = xs[i];
    }

    /// Gas the executor paid, which forge deducts from its balance.
    function _gasPaid() internal pure returns (uint256) {
        return 0; // forge does not charge tx gas to the sender in tests
    }
}
