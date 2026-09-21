// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title  IChecks
/// @notice The slice of VV Checks this contract calls. Struct layouts are
///         copied from the deployed contract and must not be reordered.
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
    function compositeMany(uint256[] calldata tokenIds, uint256[] calldata burnIds) external;
    function setApprovalForAll(address operator, bool approved) external;
}
