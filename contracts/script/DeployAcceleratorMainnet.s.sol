// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Script, console} from "forge-std/Script.sol";
import {BlackCheckAccelerator} from "../src/BlackCheckAccelerator.sol";

/**
 * @notice Deploys BlackCheckAccelerator to ETHEREUM MAINNET.
 *
 * @dev This spends real money and the result is permanent. Everything the
 *      contract will ever believe about fees, gas reimbursement and the minimum
 *      deposit is fixed at this moment — `FEE_RECIPIENT`, `MAX_PRIORITY_FEE`
 *      and `MAX_REFUND_BPS` are `constant`, and `minDepositWei` is set here and
 *      is `immutable`. There is no admin, no upgrade path and no owner. A
 *      mistake is corrected by deploying again at a new address and abandoning
 *      this one.
 *
 *      DECIDED 2026-09-21: an encrypted keystore. Do NOT pass --private-key —
 *      it lands in shell history, and `contracts/.env` holds a key meant for
 *      anvil's fork which must never be pointed at mainnet. The same key also
 *      owns ChecksRecipeMinter and ChecksMarketMinter and is the hardcoded
 *      FEE_RECIPIENT, so getting it out of plaintext is worth doing regardless
 *      of this deploy.
 *
 * Once, to encrypt the key (prompts for the key, then a password):
 *   cast wallet import accelerator-deployer --interactive
 *
 * Then, to deploy (prompts for that password):
 *   forge script script/DeployAcceleratorMainnet.s.sol \
 *     --rpc-url $MAINNET_RPC_URL --broadcast --verify \
 *     --account accelerator-deployer \
 *     --sender 0xb7b14847a686db0C9bE10c22A203836E47b5EbC5
 *
 * Afterwards, in this order, and not before: verify on Etherscan, record the
 * address in deployments/mainnet.json, add it to FULFILLMENT_ALLOWED_FULFILLERS
 * and to the ACCELERATOR_ADDRESS edge secret, confirm sync-accelerator indexes
 * it, and only then point the frontend at it. The address is undiscoverable
 * until that last step, which is the whole safety margin.
 */
contract DeployAcceleratorMainnet is Script {
    /// Decided 2026-09-21. See AUDIT-NOTES, "Executor gas reimbursement".
    uint256 constant MIN_DEPOSIT = 0.05 ether;

    function run() external {
        // A fork of mainnet also reports chain id 1, which is deliberate: the
        // rehearsal should exercise this script, not a different one. What this
        // guard stops is the opposite mistake — running it against a testnet or
        // a local chain and reading the resulting address as real.
        require(block.chainid == 1, "not mainnet");

        vm.startBroadcast();
        BlackCheckAccelerator accelerator = new BlackCheckAccelerator(MIN_DEPOSIT);
        vm.stopBroadcast();

        console.log("BlackCheckAccelerator:", address(accelerator));
        console.log("");
        console.log("Frozen at this address, forever:");
        console.log("  minDepositWei    :", accelerator.minDepositWei());
        console.log("  FEE_RECIPIENT    :", accelerator.FEE_RECIPIENT());
        console.log("  MAX_PRIORITY_FEE :", accelerator.MAX_PRIORITY_FEE());
        console.log("  MAX_REFUND_BPS   :", accelerator.MAX_REFUND_BPS());
        console.log("  WINDOW (seconds) :", accelerator.WINDOW());
        console.log("  FEE_BPS          :", accelerator.FEE_BPS());
        console.log("");
        console.log("currentPoolId:", accelerator.currentPoolId());
    }
}
