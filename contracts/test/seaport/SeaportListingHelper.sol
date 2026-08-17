// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {
    ISeaport, IChecksToken, Order, OrderParameters, OfferItem,
    ConsiderationItem, ItemType, OrderType
} from "./SeaportTypes.sol";

/// @dev Test-only. Creates genuine, fillable Seaport listings on a mainnet
///      fork without an OpenSea API key and without signing anything: the
///      token is moved to a seller EOA we control, and Seaport's `validate`
///      (called by the offerer) marks the order valid so it fills with an
///      empty signature.
contract SeaportListingHelper is Test {
    ISeaport public constant SEAPORT = ISeaport(0x0000000000000068F116a894984e2DB1123eB395);
    IChecksToken public constant CHECKS = IChecksToken(0x036721e5A769Cc48B3189EFbb9ccE4471E8A48B1);

    uint256 private saltNonce;

    /// @notice List `tokenId` for `priceWei`, payable to a fresh seller EOA.
    function createListing(uint256 tokenId, uint256 priceWei)
        public
        returns (Order memory order, address seller)
    {
        seller = makeAddr(string(abi.encodePacked("seller", vm.toString(tokenId))));

        // Move the token to a seller we control, whoever holds it on the fork.
        address currentOwner = CHECKS.ownerOf(tokenId);
        vm.prank(currentOwner);
        CHECKS.transferFrom(currentOwner, seller, tokenId);

        vm.prank(seller);
        CHECKS.setApprovalForAll(address(SEAPORT), true);

        OfferItem[] memory offer = new OfferItem[](1);
        offer[0] = OfferItem({
            itemType: ItemType.ERC721,
            token: address(CHECKS),
            identifierOrCriteria: tokenId,
            startAmount: 1,
            endAmount: 1
        });

        ConsiderationItem[] memory consideration = new ConsiderationItem[](1);
        consideration[0] = ConsiderationItem({
            itemType: ItemType.NATIVE,
            token: address(0),
            identifierOrCriteria: 0,
            startAmount: priceWei,
            endAmount: priceWei,
            recipient: payable(seller)
        });

        order = Order({
            parameters: OrderParameters({
                offerer: seller,
                zone: address(0),
                offer: offer,
                consideration: consideration,
                orderType: OrderType.FULL_OPEN,
                startTime: block.timestamp,
                endTime: block.timestamp + 1 days,
                zoneHash: bytes32(0),
                salt: ++saltNonce,
                conduitKey: bytes32(0),
                totalOriginalConsiderationItems: 1
            }),
            signature: ""
        });

        Order[] memory toValidate = new Order[](1);
        toValidate[0] = order;
        vm.prank(seller);
        SEAPORT.validate(toValidate);
    }

    /// @notice The calldata a fulfiller sends to Seaport. Stands in for the
    ///         `input_data` OpenSea's fulfillment_data endpoint returns.
    function fulfillCalldata(Order memory order) public pure returns (bytes memory) {
        return abi.encodeCall(ISeaport.fulfillOrder, (order, bytes32(0)));
    }
}
