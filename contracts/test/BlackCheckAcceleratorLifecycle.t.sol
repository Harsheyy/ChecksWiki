// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {BlackCheckAccelerator} from "../src/BlackCheckAccelerator.sol";
import {IBlackCheckAccelerator} from "../src/interfaces/IBlackCheckAccelerator.sol";

/**
 * Lifecycle tests for BlackCheckAccelerator: deposits, the window, expiry and
 * refunds. These need no fork — they exercise the parts that hold and return
 * other people's money, which is the half worth pinning down hardest.
 *
 * `execute` is deliberately not covered here: it needs live Seaport calldata
 * for up to 64 real listings. Its two risky mechanisms are covered elsewhere —
 * the composite ladder is measured against mainnet in AcceleratorSweepGas.t.sol,
 * and the pro-rata arithmetic is property-tested in the TypeScript mirror at
 * apps/accelerator/src/data/math.test.ts. A fork test of the full sweep is the
 * outstanding gap and should be written before deployment.
 */
contract BlackCheckAcceleratorLifecycleTest is Test {
    BlackCheckAccelerator acc;

    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address carol = makeAddr("carol");

    uint256 constant MIN_DEPOSIT = 0.05 ether;

    address constant CHECKS = 0x036721e5A769Cc48B3189EFbb9ccE4471E8A48B1;

    uint256 preExistingWei;

    function setUp() public {
        // The constructor approves BlackCheck on the Checks contract, which
        // would need a fork. Give the address code so the call has something to
        // land on, then stub the one method the constructor uses.
        // makeAddr's addresses are not guaranteed empty when this suite is run
        // against a fork: alice's collides with a deployed forwarder that
        // passes received ETH straight on, which would make a correct refund
        // look like a lost one.
        vm.etch(alice, "");
        vm.etch(bob, "");
        vm.etch(carol, "");

        vm.etch(CHECKS, hex"60006000fd");
        vm.mockCall(CHECKS, abi.encodeWithSignature("setApprovalForAll(address,bool)"), "");
        acc = new BlackCheckAccelerator(MIN_DEPOSIT);

        // Not assumed to be zero: run against a fork, the deterministic deploy
        // address already holds real mainnet ETH. The contract's accounting is
        // deltas, so that balance is left alone rather than paid out.
        preExistingWei = address(acc).balance;
    }

    function _deposit(address who, uint256 amount) internal {
        vm.deal(who, amount);
        vm.prank(who);
        acc.deposit{value: amount}();
    }

    // ── Activation ───────────────────────────────────────────────────────────

    function test_startsInactiveWithNoClock() public view {
        assertEq(uint256(acc.getPool(0).state), uint256(IBlackCheckAccelerator.State.Inactive));
        assertEq(acc.windowEndsAt(0), 0, "an inactive pool has no deadline");
    }

    function test_firstDepositActivatesAndStartsTheClock() public {
        _deposit(alice, 1 ether);

        BlackCheckAccelerator.Pool memory p = acc.getPool(0);
        assertEq(uint256(p.state), uint256(IBlackCheckAccelerator.State.Active));
        assertEq(p.activatedAt, block.timestamp);
        assertEq(acc.windowEndsAt(0), block.timestamp + 3 days);
    }

    function test_laterDepositsDoNotMoveTheDeadline() public {
        _deposit(alice, 1 ether);
        uint256 endsAt = acc.windowEndsAt(0);

        vm.warp(block.timestamp + 1 days);
        _deposit(bob, 1 ether);

        assertEq(acc.windowEndsAt(0), endsAt, "the window is set once, at activation");
    }

    // ── The minimum ──────────────────────────────────────────────────────────

    function test_rejectsAFirstDepositBelowTheMinimum() public {
        vm.deal(alice, 1 ether);
        vm.prank(alice);
        vm.expectRevert(IBlackCheckAccelerator.BelowMinimum.selector);
        acc.deposit{value: MIN_DEPOSIT - 1}();
    }

    function test_acceptsATopUpOfAnySize() public {
        _deposit(alice, MIN_DEPOSIT);
        // The floor stops dust *positions*, not dust *additions*: a holder
        // already in the ledger costs nothing extra to pay out.
        _deposit(alice, 1 wei);
        assertEq(acc.depositedWei(0, alice), MIN_DEPOSIT + 1);
        assertEq(acc.holderCount(0), 1, "a top-up must not add a second holder row");
    }

    function test_countsEachHolderOnce() public {
        _deposit(alice, MIN_DEPOSIT);
        _deposit(bob, MIN_DEPOSIT);
        _deposit(alice, MIN_DEPOSIT);
        assertEq(acc.holderCount(0), 2);
    }

    // ── The window ───────────────────────────────────────────────────────────

    function test_rejectsDepositsAfterTheWindow() public {
        _deposit(alice, 1 ether);
        vm.warp(block.timestamp + 3 days + 1);

        vm.deal(bob, 1 ether);
        vm.prank(bob);
        vm.expectRevert(IBlackCheckAccelerator.WindowClosed.selector);
        acc.deposit{value: 1 ether}();
    }

    function test_expiryIsPermissionlessButNotEarly() public {
        _deposit(alice, 1 ether);

        vm.prank(carol);
        vm.expectRevert(IBlackCheckAccelerator.WindowStillOpen.selector);
        acc.expire();

        vm.warp(block.timestamp + 3 days + 1);
        // A stranger closes it: recovery must never depend on a particular
        // party choosing to act.
        vm.prank(carol);
        acc.expire();

        assertEq(uint256(acc.getPool(0).state), uint256(IBlackCheckAccelerator.State.Refunding));
    }

    function test_expiryOpensAFreshPool() public {
        _deposit(alice, 1 ether);
        vm.warp(block.timestamp + 3 days + 1);
        acc.expire();

        assertEq(acc.currentPoolId(), 1);
        assertEq(uint256(acc.getPool(1).state), uint256(IBlackCheckAccelerator.State.Inactive));
        // And the closed pool stays claimable for its participants.
        assertEq(uint256(acc.getPool(0).state), uint256(IBlackCheckAccelerator.State.Refunding));
    }

    // ── Refunds ──────────────────────────────────────────────────────────────

    function test_refundsEveryDepositWhole() public {
        _deposit(alice, 1 ether);
        _deposit(bob, 3 ether);
        vm.warp(block.timestamp + 3 days + 1);
        acc.expire();

        vm.prank(alice);
        acc.claim(0);
        vm.prank(bob);
        acc.claim(0);

        // No fee is ever charged in ETH, so a pool that never swept returns
        // exactly what it took.
        assertEq(alice.balance, 1 ether);
        assertEq(bob.balance, 3 ether);
        assertEq(address(acc).balance, preExistingWei, "no deposited ETH may be stranded in a refund");
    }

    function test_refusesToPayTwice() public {
        _deposit(alice, 1 ether);
        vm.warp(block.timestamp + 3 days + 1);
        acc.expire();

        vm.prank(alice);
        acc.claim(0);
        vm.prank(alice);
        vm.expectRevert(IBlackCheckAccelerator.AlreadyClaimed.selector);
        acc.claim(0);
    }

    function test_refusesToPayANonDepositor() public {
        _deposit(alice, 1 ether);
        vm.warp(block.timestamp + 3 days + 1);
        acc.expire();

        vm.prank(carol);
        vm.expectRevert(IBlackCheckAccelerator.NothingToClaim.selector);
        acc.claim(0);
    }

    function test_refusesToPayBeforeAPoolCloses() public {
        _deposit(alice, 1 ether);
        vm.prank(alice);
        vm.expectRevert(IBlackCheckAccelerator.WrongState.selector);
        acc.claim(0);
    }

    // ── Guardrails ───────────────────────────────────────────────────────────

    function test_hasNoPathForBareEth() public {
        // No receive/fallback: ETH enters through deposit() only, so the
        // accounting can never disagree with the balance by a donation.
        vm.deal(carol, 1 ether);
        vm.prank(carol);
        (bool ok,) = address(acc).call{value: 1 ether}("");
        assertFalse(ok, "bare ETH must be rejected");
    }

    function test_rejectsUnrelatedNfts() public {
        vm.prank(carol);
        vm.expectRevert(IBlackCheckAccelerator.BadTarget.selector);
        acc.onERC721Received(carol, carol, 1, "");
    }
}
