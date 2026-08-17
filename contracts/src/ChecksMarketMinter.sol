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

    /// @dev In-flight flag so `onERC721Received` rejects tokens pushed in by
    ///      anyone outside a mint. This is defence in depth ONLY: the hook
    ///      fires only on `safeTransferFrom`, and anyone can plain
    ///      `transferFrom` a Check into this contract (Seaport itself does).
    ///      The real guard against an attacker riding a donated token through
    ///      verify-by-effect is the pre-fill `AlreadyOwned` check in
    ///      `mintRecipe`, not this flag.
    bool private _minting;

    error ZeroAddress();
    error FeeAboveMax(uint256 requested, uint256 max);
    error FeeAboveCallerMax(uint256 current, uint256 callerMax);
    error AlreadyOwned(uint256 tokenId);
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
    /// @param maxFee       The highest `serviceFee` the caller will accept. Without
    ///                     this the caller signs `msg.value` but not the fee, so a
    ///                     compromised owner could raise `serviceFee` to `MAX_FEE`
    ///                     in a preceding transaction and skim the overpayment.
    /// @dev The token surviving all 3 composites is `k1` — that is what the caller receives.
    function mintRecipe(
        address seaport,
        bytes[] calldata seaportCalls,
        uint256[] calldata values,
        uint256 k1,
        uint256 b1,
        uint256 k2,
        uint256 b2,
        uint256 maxFee
    ) external payable nonReentrant {
        if (!isSeaport[seaport]) revert TargetNotAllowed(seaport);
        if (serviceFee > maxFee) revert FeeAboveCallerMax(serviceFee, maxFee);

        // Bounded, not pinned at 4. One bulk `fulfillAvailableOrders` covering
        // all four listings is the gas-efficient path OpenSea recommends, and
        // pinning the count to 4 would forbid it. The count was never a safety
        // control either — four zero-value no-op calls satisfy `== 4` just as
        // easily. What actually guards the tokens is `AlreadyOwned` plus the
        // verify-by-effect assertions, and both are indifferent to how many
        // calls delivered them. The upper bound is only a gas ceiling.
        if (seaportCalls.length == 0 || seaportCalls.length > 4) revert LengthMismatch();
        if (seaportCalls.length != values.length) revert LengthMismatch();

        _minting = true;

        _preflightTokens(k1, b1, k2, b2);

        // Balance before this call's value landed. Absolute-zero checks would
        // brick the contract if anyone force-sent ETH to it.
        uint256 startBalance = address(this).balance - msg.value;

        uint256 tokenCost = _totalValue(values);
        if (msg.value < tokenCost + serviceFee) {
            revert InsufficientPayment(tokenCost + serviceFee, msg.value);
        }

        _executeFills(seaport, seaportCalls, values);

        // Verify by effect. This is the load-bearing check: whatever the opaque
        // payload did, we only proceed if we actually hold all four tokens.
        if (CHECKS.ownerOf(k1) != address(this)) revert NotAcquired(k1);
        if (CHECKS.ownerOf(b1) != address(this)) revert NotAcquired(b1);
        if (CHECKS.ownerOf(k2) != address(this)) revert NotAcquired(k2);
        if (CHECKS.ownerOf(b2) != address(this)) revert NotAcquired(b2);

        _compositeInto(k1, b1, k2, b2);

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

    /// @dev Split out of `mintRecipe` purely to keep it under the stack limit.
    ///      Rejects colliding ids and any token we already hold.
    function _preflightTokens(uint256 k1, uint256 b1, uint256 k2, uint256 b2) internal view {
        // Checks catches tokenId == burnId within a pair, but not a collision
        // across pairs — an unguarded k1 == k2 would burn a token we then try
        // to transfer.
        if (
            k1 == b1 || k1 == k2 || k1 == b2 ||
            b1 == k2 || b1 == b2 || k2 == b2
        ) revert DuplicateToken();

        // The verify-by-effect check after the fills only proves we hold the
        // tokens, not that the fills are what put them here. Anyone can plain
        // `transferFrom` a Check into this contract (the hook gate below only
        // sees `safeTransferFrom`), and four zero-value no-op Seaport calls
        // satisfy both the length and success checks — so a donated token
        // would otherwise be composited away for gas. Requiring we do NOT
        // already hold them forces every token to arrive via a fill.
        if (CHECKS.ownerOf(k1) == address(this)) revert AlreadyOwned(k1);
        if (CHECKS.ownerOf(b1) == address(this)) revert AlreadyOwned(b1);
        if (CHECKS.ownerOf(k2) == address(this)) revert AlreadyOwned(k2);
        if (CHECKS.ownerOf(b2) == address(this)) revert AlreadyOwned(b2);
    }

    function _totalValue(uint256[] calldata values) internal pure returns (uint256 total) {
        for (uint256 i; i < values.length; ++i) {
            total += values[i];
        }
    }

    function _executeFills(
        address seaport,
        bytes[] calldata seaportCalls,
        uint256[] calldata values
    ) internal {
        for (uint256 i; i < seaportCalls.length; ++i) {
            (bool ok,) = seaport.call{value: values[i]}(seaportCalls[i]);
            if (!ok) revert FillFailed(i);
        }
    }

    function _compositeInto(uint256 k1, uint256 b1, uint256 k2, uint256 b2) internal {
        uint256[] memory keep = new uint256[](3);
        uint256[] memory burn = new uint256[](3);
        keep[0] = k1; burn[0] = b1;
        keep[1] = k2; burn[1] = b2;
        keep[2] = k1; burn[2] = k2;
        CHECKS.compositeMany(keep, burn);
    }

    /// @notice Update where the service fee is sent.
    /// @dev ACCEPTED RISK: a compromised owner can permanently brick minting by
    ///      pointing this at a contract that reverts on receive — every
    ///      `mintRecipe` would then revert at `FeeTransferFailed`. This is a
    ///      liveness-only failure (no user funds are at risk: the whole
    ///      transaction unwinds), so the fee is deliberately kept push-based
    ///      rather than converted to pull payments.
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
