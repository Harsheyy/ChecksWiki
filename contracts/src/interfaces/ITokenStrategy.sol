// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title  ITokenStrategy
/// @notice The TokenStrategy vault, which sells Checks it holds.
/// @dev    `sellTargetNFT` takes ONE argument, with the price sent as `value`.
///         Etherscan renders a synthetic `payableAmount (ether)` field above a
///         payable function's real inputs, and transcribing that as a parameter
///         yields a two-arg selector (0x7d7e5e66) that does not exist on the
///         deployed implementation — every call using it reverts. The live
///         proxy carries 0x24abf962 = sellTargetNFT(uint256). This contract had
///         the two-arg form until a fork test caught it. See AUDIT-NOTES.
interface ITokenStrategy {
    function nftForSale(uint256 tokenId) external view returns (uint256);
    function sellTargetNFT(uint256 tokenId) external payable;
}
