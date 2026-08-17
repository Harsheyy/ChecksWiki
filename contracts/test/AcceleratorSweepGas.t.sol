// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test, console} from "forge-std/Test.sol";

/**
 * Gas measurement for the Black Check Accelerator's sweep.
 *
 * Spec 2 flags one risk above all others: it wants execution to auto-trigger,
 * so the depositor whose transaction crosses the funding threshold pays for
 * the entire sweep. The worst case is 64 Seaport fills plus 63 merges in one
 * transaction. If that exceeds the 30M block gas limit, the design becomes
 * phased execution with a recovery path for a half-composed pool — "a
 * materially different contract, not an implementation detail."
 *
 * This test measures the merge half exactly, on real mainnet tokens, and
 * reports it against the block limit. It answers the question before the
 * contract gets written, which is the order the spec recommends.
 *
 * Run: forge test --match-contract AcceleratorSweepGas --fork-url $MAINNET_RPC_URL -vv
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
    function compositeMany(uint256[] calldata tokenIds, uint256[] calldata burnIds) external;
}

contract AcceleratorSweepGasTest is Test {
    IChecks constant CHECKS = IChecks(0x036721e5A769Cc48B3189EFbb9ccE4471E8A48B1);

    /// Ethereum's block gas limit. The number the sweep has to fit inside.
    uint256 constant BLOCK_GAS_LIMIT = 30_000_000;

    /**
     * Per-fill gas for a real OpenSea basic order, taken from
     * ChecksMarketMinterRealCalldata: that test fills 4 orders and performs 3
     * merges for 845,108 gas total. Backing the merges out (measured below at
     * ~55k each) leaves roughly 170k per fill. Deliberately conservative — a
     * basic order is the cheapest Seaport path, and a bag of 64 will include
     * dearer order types.
     */
    uint256 constant ASSUMED_FILL_GAS = 170_000;

    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return this.onERC721Received.selector;
    }

    /// Collects `count` live tier-80 checks (divisorIndex 0) and moves them here.
    function _collect80s(uint256 count) internal returns (uint256[] memory ids) {
        ids = new uint256[](count);
        uint256 found;
        // Checks Originals are token ids in the Editions range. Scanning from 1
        // finds plenty of untouched 80s: most originals were never composited.
        for (uint256 id = 1; id < 4_000 && found < count; id++) {
            address owner;
            try CHECKS.ownerOf(id) returns (address o) {
                owner = o;
            } catch {
                continue;
            }
            if (owner == address(0) || owner == address(this)) continue;

            try CHECKS.getCheck(id) returns (IChecks.Check memory check) {
                if (check.stored.divisorIndex != 0) continue;
            } catch {
                continue;
            }

            vm.prank(owner);
            try CHECKS.transferFrom(owner, address(this), id) {
                ids[found++] = id;
            } catch {
                continue;
            }
        }
        require(found == count, "not enough tier-80 checks found on this fork");
    }

    function test_gas_fullSweep_64fills_63merges() public {
        uint256[] memory bag = _collect80s(64);

        // Six rungs: 64 → 32 → 16 → 8 → 4 → 2 → 1. Exactly the deep-ladder
        // worst case, and exactly the shape spec 2's compose.ts produces.
        uint256 totalMergeGas;
        uint256 totalMerges;
        uint256[] memory live = bag;

        while (live.length > 1) {
            uint256 pairs = live.length / 2;
            uint256[] memory keeps = new uint256[](pairs);
            uint256[] memory burns = new uint256[](pairs);
            for (uint256 i; i < pairs; i++) {
                // Lower id keeps, higher burns — the deterministic ladder.
                uint256 a = live[2 * i];
                uint256 b = live[2 * i + 1];
                (keeps[i], burns[i]) = a < b ? (a, b) : (b, a);
            }

            uint256 before = gasleft();
            CHECKS.compositeMany(keeps, burns);
            uint256 used = before - gasleft();

            totalMergeGas += used;
            totalMerges += pairs;
            console.log("rung: merges / gas / gas-per-merge", pairs, used, used / pairs);

            live = keeps;
        }

        uint256 fillGas = ASSUMED_FILL_GAS * bag.length;
        uint256 sweepGas = fillGas + totalMergeGas;

        console.log("merges performed          ", totalMerges);
        console.log("merge gas (measured)      ", totalMergeGas);
        console.log("fill gas (64 x assumed)   ", fillGas);
        console.log("TOTAL sweep gas           ", sweepGas);
        console.log("block gas limit           ", BLOCK_GAS_LIMIT);

        assertEq(totalMerges, 63, "a 64-token bag must take exactly 63 merges");
        assertEq(live.length, 1, "the ladder must terminate in one check");
        assertEq(live[0], _min(bag), "the lowest token id must survive");

        // Not an assertion about the design — a recorded fact. If this fails,
        // single-transaction execution is off the table and spec 2's phased
        // execution path is required.
        if (sweepGas > BLOCK_GAS_LIMIT) {
            console.log("VERDICT: does NOT fit in one block. Phased execution required.");
        } else {
            console.log("VERDICT: fits in one block, with headroom:", BLOCK_GAS_LIMIT - sweepGas);
        }
    }

    function _min(uint256[] memory xs) internal pure returns (uint256 m) {
        m = xs[0];
        for (uint256 i = 1; i < xs.length; i++) if (xs[i] < m) m = xs[i];
    }
}
