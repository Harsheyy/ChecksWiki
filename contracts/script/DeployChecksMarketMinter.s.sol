// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Script, console} from "forge-std/Script.sol";
import {ChecksMarketMinter} from "../src/ChecksMarketMinter.sol";

/// @notice Deploys ChecksMarketMinter to mainnet.
/// @dev Deploy from the same wallet that owns ChecksRecipeMinter
///      (0xb7b14847a686db0C9bE10c22A203836E47b5EbC5) so ownership stays
///      consistent across both minters — `Ownable(msg.sender)` makes the
///      broadcasting wallet the owner.
///
/// Dry run (no broadcast, no ETH spent):
///   forge script script/DeployChecksMarketMinter.s.sol \
///     --rpc-url $MAINNET_RPC_URL
///
/// Deploy + verify:
///   forge script script/DeployChecksMarketMinter.s.sol \
///     --rpc-url $MAINNET_RPC_URL \
///     --broadcast --verify --etherscan-api-key $ETHERSCAN_API_KEY \
///     --ledger            # or --interactive / --private-key
///
/// After deploying:
///   1. Record the address in contracts/deployments/mainnet.json
///   2. supabase secrets set CHECKS_MARKET_MINTER_ADDRESS=<address>
///      (market-fulfillment returns 503 until this is set — it pins the
///       Seaport `fulfiller` and must be the deployed contract)
///   3. Set VITE_CHECKS_MARKET_MINTER_ADDRESS in the works app env; the
///      mint button stays hidden until it is present.
contract DeployChecksMarketMinter is Script {
    /// checks.0xharsh.eth — verified 2026-08-16 to resolve to this address
    /// and to match the deployed ChecksRecipeMinter's feeRecipient.
    address constant FEE_RECIPIENT = 0xb7b14847a686db0C9bE10c22A203836E47b5EbC5;

    /// Seaport 1.6 — `information()` on mainnet returns "1.6".
    /// Seeded into the allowlist; further versions go through setSeaport.
    address constant SEAPORT_1_6 = 0x0000000000000068F116a894984e2DB1123eB395;

    function run() external {
        vm.startBroadcast();

        ChecksMarketMinter minter = new ChecksMarketMinter(FEE_RECIPIENT, SEAPORT_1_6);

        vm.stopBroadcast();

        console.log("ChecksMarketMinter deployed:", address(minter));
        console.log("  owner        :", minter.owner());
        console.log("  feeRecipient :", minter.feeRecipient());
        console.log("  serviceFee   :", minter.serviceFee());
        console.log("  seaport 1.6  :", minter.isSeaport(SEAPORT_1_6));
    }
}
