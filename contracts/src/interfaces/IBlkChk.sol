// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title  IBlkChk
/// @notice The Black Check contract. `mint` takes single checks and returns
///         $BLKCHK; the token side is a plain ERC20.
interface IBlkChk {
    function mint(uint256[] calldata tokenIds) external;
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
}
