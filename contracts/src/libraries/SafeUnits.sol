// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IBlkChk} from "../interfaces/IBlkChk.sol";

/// @title  SafeUnits
/// @notice Sending $BLKCHK, with the return value checked rather than ignored.
/// @dev    A silent `false` would mark a holder's claim settled while paying
///         them nothing.
library SafeUnits {
    error TransferFailed(address to, uint256 amount);

    function send(IBlkChk token, address to, uint256 amount) internal {
        if (! token.transfer(to, amount)) revert TransferFailed(to, amount);
    }
}
