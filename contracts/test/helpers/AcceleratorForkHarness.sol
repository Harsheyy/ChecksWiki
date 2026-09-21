// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {BlackCheckAccelerator} from "../../src/BlackCheckAccelerator.sol";

/**
 * The shared fork harness: a deployed accelerator and a real 64-token bag.
 *
 * A full 64-listing sweep cannot be captured as calldata — that would be 64
 * live listings held open at one block. So the bag is assembled two ways, and
 * both halves are real:
 *
 *   - 4 tokens BOUGHT through Seaport with payloads captured from the live
 *     market-fulfillment function, which is what proves the fill-and-verify path
 *   - 60 more tier-80 tokens moved in from their real mainnet owners, standing
 *     in for the rest of a sweep, which is what makes the bag weight 64 so the
 *     ladder can terminate
 *
 * Everything after the fills — 63 merges, the mint, the fee, the payouts — is
 * exercised for real against mainnet state.
 *
 * Extracted so the executor-solvency suite can drive the same sweep under
 * different gas markets without a second copy of the bag assembly.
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

abstract contract AcceleratorForkHarness is Test {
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

    function setUp() public virtual {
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
        // distributed.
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

    function _min(uint256[] memory xs) internal pure returns (uint256 m) {
        m = xs[0];
        for (uint256 i = 1; i < xs.length; i++) if (xs[i] < m) m = xs[i];
    }
}
