// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {ChecksMarketMinter} from "../src/ChecksMarketMinter.sol";

interface IChecksRead {
    function ownerOf(uint256 tokenId) external view returns (address);
}

/// @notice The test the rest of the suite could not be: real OpenSea calldata,
///         fed to the real contract, against real listings.
///
/// Every other test builds its own Seaport orders — FULL_OPEN, zone 0, no
/// conduit, empty signature — which proves the accounting and composite logic
/// but says nothing about whether OpenSea's actual payload fills. This one
/// replays bytes captured from the live `market-fulfillment` edge function on
/// 2026-08-17 (tokens 2146/11625/15048/13746, Seaport 1.6), pinned to the
/// block they were captured at so the listings are still open.
///
/// The captured payloads are `fulfillBasicOrder_efficient_6GL6yc` calls —
/// selector 0x00000000, that function being named to produce four zero bytes —
/// with `zone == address(0)`, i.e. plain basic orders rather than SignedZone
/// restricted ones. No `extraData` is involved, so nothing here depends on an
/// OpenSea-signed authorization that could expire.
///
/// Regenerate after the listings die:
///   curl -X POST "$SUPABASE_URL/functions/v1/market-fulfillment" \
///     -H "Authorization: Bearer $ANON_KEY" -H 'Content-Type: application/json' \
///     -d '{"tokenIds":[...]}'
/// then update the fixture, FORK_BLOCK and the token/value constants.
contract ChecksMarketMinterRealCalldataTest is Test {
    ChecksMarketMinter minter;

    IChecksRead constant CHECKS = IChecksRead(0x036721e5A769Cc48B3189EFbb9ccE4471E8A48B1);
    address constant SEAPORT = 0x0000000000000068F116a894984e2DB1123eB395;
    address constant FEE_RECIPIENT = 0xb7b14847a686db0C9bE10c22A203836E47b5EbC5;

    /// Block the calldata was captured at — the listings are live here.
    uint256 constant FORK_BLOCK = 25_772_781;

    // All four are divisorIndex 0, so the composite tree is valid.
    uint256 constant K1 = 2146;
    uint256 constant B1 = 11625;
    uint256 constant K2 = 15048;
    uint256 constant B2 = 13746;

    // transaction.value per listing, exactly as OpenSea returned it.
    uint256 constant V1 = 0.15479 ether;
    uint256 constant V2 = 0.1558 ether;
    uint256 constant V3 = 0.198 ether;
    uint256 constant V4 = 0.24 ether;

    function setUp() public {
        vm.createSelectFork(vm.envString("MAINNET_RPC_URL"), FORK_BLOCK);
        minter = new ChecksMarketMinter(FEE_RECIPIENT, SEAPORT);
    }

    function _fixture() internal view returns (bytes[] memory calls, uint256[] memory values) {
        string memory json = vm.readFile("test/fixtures/opensea-fulfillment.json");
        calls = vm.parseJsonBytesArray(json, ".calls");

        values = new uint256[](4);
        values[0] = V1;
        values[1] = V2;
        values[2] = V3;
        values[3] = V4;
    }

    /// @dev The whole point: real payload in, composited ABCD out.
    function test_realOpenSeaCalldata_fillsAndComposites() public {
        (bytes[] memory calls, uint256[] memory values) = _fixture();
        assertEq(calls.length, 4, "fixture should carry 4 calls");

        // The captured calls are basic orders, whose selector is four zero
        // bytes by design. Assert it so a mangled fixture is obvious.
        assertEq(bytes4(calls[0]), bytes4(0x00000000), "unexpected selector");

        // Read the fee into a local FIRST. Solidity evaluates arguments before
        // the outer call, so `minter.serviceFee()` inline in the argument list
        // would consume the `vm.prank` and send the mint from this test
        // contract — which has no ERC721 receiver hook, so the transfer of k1
        // fails with ERC721__TransferToNonReceiver.
        uint256 fee = minter.serviceFee();
        uint256 tokenCost = V1 + V2 + V3 + V4;
        uint256 total = tokenCost + fee;

        address buyer = makeAddr("realBuyer");
        vm.deal(buyer, total);

        uint256 feeBefore = FEE_RECIPIENT.balance;
        // NOT assumed to be zero. On a mainnet fork the deterministic deploy
        // address already holds real ETH, which is exactly what the delta
        // accounting exists to leave alone — so assert the balance is
        // UNCHANGED rather than drained to nothing.
        uint256 minterBefore = address(minter).balance;

        vm.prank(buyer);
        minter.mintRecipe{value: total}(SEAPORT, calls, values, K1, B1, K2, B2, fee);

        // k1 survives all three composites and lands with the buyer.
        assertEq(CHECKS.ownerOf(K1), buyer, "buyer did not receive the ABCD");

        // The three burned tokens must no longer exist.
        vm.expectRevert();
        CHECKS.ownerOf(B1);
        vm.expectRevert();
        CHECKS.ownerOf(K2);
        vm.expectRevert();
        CHECKS.ownerOf(B2);

        assertEq(FEE_RECIPIENT.balance - feeBefore, fee, "fee not paid");
        assertEq(address(minter).balance, minterBefore, "contract balance moved");
        assertEq(buyer.balance, 0, "buyer over/under charged");
    }

    /// @dev Proves the fills are what delivered the tokens: with one call
    ///      dropped, verify-by-effect must reject rather than composite.
    function test_realOpenSeaCalldata_partialFillIsRejected() public {
        (bytes[] memory calls, uint256[] memory values) = _fixture();

        bytes[] memory three = new bytes[](3);
        uint256[] memory threeValues = new uint256[](3);
        for (uint256 i; i < 3; ++i) {
            three[i] = calls[i];
            threeValues[i] = values[i];
        }

        // Hoisted for the same reason as above: an inline serviceFee() call
        // would consume the expectRevert.
        uint256 fee = minter.serviceFee();
        address buyer = makeAddr("realBuyer2");
        uint256 total = V1 + V2 + V3 + fee;
        vm.deal(buyer, total);

        vm.prank(buyer);
        vm.expectRevert(abi.encodeWithSelector(ChecksMarketMinter.NotAcquired.selector, B2));
        minter.mintRecipe{value: total}(SEAPORT, three, threeValues, K1, B1, K2, B2, fee);
    }
}
