// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test, console} from "forge-std/Test.sol";
import {BlackCheckAccelerator} from "../src/BlackCheckAccelerator.sol";
import {IBlackCheckAccelerator} from "../src/interfaces/IBlackCheckAccelerator.sol";

/**
 * The sweep the pool would actually run today.
 *
 * The bag is not invented: it is `optimal_combination_no_editions` from the
 * checkmath snapshot of 2026-08-17 23:30 UTC — the exact 54 tokens the live
 * optimiser selected, weights summing to 64, across four tiers and both
 * venues. Regenerate with:
 *
 *   curl "$SUPABASE_URL/rest/v1/checkmath_snapshots\
 *   ?select=optimal_combination_no_editions&order=computed_at.desc&limit=1" \
 *     -H "apikey: $ANON_KEY"
 *
 * Why this bag matters more than a synthetic one:
 *
 *   - it is MIXED-TIER (48 × 80, 4 × 40, 2 × 20), so the ladder's carry-in
 *     step is exercised: rung 40 is fed by both the 40s bought and the 40s
 *     just minted from the 80s. A homogeneous 64 × 80 bag never tests that.
 *   - 37 of its tokens are TokenStrategy-held, so `sellTargetNFT` runs for
 *     real, against the real vault, at the real `nftForSale` price.
 *
 * Acquisition, by source:
 *   37 bought through TokenStrategy   (real venue, real prices)
 *    3 bought through Seaport         (real captured OpenSea calldata)
 *   14 moved in from their owners     (no captured calldata exists for these)
 *
 * So 40 of 54 are genuinely purchased and both buy paths are covered. The 14
 * are the same limitation as ever: capturing that many simultaneously-live
 * listings is not practical, and the fixture would rot the moment one sold.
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

interface ITokenStrategy {
    function nftForSale(uint256 tokenId) external view returns (uint256);
}

contract BlackCheckAcceleratorRealBagTest is Test {
    BlackCheckAccelerator acc;

    IChecks constant CHECKS = IChecks(0x036721e5A769Cc48B3189EFbb9ccE4471E8A48B1);
    IBlkChk constant BLKCHK = IBlkChk(0x718477C471B335ee0ca29B9f4b95Edd26d2eDE54);
    ITokenStrategy constant VAULT = ITokenStrategy(0x2090Dc81F42f6ddD8dEaCE0D3C3339017417b0Dc);

    uint256 constant FORK_BLOCK = 25_772_781;
    uint256 constant MIN_DEPOSIT = 0.05 ether;

    /// Seaport fixture tokens, in fixture order: 2146, 11625, 15048, 13746.
    /// The bag wants the last three; 2146 is not in it.
    uint256 constant F_11625 = 0.1558 ether;
    uint256 constant F_15048 = 0.198 ether;
    uint256 constant F_13746 = 0.24 ether;

    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address executor = makeAddr("executor");
    uint256 preExistingWei;

    function setUp() public {
        vm.createSelectFork(vm.envString("MAINNET_RPC_URL"), FORK_BLOCK);
        vm.etch(alice, "");
        vm.etch(bob, "");
        vm.etch(executor, "");
        acc = new BlackCheckAccelerator(MIN_DEPOSIT);
        preExistingWei = address(acc).balance;
    }

    /// The 37 TokenStrategy-held tokens from the snapshot.
    function _tokenWorksIds() internal pure returns (uint256[] memory ids) {
        ids = new uint256[](37);
        uint16[37] memory raw = [
            1480, 2243, 2332, 3199, 3637, 3960, 4277, 4399, 4815, 4859,
            5448, 5488, 5798, 7244, 7752, 7817, 7926, 8693, 9131, 9536,
            10217, 10346, 10539, 11932, 12869, 13264, 13753, 14113, 14295, 14613,
            14620, 14655, 14697, 15081, 15256, 15538, 15889
        ];
        for (uint256 i; i < 37; i++) ids[i] = raw[i];
    }

    /// The OpenSea-listed tokens with no captured calldata: moved in instead.
    function _deliveredIds() internal pure returns (uint256[] memory ids) {
        ids = new uint256[](14);
        uint16[14] memory raw = [
            823, 8127, // tier 20
            526, 3739, 9210, 3037, // tier 40
            2473, 902, 13145, 5146, 2398, 15267, 10533, 3754 // tier 80
        ];
        for (uint256 i; i < 14; i++) ids[i] = raw[i];
    }

    /// The three the Seaport fixture can actually buy.
    function _boughtOnSeaport() internal pure returns (uint256[] memory ids) {
        ids = new uint256[](3);
        (ids[0], ids[1], ids[2]) = (11625, 15048, 13746);
    }

    function _seaportFills() internal view returns (bytes[] memory calls, uint256[] memory values) {
        bytes[] memory all =
            vm.parseJsonBytesArray(vm.readFile("test/fixtures/opensea-fulfillment.json"), ".calls");
        // Drop index 0 (token 2146) — the optimiser did not select it.
        calls = new bytes[](3);
        (calls[0], calls[1], calls[2]) = (all[1], all[2], all[3]);
        values = new uint256[](3);
        (values[0], values[1], values[2]) = (F_11625, F_15048, F_13746);
    }

    function _prices(uint256[] memory ids) internal view returns (uint256[] memory out) {
        out = new uint256[](ids.length);
        for (uint256 i; i < ids.length; i++) out[i] = VAULT.nftForSale(ids[i]);
    }

    function _deliver(uint256[] memory ids) internal {
        for (uint256 i; i < ids.length; i++) {
            address owner = CHECKS.ownerOf(ids[i]);
            vm.prank(owner);
            CHECKS.transferFrom(owner, address(acc), ids[i]);
        }
    }

    function _fullBag() internal pure returns (uint256[] memory all) {
        uint256[] memory tw = _tokenWorksIds();
        uint256[] memory os = _boughtOnSeaport();
        uint256[] memory dl = _deliveredIds();
        all = new uint256[](54);
        uint256 n;
        for (uint256 i; i < tw.length; i++) all[n++] = tw[i];
        for (uint256 i; i < os.length; i++) all[n++] = os[i];
        for (uint256 i; i < dl.length; i++) all[n++] = dl[i];
    }

    // ── The real sweep ───────────────────────────────────────────────────────

    function test_realOptimalBag_sweepsEndToEnd() public {
        uint256[] memory twIds = _tokenWorksIds();
        uint256[] memory twPrices = _prices(twIds);
        (bytes[] memory calls, uint256[] memory values) = _seaportFills();

        uint256 expectedSpend;
        for (uint256 i; i < twPrices.length; i++) expectedSpend += twPrices[i];
        expectedSpend += F_11625 + F_15048 + F_13746;

        // Fund generously; the surplus refunds pro-rata anyway.
        vm.deal(alice, 6 ether);
        vm.prank(alice);
        acc.deposit{value: 6 ether}();
        vm.deal(bob, 18 ether);
        vm.prank(bob);
        acc.deposit{value: 18 ether}();

        _deliver(_deliveredIds());
        uint256[] memory bag = _fullBag();

        vm.fee(8 gwei);
        vm.txGasPrice(10 gwei);
        vm.prank(executor);
        acc.execute(calls, values, twIds, twPrices, bag);

        BlackCheckAccelerator.Pool memory p = acc.getPool(0);

        // ── Both venues really paid ──────────────────────────────────────────
        assertEq(uint256(p.state), uint256(IBlackCheckAccelerator.State.Distributed));
        assertEq(p.ethSpentWei, expectedSpend, "spend must equal vault prices plus listing prices");
        for (uint256 i; i < twIds.length; i++) {
            // Bought, not gifted: the vault held these a moment ago.
            assertTrue(_wasAcquired(twIds[i], p.finalTokenId), "token works purchase did not land");
        }

        // ── The mixed-tier ladder really ran ─────────────────────────────────
        assertEq(p.finalTokenId, _min(bag), "the lowest id in the bag survives");
        assertEq(CHECKS.getCheck(p.finalTokenId).stored.divisorIndex, 6, "must be a single check");
        assertEq(CHECKS.ownerOf(p.finalTokenId), address(BLKCHK), "must end up in BlackCheck");

        // ── The mint ─────────────────────────────────────────────────────────
        assertGe(p.blkchkMinted, acc.SINGLE_CHECK_UNITS());

        uint256 aliceUnits = (p.distributableUnits * 6 ether) / 24 ether;
        uint256 bobUnits = (p.distributableUnits * 18 ether) / 24 ether;
        assertEq(aliceUnits + bobUnits + p.feeUnits, p.blkchkMinted, "units reconcile exactly");

        console.log("tokens in bag        ", bag.length);
        console.log("bought via vault     ", twIds.length);
        console.log("bought via seaport   ", calls.length);
        console.log("eth spent            ", p.ethSpentWei);
        console.log("minted               ", p.blkchkMinted);
        console.log("final token          ", p.finalTokenId);
        console.log("executor refund      ", p.executorRefundWei);
    }

    /// A token that was composited away is burned; the survivor is still held.
    function _wasAcquired(uint256 tokenId, uint256 survivor) internal view returns (bool) {
        if (tokenId == survivor) return true;
        try CHECKS.ownerOf(tokenId) returns (address) {
            return false; // still exists and was never merged — a failed buy
        } catch {
            return true; // burned by the ladder, so we owned it
        }
    }

    function _min(uint256[] memory xs) internal pure returns (uint256 m) {
        m = xs[0];
        for (uint256 i = 1; i < xs.length; i++) if (xs[i] < m) m = xs[i];
    }
}
