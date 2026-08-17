// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {SeaportListingHelper} from "./SeaportListingHelper.sol";
import {ISeaport, IChecksToken, Order} from "./SeaportTypes.sol";

contract SeaportListingHelperTest is Test {
    SeaportListingHelper helper;
    IChecksToken constant CHECKS = IChecksToken(0x036721e5A769Cc48B3189EFbb9ccE4471E8A48B1);
    address constant SEAPORT = 0x0000000000000068F116a894984e2DB1123eB395;

    /// @dev An arbitrary Checks token, confirmed to exist at FORK_BLOCK.
    uint256 constant TOKEN = 482;

    /// @dev Pinned so this suite does not drift with mainnet state.
    uint256 constant FORK_BLOCK = 25_772_000;

    function setUp() public {
        vm.createSelectFork(vm.envString("MAINNET_RPC_URL"), FORK_BLOCK);
        helper = new SeaportListingHelper();
    }

    function test_seaportVersionIsExpected() public view {
        (string memory version,,) = ISeaport(SEAPORT).information();
        assertEq(version, "1.6");
    }

    function test_createdListingIsFillable() public {
        uint256 price = 1 ether;
        (Order memory order, address seller) = helper.createListing(TOKEN, price);

        address buyer = makeAddr("buyer");
        vm.deal(buyer, 10 ether);

        uint256 sellerBefore = seller.balance;

        bytes memory fulfillData = helper.fulfillCalldata(order);
        vm.prank(buyer);
        (bool ok,) = SEAPORT.call{value: price}(fulfillData);

        assertTrue(ok, "fulfillOrder failed");
        assertEq(CHECKS.ownerOf(TOKEN), buyer, "buyer did not receive token");
        assertEq(seller.balance - sellerBefore, price, "seller not paid");
    }
}
