// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IChecks} from "../interfaces/IChecks.sol";

/// @title  Ladder
/// @notice The reading half of the composite ladder: what is held, what tier it
///         sits at, and which tokens pair with which.
/// @dev    Nothing here changes state. The merges themselves, and the revert
///         when a rung will not pair, stay in the accelerator — money and burns
///         must not hide behind a library call.
library Ladder {

    /// @dev Whether `owner` holds `tokenId` right now.
    ///      Checks' `ownerOf` REVERTS for a burned or nonexistent token rather
    ///      than returning the zero address, and by the second rung most of the
    ///      bag has been burned by merges. A bare call would revert the sweep.
    function ownedBy(IChecks checks, address owner, uint256 tokenId) internal view returns (bool) {
        try checks.ownerOf(tokenId) returns (address holder) {
            return holder == owner;
        } catch {
            return false;
        }
    }

    /// @dev Tokens still held whose divisorIndex matches, ids ascending.
    function atDivisor(IChecks checks, address owner, uint256[] memory ids, uint8 divisor)
        internal
        view
        returns (uint256[] memory out)
    {
        uint256 n;
        uint256[] memory buf = new uint256[](ids.length);

        for (uint256 i; i < ids.length;) {
            uint256 id = ids[i];

            // Burned by a merge on an earlier rung.
            if (ownedBy(checks, owner, id) && checks.getCheck(id).stored.divisorIndex == divisor) {
                buf[n++] = id;
            }

            unchecked { ++i; }
        }

        out = new uint256[](n);
        for (uint256 i; i < n;) {
            out[i] = buf[i];

            unchecked { ++i; }
        }
    }

    /// @dev Pair adjacent tokens, keeping the lower id of each pair.
    function pairs(uint256[] memory rung)
        internal
        pure
        returns (uint256[] memory keeps, uint256[] memory burns)
    {
        uint256 count = rung.length / 2;
        keeps = new uint256[](count);
        burns = new uint256[](count);

        for (uint256 i; i < count;) {
            keeps[i] = rung[2 * i];
            burns[i] = rung[2 * i + 1];

            unchecked { ++i; }
        }
    }

    /// @dev Insertion sort, ascending. Bounded by 64 tokens, so the quadratic
    ///      term is fine and a simple algorithm is worth more to a reader.
    function sorted(uint256[] calldata ids) internal pure returns (uint256[] memory out) {
        out = new uint256[](ids.length);
        for (uint256 i; i < ids.length;) {
            out[i] = ids[i];

            unchecked { ++i; }
        }

        for (uint256 i = 1; i < out.length;) {
            uint256 key = out[i];
            uint256 j = i;
            while (j > 0 && out[j - 1] > key) {
                out[j] = out[j - 1];
                --j;
            }
            out[j] = key;

            unchecked { ++i; }
        }
    }
}
