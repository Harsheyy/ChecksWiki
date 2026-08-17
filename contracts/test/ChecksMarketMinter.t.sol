// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {ChecksMarketMinter} from "../src/ChecksMarketMinter.sol";

contract ChecksMarketMinterTest is Test {
    ChecksMarketMinter minter;
    address owner = address(0x0FFE);
    address feeRecipient = address(0xFEE);
    address constant SEAPORT = 0x0000000000000068F116a894984e2DB1123eB395;

    function setUp() public {
        vm.createSelectFork(vm.envString("MAINNET_RPC_URL"));
        vm.prank(owner);
        minter = new ChecksMarketMinter(feeRecipient, SEAPORT);
    }

    function test_constructor_setsFeeRecipient() public view {
        assertEq(minter.feeRecipient(), feeRecipient);
    }

    function test_constructor_setsOwnerToDeployer() public view {
        assertEq(minter.owner(), owner);
    }

    function test_constructor_initialServiceFeeIs005Eth() public view {
        assertEq(minter.serviceFee(), 0.005 ether);
    }

    function test_constructor_allowlistsSeaport() public view {
        assertTrue(minter.isSeaport(SEAPORT));
    }

    function test_constructor_revertsOnZeroFeeRecipient() public {
        vm.expectRevert(ChecksMarketMinter.ZeroAddress.selector);
        new ChecksMarketMinter(address(0), SEAPORT);
    }

    function test_constructor_revertsOnZeroSeaport() public {
        vm.expectRevert(ChecksMarketMinter.ZeroAddress.selector);
        new ChecksMarketMinter(feeRecipient, address(0));
    }

    function test_setServiceFee_revertsAboveMax() public {
        vm.prank(owner);
        vm.expectRevert(
            abi.encodeWithSelector(ChecksMarketMinter.FeeAboveMax.selector, 0.06 ether, 0.05 ether)
        );
        minter.setServiceFee(0.06 ether);
    }

    function test_setSeaport_togglesAllowlist() public {
        address other = address(0xBEEF);
        vm.prank(owner);
        minter.setSeaport(other, true);
        assertTrue(minter.isSeaport(other));

        vm.prank(owner);
        minter.setSeaport(other, false);
        assertFalse(minter.isSeaport(other));
    }

    function test_setSeaport_onlyOwner() public {
        vm.expectRevert();
        minter.setSeaport(address(0xBEEF), true);
    }
}
