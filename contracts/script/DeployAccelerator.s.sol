// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Script, console} from "forge-std/Script.sol";
import {BlackCheckAccelerator} from "../src/BlackCheckAccelerator.sol";

/**
 * @notice Deploys BlackCheckAccelerator to a LOCAL MAINNET FORK.
 *
 * @dev NOT for mainnet. The contract is unaudited, and this script exists so
 *      the frontend can be driven against real Checks, real listings and the
 *      real Black Check contract without any of it being public or permanent.
 *
 * Why a fork rather than a testnet: every dependency here is mainnet-only —
 * Checks VV, the Black Check contract, the TokenStrategy vault, and the
 * Seaport orders themselves. On Sepolia all four would be stand-ins and the
 * listings fiction, so a green run would prove almost nothing.
 *
 * Run:
 *   anvil --fork-url $MAINNET_RPC_URL --fork-block-number 25772781
 *   forge script script/DeployAccelerator.s.sol \
 *     --rpc-url http://127.0.0.1:8545 --broadcast \
 *     --private-key 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
 *
 * That key is anvil's well-known first account. It is public, it is meant to
 * be, and it must never appear in a command pointed at a real network.
 */
contract DeployAccelerator is Script {
    /// 0.05 ETH. The floor exists to bound the depositor list; the 1% figure
    /// the UI quotes is guidance, since the contract cannot see the quote.
    uint256 constant MIN_DEPOSIT = 0.05 ether;

    function run() external {
        vm.startBroadcast();
        BlackCheckAccelerator accelerator = new BlackCheckAccelerator(MIN_DEPOSIT);
        vm.stopBroadcast();

        console.log("BlackCheckAccelerator:", address(accelerator));
        console.log("minDepositWei        :", accelerator.minDepositWei());
        console.log("currentPoolId        :", accelerator.currentPoolId());
    }
}
