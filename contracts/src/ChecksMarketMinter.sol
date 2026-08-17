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

    /// @dev In-flight flag so `onERC721Received` can distinguish tokens moved
    ///      by our own Seaport fills from tokens donated/pushed in by anyone
    ///      else. Without this, a donated Check sitting in the contract lets
    ///      an attacker call `mintRecipe` with trivial/empty fills, pass the
    ///      verify-by-effect check for free, and walk away with it.
    bool private _minting;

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
    error UnexpectedToken();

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

    /// @notice Fill Seaport listings for 4 Checks and composite them into one ABCD.
    /// @param seaport      An allowlisted Seaport address; every call is sent here.
    /// @param seaportCalls Opaque calldata from OpenSea's fulfillment_data endpoint.
    /// @param values       ETH to forward with each corresponding call.
    /// @dev The token surviving all 3 composites is `k1` — that is what the caller receives.
    function mintRecipe(
        address seaport,
        bytes[] calldata seaportCalls,
        uint256[] calldata values,
        uint256 k1,
        uint256 b1,
        uint256 k2,
        uint256 b2
    ) external payable nonReentrant {
        if (!isSeaport[seaport]) revert TargetNotAllowed(seaport);

        uint256 n = seaportCalls.length;
        if (n != 4) revert LengthMismatch();
        if (n != values.length) revert LengthMismatch();

        _minting = true;

        // Checks catches tokenId == burnId within a pair, but not a collision
        // across pairs — an unguarded k1 == k2 would burn a token we then try
        // to transfer.
        if (
            k1 == b1 || k1 == k2 || k1 == b2 ||
            b1 == k2 || b1 == b2 || k2 == b2
        ) revert DuplicateToken();

        // Balance before this call's value landed. Absolute-zero checks would
        // brick the contract if anyone force-sent ETH to it.
        uint256 startBalance = address(this).balance - msg.value;

        uint256 tokenCost;
        for (uint256 i; i < n; ++i) {
            tokenCost += values[i];
        }
        uint256 required = tokenCost + serviceFee;
        if (msg.value < required) revert InsufficientPayment(required, msg.value);

        for (uint256 i; i < n; ++i) {
            (bool ok,) = seaport.call{value: values[i]}(seaportCalls[i]);
            if (!ok) revert FillFailed(i);
        }

        // Verify by effect. This is the load-bearing check: whatever the opaque
        // payload did, we only proceed if we actually hold all four tokens.
        if (CHECKS.ownerOf(k1) != address(this)) revert NotAcquired(k1);
        if (CHECKS.ownerOf(b1) != address(this)) revert NotAcquired(b1);
        if (CHECKS.ownerOf(k2) != address(this)) revert NotAcquired(k2);
        if (CHECKS.ownerOf(b2) != address(this)) revert NotAcquired(b2);

        uint256[] memory keep = new uint256[](3);
        uint256[] memory burn = new uint256[](3);
        keep[0] = k1; burn[0] = b1;
        keep[1] = k2; burn[1] = b2;
        keep[2] = k1; burn[2] = k2;
        CHECKS.compositeMany(keep, burn);

        CHECKS.safeTransferFrom(address(this), msg.sender, k1);

        (bool feeOk,) = feeRecipient.call{value: serviceFee}("");
        if (!feeOk) revert FeeTransferFailed();

        // Refund everything above where we started — this returns the caller's
        // overpayment *and* any excess native token Seaport handed back.
        uint256 refund = address(this).balance - startBalance;
        if (refund > 0) {
            (bool refundOk,) = msg.sender.call{value: refund}("");
            if (!refundOk) revert RefundFailed();
        }
        if (address(this).balance != startBalance) revert BalanceNotDrained();

        _minting = false;

        // True spend, not the amount offered: if Seaport refunded excess
        // native token mid-fill, sum(values) would overstate the real cost.
        uint256 actualCost = msg.value - serviceFee - refund;

        emit RecipeMinted(msg.sender, k1, b1, k2, b2, actualCost, serviceFee);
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
        view
        returns (bytes4)
    {
        if (msg.sender != address(CHECKS) || !_minting) revert UnexpectedToken();
        return IERC721Receiver.onERC721Received.selector;
    }

    /// @dev Seaport refunds excess native tokens to the fulfiller, so this
    ///      contract must be able to receive ETH mid-transaction.
    receive() external payable {}
}
