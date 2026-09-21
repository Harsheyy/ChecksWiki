// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {BlackCheckAccelerator} from "../src/BlackCheckAccelerator.sol";
import {IBlackCheckAccelerator} from "../src/interfaces/IBlackCheckAccelerator.sol";

/**
 * What several strangers are owed, and what the contract may never forget.
 *
 * The other suites drive one wallet through the lifecycle. This one exists
 * because the money splits between people: pro-rata was proven only in the
 * TypeScript mirror (apps/accelerator/src/data/math.test.ts), never against
 * the real contract with real balances.
 *
 * Amounts are deliberately not round. Truncation is the thing being tested.
 */
contract BlackCheckAcceleratorPayoutTest is Test {
    BlackCheckAccelerator acc;

    address constant ALICE = address(0xA11CE);
    address constant BOB = address(0xB0B);
    address constant CAROL = address(0xCA401);

    uint256 constant ALICE_IN = 1.333333333333333333 ether;
    uint256 constant BOB_IN = 0.050000000000000001 ether;
    uint256 constant CAROL_IN = 7.777777777777777777 ether;

    /**
     * What the contract's address held before a single deposit landed.
     *
     * On a MAINNET FORK this is not zero. The deploy address is deterministic
     * from the test contract and its nonce, and the one this suite lands on —
     * 0x5615dEB798BB3E4dFa0139dFa1b3D433Cc23b72f — already holds ~0.000577 ETH
     * on real mainnet, which the fork inherits. Asserting `balance == 0` here
     * fails and looks exactly like the pool leaking money.
     *
     * Same family of trap as the EIP-7702 delegations on anvil's default
     * accounts that script/fork-setup.sh clears. Every balance assertion below
     * is a delta against this baseline, which is also the stronger claim: the
     * pool's accounting is driven by `totalDepositedWei`, never by
     * `address(this).balance`, so a stray balance must be untouchable.
     */
    uint256 strayWei;

    function setUp() public {
        acc = new BlackCheckAccelerator(0.05 ether);
        strayWei = address(acc).balance;

        vm.deal(ALICE, 10 ether);
        vm.deal(BOB, 10 ether);
        vm.deal(CAROL, 10 ether);
    }

    function _fundWithThree() internal {
        vm.prank(ALICE);
        acc.deposit{value: ALICE_IN}();
        vm.prank(BOB);
        acc.deposit{value: BOB_IN}();
        vm.prank(CAROL);
        acc.deposit{value: CAROL_IN}();
    }

    /// The raise is the exact sum of what went in — no rounding anywhere.
    function test_raisesExactlyTheSumOfThreeDeposits() public {
        _fundWithThree();

        assertEq(acc.getPool(0).totalDepositedWei, ALICE_IN + BOB_IN + CAROL_IN);
        assertEq(acc.holderCount(0), 3, "three positions");
        assertEq(acc.depositedWei(0, ALICE), ALICE_IN);
        assertEq(acc.depositedWei(0, BOB), BOB_IN);
        assertEq(acc.depositedWei(0, CAROL), CAROL_IN);
    }

    /// A refunding pool returns every deposit whole, and keeps nothing.
    ///
    /// No fee is ever charged in ETH, so each refund is the deposit exactly.
    /// The final balance assertion is the one that matters: dust left behind
    /// here would belong to nobody and be unrecoverable.
    function test_refundsThreeDepositorsExactlyWhatTheyPutIn() public {
        _fundWithThree();

        vm.warp(block.timestamp + 3 days + 1);
        acc.expire();
        assertEq(uint256(acc.getPool(0).state), uint256(IBlackCheckAccelerator.State.Refunding));

        uint256 aliceBefore = ALICE.balance;
        vm.prank(ALICE);
        acc.claim(0);
        assertEq(ALICE.balance - aliceBefore, ALICE_IN, "alice refunded whole");

        uint256 bobBefore = BOB.balance;
        vm.prank(BOB);
        acc.claim(0);
        assertEq(BOB.balance - bobBefore, BOB_IN, "bob refunded whole");

        uint256 carolBefore = CAROL.balance;
        vm.prank(CAROL);
        acc.claim(0);
        assertEq(CAROL.balance - carolBefore, CAROL_IN, "carol refunded whole");

        // Every deposit is back with its owner, and the pre-existing balance
        // is exactly as it was: the pool spent none of it and gave none away.
        assertEq(
            address(acc).balance,
            strayWei,
            "the pool must retain nothing of its own, and touch nothing that is not its own"
        );
    }

    /// One depositor claiming does not touch what the others are owed.
    function test_oneClaimLeavesTheOthersWhole() public {
        _fundWithThree();
        vm.warp(block.timestamp + 3 days + 1);
        acc.expire();

        vm.prank(ALICE);
        acc.claim(0);

        assertEq(
            address(acc).balance - strayWei,
            BOB_IN + CAROL_IN,
            "only alice's share left"
        );
        assertEq(acc.depositedWei(0, BOB), BOB_IN, "bob's stake is untouched");
        assertEq(acc.depositedWei(0, CAROL), CAROL_IN, "carol's stake is untouched");
        assertTrue(acc.claimed(0, ALICE));
        assertFalse(acc.claimed(0, BOB));
    }

    /// A second claim reverts rather than paying twice.
    function test_refusesASecondClaimFromTheSameDepositor() public {
        vm.prank(ALICE);
        acc.deposit{value: 1 ether}();
        vm.warp(block.timestamp + 3 days + 1);
        acc.expire();

        vm.prank(ALICE);
        acc.claim(0);

        vm.prank(ALICE);
        vm.expectRevert(IBlackCheckAccelerator.AlreadyClaimed.selector);
        acc.claim(0);
    }

    /**
     * The deploy-time constants, pinned.
     *
     * These are `constant` and `immutable` — once this contract is on mainnet
     * none of them can be changed, at any price. Decided 2026-09-21; see
     * AUDIT-NOTES, "Executor gas reimbursement". This test exists so that
     * editing one by accident fails loudly rather than silently shipping.
     */
    function test_theConstantsAreWhatWasDecided() public view {
        assertEq(acc.MAX_PRIORITY_FEE(), 5 gwei, "MAX_PRIORITY_FEE");
        assertEq(acc.MAX_REFUND_BPS(), 1500, "MAX_REFUND_BPS");
        assertEq(acc.minDepositWei(), 0.05 ether, "minDepositWei");
        assertEq(
            acc.FEE_RECIPIENT(),
            0xb7b14847a686db0C9bE10c22A203836E47b5EbC5,
            "FEE_RECIPIENT is an address, never a resolved name"
        );
        assertEq(acc.FEE_BPS(), 100, "FEE_BPS");
        assertEq(acc.WINDOW(), 3 days, "WINDOW");
    }
}
