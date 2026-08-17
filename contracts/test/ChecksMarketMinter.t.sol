// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {ChecksMarketMinter} from "../src/ChecksMarketMinter.sol";
import {SeaportListingHelper} from "./seaport/SeaportListingHelper.sol";
import {Order, IChecksToken} from "./seaport/SeaportTypes.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface IChecksRead {
    function ownerOf(uint256 tokenId) external view returns (address);
}

/// @dev Mirrors the on-chain `StoredCheck` / `Check` struct layouts from
///      Source/IChecks.sol exactly (field order/types) so `getCheck`'s ABI
///      return data decodes correctly. Only `stored.divisorIndex` is read.
interface IChecksFull {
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

    function getCheck(uint256 tokenId) external view returns (Check memory check);
}

contract ChecksMarketMinterTest is Test {
    ChecksMarketMinter minter;
    address owner = address(0x0FFE);
    address feeRecipient = address(0xFEE);
    address constant SEAPORT = 0x0000000000000068F116a894984e2DB1123eB395;

    SeaportListingHelper helper;
    IChecksRead constant CHECKS_READ = IChecksRead(0x036721e5A769Cc48B3189EFbb9ccE4471E8A48B1);
    IChecksFull constant CHECKS_FULL = IChecksFull(0x036721e5A769Cc48B3189EFbb9ccE4471E8A48B1);
    IChecksToken constant CHECKS_TOKEN = IChecksToken(0x036721e5A769Cc48B3189EFbb9ccE4471E8A48B1);

    uint256 constant K1 = 482;
    uint256 constant B1 = 9743;
    uint256 constant K2 = 10668;
    uint256 constant B2 = 3343;

    uint256 constant P1 = 1 ether;
    uint256 constant P2 = 1.1 ether;
    uint256 constant P3 = 1.2 ether;
    uint256 constant P4 = 1.3 ether;

    /// @dev Pinned so the suite does not silently depend on today's mainnet
    ///      state of tokens 482/9743/10668/3343 (ownership, listings, whether
    ///      they have already been composited away).
    uint256 constant FORK_BLOCK = 25_772_000;

    /// @dev The `maxFee` most tests pass: they do not exercise the fee ceiling,
    ///      so they accept whatever the contract currently charges. Read once
    ///      in setUp rather than inline at the call sites, because an external
    ///      staticcall in an argument list consumes a pending `vm.prank`.
    uint256 maxFee;

    function setUp() public {
        vm.createSelectFork(vm.envString("MAINNET_RPC_URL"), FORK_BLOCK);
        vm.prank(owner);
        minter = new ChecksMarketMinter(feeRecipient, SEAPORT);
        maxFee = minter.serviceFee();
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

    /// @dev Lists all 4 tokens and returns the calldata + values arrays.
    function _listAll()
        internal
        returns (bytes[] memory calls, uint256[] memory values)
    {
        if (address(helper) == address(0)) helper = new SeaportListingHelper();

        uint256[4] memory ids = [K1, B1, K2, B2];
        uint256[4] memory prices = [P1, P2, P3, P4];

        calls = new bytes[](4);
        values = new uint256[](4);
        for (uint256 i; i < 4; ++i) {
            (Order memory order,) = helper.createListing(ids[i], prices[i]);
            calls[i] = helper.fulfillCalldata(order);
            values[i] = prices[i];
        }
    }

    function test_mintRecipe_happyPath() public {
        (bytes[] memory calls, uint256[] memory values) = _listAll();

        address buyer = makeAddr("buyer");
        uint256 tokenCost = P1 + P2 + P3 + P4;
        uint256 total = tokenCost + minter.serviceFee();
        vm.deal(buyer, total);

        uint256 feeBefore = feeRecipient.balance;

        vm.prank(buyer);
        minter.mintRecipe{value: total}(SEAPORT, calls, values, K1, B1, K2, B2, maxFee);

        // k1 is the token that survives all three composites
        assertEq(CHECKS_READ.ownerOf(K1), buyer, "buyer did not receive ABCD");
        assertEq(feeRecipient.balance - feeBefore, minter.serviceFee(), "fee not paid");
        assertEq(address(minter).balance, 0, "contract retained ETH");
        assertEq(buyer.balance, 0, "buyer over/under charged");

        // Prove the composite actually happened, not just a transfer of k1:
        // the three burned tokens must no longer exist (Checks reverts on
        // ownerOf for a burned id).
        vm.expectRevert();
        CHECKS_READ.ownerOf(B1);
        vm.expectRevert();
        CHECKS_READ.ownerOf(K2);
        vm.expectRevert();
        CHECKS_READ.ownerOf(B2);

        // And k1's divisorIndex must have advanced to 2: k1 (divisorIndex 0)
        // composites with b1 (divisorIndex 0) -> 1, then with k2 (which
        // reached divisorIndex 1 via its own b2 composite) -> 2. Checks
        // requires both sides of a composite to share divisorIndex, so this
        // also indirectly confirms the k2+b2 composite happened first.
        IChecksFull.Check memory abcd = CHECKS_FULL.getCheck(K1);
        assertEq(abcd.stored.divisorIndex, 2, "k1 divisorIndex did not advance");
    }

    function test_mintRecipe_refundsExcess() public {
        (bytes[] memory calls, uint256[] memory values) = _listAll();

        address buyer = makeAddr("buyer");
        uint256 total = P1 + P2 + P3 + P4 + minter.serviceFee();
        vm.deal(buyer, total + 0.5 ether);

        vm.prank(buyer);
        minter.mintRecipe{value: total + 0.5 ether}(SEAPORT, calls, values, K1, B1, K2, B2, maxFee);

        assertEq(buyer.balance, 0.5 ether, "excess not refunded");
        assertEq(address(minter).balance, 0, "contract retained ETH");
    }

    function test_mintRecipe_revertsOnNonAllowlistedTarget() public {
        (bytes[] memory calls, uint256[] memory values) = _listAll();
        address buyer = makeAddr("buyer");
        uint256 total = P1 + P2 + P3 + P4 + minter.serviceFee();
        vm.deal(buyer, total);

        address evil = address(0xBAD);
        vm.prank(buyer);
        vm.expectRevert(
            abi.encodeWithSelector(ChecksMarketMinter.TargetNotAllowed.selector, evil)
        );
        minter.mintRecipe{value: total}(evil, calls, values, K1, B1, K2, B2, maxFee);
    }

    function test_mintRecipe_revertsOnUnderpayment() public {
        (bytes[] memory calls, uint256[] memory values) = _listAll();
        address buyer = makeAddr("buyer");
        uint256 total = P1 + P2 + P3 + P4 + minter.serviceFee();
        vm.deal(buyer, total);

        vm.prank(buyer);
        vm.expectRevert(
            abi.encodeWithSelector(
                ChecksMarketMinter.InsufficientPayment.selector, total, total - 1
            )
        );
        minter.mintRecipe{value: total - 1}(SEAPORT, calls, values, K1, B1, K2, B2, maxFee);
    }

    function test_mintRecipe_revertsOnLengthMismatch() public {
        (bytes[] memory calls,) = _listAll();
        uint256[] memory shortValues = new uint256[](3);

        address buyer = makeAddr("buyer");
        vm.deal(buyer, 10 ether);
        vm.prank(buyer);
        vm.expectRevert(ChecksMarketMinter.LengthMismatch.selector);
        minter.mintRecipe{value: 10 ether}(SEAPORT, calls, shortValues, K1, B1, K2, B2, maxFee);
    }

    function test_mintRecipe_revertsOnDuplicateToken() public {
        (bytes[] memory calls, uint256[] memory values) = _listAll();
        address buyer = makeAddr("buyer");
        uint256 total = P1 + P2 + P3 + P4 + minter.serviceFee();
        vm.deal(buyer, total);

        vm.prank(buyer);
        vm.expectRevert(ChecksMarketMinter.DuplicateToken.selector);
        minter.mintRecipe{value: total}(SEAPORT, calls, values, K1, B1, K1, B2, maxFee);
    }

    /// @dev A stale order is the most likely real-world failure: someone else
    ///      bought the token, or the seller cancelled, between our snapshot and
    ///      the transaction landing. The buyer must keep their ETH.
    function test_mintRecipe_revertsWhenOneOrderIsStale() public {
        (bytes[] memory calls, uint256[] memory values) = _listAll();

        // Someone else buys B2 first, invalidating that listing.
        address frontRunner = makeAddr("frontRunner");
        vm.deal(frontRunner, 10 ether);
        vm.prank(frontRunner);
        (bool ok,) = SEAPORT.call{value: P4}(calls[3]);
        assertTrue(ok, "front-run fill failed");

        address buyer = makeAddr("buyer");
        uint256 total = P1 + P2 + P3 + P4 + minter.serviceFee();
        vm.deal(buyer, total);
        uint256 buyerBefore = buyer.balance;

        vm.prank(buyer);
        vm.expectRevert(abi.encodeWithSelector(ChecksMarketMinter.FillFailed.selector, uint256(3)));
        minter.mintRecipe{value: total}(SEAPORT, calls, values, K1, B1, K2, B2, maxFee);

        assertEq(buyer.balance, buyerBefore, "buyer lost ETH on a reverted mint");
        assertEq(address(minter).balance, 0, "contract retained ETH");
    }

    /// @dev Force-sent ETH must not brick the contract, and must not be
    ///      sweepable by the next caller beyond their own refund.
    function test_mintRecipe_toleratesForceSentEth() public {
        (bytes[] memory calls, uint256[] memory values) = _listAll();
        vm.deal(address(minter), 1 ether); // simulates a force-send

        address buyer = makeAddr("buyer");
        uint256 total = P1 + P2 + P3 + P4 + minter.serviceFee();
        vm.deal(buyer, total);

        vm.prank(buyer);
        minter.mintRecipe{value: total}(SEAPORT, calls, values, K1, B1, K2, B2, maxFee);

        assertEq(CHECKS_READ.ownerOf(K1), buyer, "buyer did not receive ABCD");
        assertEq(address(minter).balance, 1 ether, "force-sent ETH was swept");
        assertEq(buyer.balance, 0, "buyer over/under charged");
    }

    /// @dev The only callback the minter makes into caller-controlled code is
    ///      the ERC721 receive hook fired by `CHECKS.safeTransferFrom`. A
    ///      malicious recipient re-enters `mintRecipe` from that hook; since
    ///      `nonReentrant` runs before the function body, the nested call must
    ///      revert on the guard, and that revert must bubble up and unwind the
    ///      whole outer transaction (no partial state, no ETH stuck).
    function test_mintRecipe_reentrancyIsBlocked() public {
        (bytes[] memory calls, uint256[] memory values) = _listAll();

        ReentrantBuyer attacker = new ReentrantBuyer(minter, SEAPORT);
        attacker.arm(calls, values, K1, B1, K2, B2);

        uint256 total = P1 + P2 + P3 + P4 + minter.serviceFee();
        vm.deal(address(attacker), total);

        // The nested call reverts with ReentrancyGuard's own error, which
        // bubbles up and reverts the whole mint.
        vm.expectRevert(ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        attacker.go(total);

        assertEq(address(minter).balance, 0, "contract retained ETH");
    }

    /// @dev Sanity anchor for the divisor-mismatch guard: swapping which
    ///      tokens are paired (k1+k2, b1+b2 instead of k1+b1, k2+b2) still
    ///      pairs same-divisorIndex tokens on a fresh fork, so this must
    ///      succeed. See the note below on why the true mismatch case (pairing
    ///      a divisorIndex-0 token against one already composited to
    ///      divisorIndex 1) is not constructed here.
    function test_mintRecipe_alternatePairingSucceeds() public {
        (bytes[] memory calls, uint256[] memory values) = _listAll();

        address buyer = makeAddr("buyer");
        uint256 total = P1 + P2 + P3 + P4 + minter.serviceFee();
        vm.deal(buyer, total);

        // Swap the pairing so k1(divisor 0) pairs with k2, and b1 with b2 —
        // still all divisor 0, so this must SUCCEED. Sanity anchor for the
        // revert case below.
        vm.prank(buyer);
        minter.mintRecipe{value: total}(SEAPORT, calls, values, K1, K2, B1, B2, maxFee);
        assertEq(CHECKS_READ.ownerOf(K1), buyer);
    }

    /// @dev The recipe is fixed at exactly 4 fills; 3 (or 5) must be rejected
    ///      outright rather than reaching the fill loop.
    function test_mintRecipe_revertsOnZeroCalls() public {
        bytes[] memory noCalls = new bytes[](0);
        uint256[] memory noValues = new uint256[](0);

        address buyer = makeAddr("buyer");
        vm.deal(buyer, 10 ether);
        vm.prank(buyer);
        vm.expectRevert(ChecksMarketMinter.LengthMismatch.selector);
        minter.mintRecipe{value: 10 ether}(SEAPORT, noCalls, noValues, K1, B1, K2, B2, maxFee);
    }

    function test_mintRecipe_revertsOnMoreThanFourCalls() public {
        bytes[] memory fiveCalls = new bytes[](5);
        uint256[] memory fiveValues = new uint256[](5);

        address buyer = makeAddr("buyer");
        vm.deal(buyer, 10 ether);
        vm.prank(buyer);
        vm.expectRevert(ChecksMarketMinter.LengthMismatch.selector);
        minter.mintRecipe{value: 10 ether}(SEAPORT, fiveCalls, fiveValues, K1, B1, K2, B2, maxFee);
    }

    /// @dev The gas-efficient OpenSea path is a single bulk
    ///      `fulfillAvailableOrders` covering all four listings, so a call
    ///      count below 4 must reach the fill loop rather than be rejected up
    ///      front. Filling only K1 proves the length gate let it through: the
    ///      revert comes from verify-by-effect on the first unowned token, not
    ///      from `LengthMismatch`.
    function test_mintRecipe_allowsFewerCallsForBulkFulfillment() public {
        (bytes[] memory calls, uint256[] memory values) = _listAll();

        bytes[] memory oneCall = new bytes[](1);
        uint256[] memory oneValue = new uint256[](1);
        oneCall[0] = calls[0];
        oneValue[0] = values[0];

        address buyer = makeAddr("buyer");
        vm.deal(buyer, 10 ether);
        vm.prank(buyer);
        vm.expectRevert(abi.encodeWithSelector(ChecksMarketMinter.NotAcquired.selector, B1));
        minter.mintRecipe{value: 10 ether}(SEAPORT, oneCall, oneValue, K1, B1, K2, B2, maxFee);
    }

    /// @dev The receive hook must never accept a token from a contract that is
    ///      not the Checks collection, whatever the mint state.
    function test_onERC721Received_revertsForNonChecksCaller() public {
        vm.prank(makeAddr("randomNft"));
        vm.expectRevert(ChecksMarketMinter.UnexpectedToken.selector);
        minter.onERC721Received(address(this), address(this), 1, "");
    }

    /// @dev A contract caller that cannot accept ETH must not be able to mint
    ///      with an overpayment — the refund leg fails and unwinds everything.
    function test_mintRecipe_revertsWhenRefundIsRejected() public {
        (bytes[] memory calls, uint256[] memory values) = _listAll();

        EthRejectingBuyer buyer = new EthRejectingBuyer(minter, SEAPORT);
        uint256 total = P1 + P2 + P3 + P4 + minter.serviceFee();
        vm.deal(address(buyer), total + 0.5 ether);

        vm.expectRevert(ChecksMarketMinter.RefundFailed.selector);
        buyer.go(total + 0.5 ether, calls, values, K1, B1, K2, B2, maxFee);

        assertEq(CHECKS_READ.ownerOf(K1), makeAddr("seller482"), "mint was not unwound");
        assertEq(address(minter).balance, 0, "contract retained ETH");
    }

    /// @dev A token donated straight into the contract (plain `transferFrom`,
    ///      which never fires the receive hook) must not be usable to satisfy
    ///      verify-by-effect: without the pre-fill guard, an attacker pairs 3
    ///      real fills with a zero-value no-op and takes the 4th for gas.
    function test_mintRecipe_revertsWhenTokenAlreadyOwned() public {
        (bytes[] memory calls, uint256[] memory values) = _listAll();

        // Donate K1 into the minter without going through Seaport.
        address holder = CHECKS_READ.ownerOf(K1);
        vm.prank(holder);
        CHECKS_TOKEN.transferFrom(holder, address(minter), K1);
        assertEq(CHECKS_READ.ownerOf(K1), address(minter), "donation setup failed");

        address buyer = makeAddr("buyer");
        uint256 total = P1 + P2 + P3 + P4 + minter.serviceFee();
        vm.deal(buyer, total);

        vm.prank(buyer);
        vm.expectRevert(abi.encodeWithSelector(ChecksMarketMinter.AlreadyOwned.selector, K1));
        minter.mintRecipe{value: total}(SEAPORT, calls, values, K1, B1, K2, B2, maxFee);
    }

    /// @dev The caller signs the fee ceiling, so an owner raising `serviceFee`
    ///      in a preceding transaction cannot skim a pending mint.
    function test_mintRecipe_revertsWhenFeeExceedsCallerMax() public {
        (bytes[] memory calls, uint256[] memory values) = _listAll();

        uint256 signedFee = minter.serviceFee();

        vm.prank(owner);
        minter.setServiceFee(0.05 ether);

        address buyer = makeAddr("buyer");
        uint256 total = P1 + P2 + P3 + P4 + 0.05 ether;
        vm.deal(buyer, total);

        vm.prank(buyer);
        vm.expectRevert(
            abi.encodeWithSelector(
                ChecksMarketMinter.FeeAboveCallerMax.selector, 0.05 ether, signedFee
            )
        );
        minter.mintRecipe{value: total}(SEAPORT, calls, values, K1, B1, K2, B2, signedFee);
    }
}

/// @dev Accepts the ABCD token but has no `receive`, so the refund leg fails.
contract EthRejectingBuyer {
    ChecksMarketMinter immutable minter;
    address immutable seaport;

    constructor(ChecksMarketMinter _minter, address _seaport) {
        minter = _minter;
        seaport = _seaport;
    }

    function go(
        uint256 total,
        bytes[] memory calls,
        uint256[] memory values,
        uint256 k1, uint256 b1, uint256 k2, uint256 b2,
        uint256 maxFee
    ) external {
        minter.mintRecipe{value: total}(seaport, calls, values, k1, b1, k2, b2, maxFee);
    }

    function onERC721Received(address, address, uint256, bytes calldata)
        external
        pure
        returns (bytes4)
    {
        return this.onERC721Received.selector;
    }
}

/// @dev Re-enters mintRecipe from the ERC721 receive hook, the one callback
///      the minter makes into caller-controlled code.
contract ReentrantBuyer {
    ChecksMarketMinter immutable minter;
    address immutable seaport;
    bool entered;

    constructor(ChecksMarketMinter _minter, address _seaport) {
        minter = _minter;
        seaport = _seaport;
    }

    bytes[] calls;
    uint256[] values;
    uint256 k1; uint256 b1; uint256 k2; uint256 b2;
    uint256 maxFee;

    function arm(
        bytes[] memory _calls, uint256[] memory _values,
        uint256 _k1, uint256 _b1, uint256 _k2, uint256 _b2
    ) external {
        calls = _calls; values = _values;
        k1 = _k1; b1 = _b1; k2 = _k2; b2 = _b2;
        maxFee = minter.serviceFee();
    }

    function go(uint256 total) external payable {
        minter.mintRecipe{value: total}(seaport, calls, values, k1, b1, k2, b2, maxFee);
    }

    function onERC721Received(address, address, uint256, bytes calldata)
        external
        returns (bytes4)
    {
        if (!entered) {
            entered = true;
            // Must revert with ReentrancyGuard's error, bubbling up.
            minter.mintRecipe{value: 0}(seaport, calls, values, k1, b1, k2, b2, maxFee);
        }
        return this.onERC721Received.selector;
    }

    receive() external payable {}
}
