// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IERC721Receiver} from "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";

interface IChecks {
    function compositeMany(uint256[] calldata tokenIds, uint256[] calldata burnIds) external;
    function safeTransferFrom(address from, address to, uint256 tokenId) external;
    function ownerOf(uint256 tokenId) external view returns (address);
}

/// @title ChecksMarketMinter
/// @notice Atomically fills 4 Seaport listings for Checks tokens and composites
///         them into a single ABCD output in one transaction.
/// @dev The Seaport payload is opaque to this contract by design — OpenSea's
///      fulfillment_data endpoint generates it, including any zone/signature
///      handling. Safety comes from three places instead of reading it:
///      the target allowlist, the post-fill ownership assertions, and
///      exact-value accounting. Per-token price caps are NOT enforceable here;
///      the buyer's guarantee is the total msg.value they sign.
contract ChecksMarketMinter is Ownable, ReentrancyGuard, IERC721Receiver {
    IChecks public constant CHECKS = IChecks(0x036721e5A769Cc48B3189EFbb9ccE4471E8A48B1);
    uint256 public constant MAX_FEE = 0.05 ether;

    uint256 public serviceFee = 0.005 ether;
    address public feeRecipient;

    /// @dev An allowlist rather than a constant: OpenSea has migrated Seaport
    ///      versions before, and a constant would mean redeploying.
    mapping(address => bool) public isSeaport;

    error ZeroAddress();
    error FeeAboveMax(uint256 requested, uint256 max);
    error TargetNotAllowed(address target);
    error LengthMismatch();
    error DuplicateToken();
    error InsufficientPayment(uint256 required, uint256 sent);
    error FillFailed(uint256 index);
    error NotAcquired(uint256 tokenId);
    error FeeTransferFailed();
    error RefundFailed();
    error BalanceNotDrained();

    event RecipeMinted(
        address indexed minter,
        uint256 indexed abcdTokenId,
        uint256 b1,
        uint256 k2,
        uint256 b2,
        uint256 tokenCost,
        uint256 fee
    );
    event FeeRecipientUpdated(address indexed oldRecipient, address indexed newRecipient);
    event ServiceFeeUpdated(uint256 oldFee, uint256 newFee);
    event SeaportUpdated(address indexed target, bool allowed);

    constructor(address _feeRecipient, address _seaport) Ownable(msg.sender) {
        if (_feeRecipient == address(0) || _seaport == address(0)) revert ZeroAddress();
        feeRecipient = _feeRecipient;
        isSeaport[_seaport] = true;
        emit SeaportUpdated(_seaport, true);
    }

    function setFeeRecipient(address _newRecipient) external onlyOwner {
        if (_newRecipient == address(0)) revert ZeroAddress();
        address old = feeRecipient;
        feeRecipient = _newRecipient;
        emit FeeRecipientUpdated(old, _newRecipient);
    }

    function setServiceFee(uint256 _newFee) external onlyOwner {
        if (_newFee > MAX_FEE) revert FeeAboveMax(_newFee, MAX_FEE);
        uint256 old = serviceFee;
        serviceFee = _newFee;
        emit ServiceFeeUpdated(old, _newFee);
    }

    function setSeaport(address target, bool allowed) external onlyOwner {
        if (target == address(0)) revert ZeroAddress();
        isSeaport[target] = allowed;
        emit SeaportUpdated(target, allowed);
    }

    function onERC721Received(address, address, uint256, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        return IERC721Receiver.onERC721Received.selector;
    }

    /// @dev Seaport refunds excess native tokens to the fulfiller, so this
    ///      contract must be able to receive ETH mid-transaction.
    receive() external payable {}
}
