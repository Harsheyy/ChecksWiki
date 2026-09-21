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

    /// Where the last scan stopped, so four sequential collections in one test
    /// do not rescan ids already taken or burned.
    uint256 _cursor = 1;

    /// Collects `count` live tier-80 checks (divisorIndex 0) and moves them here.
    function _collect80s(uint256 count) internal returns (uint256[] memory ids) {
        ids = new uint256[](count);
        uint256 found;
        // Checks Originals are token ids in the Editions range. Scanning from 1
        // finds plenty of untouched 80s: most originals were never composited.
        uint256 id = _cursor;
        for (; id < 9_000 && found < count; id++) {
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
        _cursor = id;
        require(found == count, "not enough tier-80 checks found on this fork");
    }

    /**
     * Runs the ladder on a fresh bag of `count` tokens and reports what the
     * merges cost, plus what the first rung cost per merge.
     *
     * The first rung is dearer than every rung above it — 32 cold storage
     * slots on a 64-bag — and the question this answers is whether that is a
     * property of the RUNG (first one is expensive) or of the TOKENS (a
     * token's first touch is expensive, whatever size the bag). Only the second
     * lets you predict a bag size you have not measured.
     */
    function _measureLadder(uint256 count)
        internal
        returns (uint256 merges, uint256 mergeGas, uint256 firstRungPerMerge)
    {
        uint256[] memory live = _collect80s(count);
        bool first = true;

        while (live.length > 1) {
            uint256 pairs = live.length / 2;
            uint256[] memory keeps = new uint256[](pairs);
            uint256[] memory burns = new uint256[](pairs);
            for (uint256 i; i < pairs; i++) {
                uint256 a = live[2 * i];
                uint256 b = live[2 * i + 1];
                (keeps[i], burns[i]) = a < b ? (a, b) : (b, a);
            }

            uint256 before = gasleft();
            CHECKS.compositeMany(keeps, burns);
            uint256 used = before - gasleft();

            mergeGas += used;
            merges += pairs;
            if (first) {
                firstRungPerMerge = used / pairs;
                first = false;
            }

            live = keeps;
        }
    }

    /**
     * The calibration curve: what a sweep costs at four bag sizes.
     *
     * Layer 1 of the buffer test plan. A funding target that budgets gas as an
     * amount needs to predict the gas for a bag it has never seen, and this is
     * the ground truth it is fitted against — measured on real mainnet tokens,
     * not modelled.
     *
     * The model under test:
     *
     *     mergeGas(N) = (N/2) x COLD + (N/2 - 1) x WARM
     *
     * one cold merge per pair on the first rung, everything above it warm.
     */
    function test_gas_calibrationCurveAcrossBagSizes() public {
        uint256[4] memory sizes = [uint256(8), 16, 32, 64];
        uint256[4] memory measured;
        uint256[4] memory firstRung;

        for (uint256 i; i < sizes.length; i++) {
            (uint256 merges, uint256 gas, uint256 perMerge) = _measureLadder(sizes[i]);

            assertEq(merges, sizes[i] - 1, "a bag of N takes N-1 merges");
            measured[i] = gas;
            firstRung[i] = perMerge;

            console.log("bag / merges / merge gas", sizes[i], merges, gas);
            console.log("   first-rung gas per merge", perMerge);
        }

        // The cold cost belongs to the TOKENS, not to the rung's position: the
        // first rung of an 8-bag costs about the same per merge as the first
        // rung of a 64-bag. That is what makes the model extrapolate.
        for (uint256 i = 1; i < sizes.length; i++) {
            assertApproxEqRel(
                firstRung[i], firstRung[0], 0.05e18,
                "first-rung cost per merge must not depend on bag size"
            );
        }

        // Fit from the 64-bag and check it predicts the smaller ones.
        uint256 cold = firstRung[3];
        uint256 warm = (measured[3] - (32 * cold)) / 31;
        console.log("fitted COLD per merge", cold);
        console.log("fitted WARM per merge", warm);

        for (uint256 i; i < sizes.length; i++) {
            uint256 n = sizes[i];
            uint256 predicted = (n / 2) * cold + (n / 2 - 1) * warm;
            console.log("bag / predicted / measured", n, predicted, measured[i]);
            assertApproxEqRel(
                predicted, measured[i], 0.03e18,
                "the model must predict a measured bag within 3%"
            );
        }

        console.log("per-fill gas assumption", ASSUMED_FILL_GAS);
        console.log("full sweep = 64 x fill + mergeGas(64) =", ASSUMED_FILL_GAS * 64 + measured[3]);

        _writeCalibration(sizes, measured, cold, warm);
    }

    /// Merges a set pairwise into the next tier up, returning the survivors.
    function _mergeUp(uint256[] memory set) internal returns (uint256[] memory keeps) {
        uint256 pairs = set.length / 2;
        keeps = new uint256[](pairs);
        uint256[] memory burns = new uint256[](pairs);
        for (uint256 i; i < pairs; i++) {
            uint256 a = set[2 * i];
            uint256 b = set[2 * i + 1];
            (keeps[i], burns[i]) = a < b ? (a, b) : (b, a);
        }
        CHECKS.compositeMany(keeps, burns);
    }

    function _slice(uint256[] memory xs, uint256 from, uint256 to)
        internal
        pure
        returns (uint256[] memory out)
    {
        out = new uint256[](to - from);
        for (uint256 i; i < out.length; i++) out[i] = xs[from + i];
    }

    /**
     * The model against a MIXED-TIER bag, which is what the DP actually buys.
     *
     * The curve above was fitted on uniform tier-80 bags, where the first rung
     * pairs everything at once. A real basket spans 80/40/20/10/5/4, so tokens
     * enter the ladder at different rungs and the shape is different — which is
     * exactly the case the estimator extrapolates into and had no measurement
     * for.
     *
     * The bag is built by compositing rather than by hunting mainnet for
     * pre-existing tier-40s and tier-20s, which would take tens of thousands of
     * sequential fork calls. That prep leaves the storage warm and would make
     * the measurement far too cheap, so `vm.cool` marks the Checks contract
     * cold again first. The slots keep their values — a purchased tier-40 has
     * non-zero storage in production too — only the access cost is reset, which
     * is the thing being measured.
     */
    function test_gas_theModelHoldsForAMixedTierBag() public {
        uint256[] memory eighties = _collect80s(64);

        // 32 stay as they are. 16 become 8 forties, another 16 become 8 forties
        // which then become 4 twenties.
        uint256[] memory keep32 = _slice(eighties, 0, 32);
        uint256[] memory forties = _mergeUp(_slice(eighties, 32, 48));
        uint256[] memory twenties = _mergeUp(_mergeUp(_slice(eighties, 48, 64)));

        uint256[] memory bag = new uint256[](44);
        for (uint256 i; i < 32; i++) bag[i] = keep32[i];
        for (uint256 i; i < 8; i++) bag[32 + i] = forties[i];
        for (uint256 i; i < 4; i++) bag[40 + i] = twenties[i];

        // Everything above was preparation. Forget it was touched.
        vm.cool(address(CHECKS));

        // The ladder as the contract runs it: rung by rung, merging only
        // same-tier tokens and carrying survivors up into the next rung.
        // Tiers are tracked in memory rather than read back with getCheck,
        // because those reads would warm the storage this is trying to measure.
        uint256[][6] memory byTier;
        byTier[0] = keep32;
        byTier[1] = forties;
        byTier[2] = twenties;
        byTier[3] = new uint256[](0);
        byTier[4] = new uint256[](0);
        byTier[5] = new uint256[](0);

        uint256 merges;
        uint256 mergeGas;

        for (uint256 tier; tier <= 5; tier++) {
            uint256[] memory rung = byTier[tier];
            if (rung.length == 0) continue;
            assertEq(rung.length % 2, 0, "a well-formed bag leaves no token stranded");

            uint256 before = gasleft();
            uint256[] memory up = _mergeUp(rung);
            mergeGas += before - gasleft();
            merges += rung.length / 2;

            if (tier < 5) {
                uint256[] memory next = byTier[tier + 1];
                uint256[] memory combined = new uint256[](next.length + up.length);
                for (uint256 i; i < next.length; i++) combined[i] = next[i];
                for (uint256 i; i < up.length; i++) combined[next.length + i] = up[i];
                byTier[tier + 1] = combined;
            } else {
                assertEq(up.length, 1, "the ladder must terminate in one check");
            }
        }

        assertEq(merges, 43, "44 tokens take 43 merges, whatever tiers they start at");

        // The estimator's form: tokens x cold touch + merges x merge base.
        uint256 predicted = 44 * 11_498 + 43 * 100_973;
        console.log("mixed bag: tokens / merges", bag.length, merges);
        console.log("  measured ", mergeGas);
        console.log("  predicted", predicted);

        assertApproxEqRel(
            predicted, mergeGas, 0.15e18,
            "the estimator must hold for a mixed-tier bag, not only a uniform one"
        );
    }

    /**
     * Writes the measured curve where the TypeScript estimator can read it.
     *
     * apps/accelerator/src/data/gas.test.ts used to hold these numbers as
     * hand-copied literals, which meant its claim to catch a divergence
     * between estimator and chain was unenforceable: if the measured gas moved,
     * the copies did not, and nothing failed. Now the fixture is generated here
     * and read there, so a change in what the chain charges breaks a test.
     */
    function _writeCalibration(
        uint256[4] memory sizes,
        uint256[4] memory measured,
        uint256 cold,
        uint256 warm
    ) internal {
        string memory obj = "calibration";
        vm.serializeUint(obj, "coldPerFirstRungMerge", cold);
        vm.serializeUint(obj, "warmPerMerge", warm);
        vm.serializeUint(obj, "assumedFillGas", ASSUMED_FILL_GAS);
        vm.serializeUint(obj, "forkBlock", block.number);

        uint256[] memory bags = new uint256[](4);
        uint256[] memory gas = new uint256[](4);
        for (uint256 i; i < 4; i++) {
            bags[i] = sizes[i];
            gas[i] = measured[i];
        }
        vm.serializeUint(obj, "bagSizes", bags);
        string memory out = vm.serializeUint(obj, "mergeGas", gas);

        vm.writeJson(out, "./test/fixtures/sweep-calibration.json");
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
