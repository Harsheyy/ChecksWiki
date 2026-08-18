#!/usr/bin/env bash
#
# Stand up a local mainnet fork with the accelerator deployed on it.
#
# Why a fork and not a testnet: every dependency the accelerator touches is
# mainnet-only — Checks VV, the Black Check contract, the TokenStrategy vault,
# and the Seaport orders themselves. On Sepolia all four would be stand-ins and
# the listings invented, so a green run would prove almost nothing.
#
#   ./script/fork-setup.sh          # start anvil, deploy, print the address
#
set -euo pipefail
cd "$(dirname "$0")/.."
source .env

RPC=${RPC:-http://127.0.0.1:8545}
FORK_BLOCK=${FORK_BLOCK:-25772781}

# anvil's canonical accounts, whose private keys are public by design.
ACCOUNTS=(
  0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266
  0x70997970C51812dc3A010C7d01b50e0d17dc79C8
  0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC
)
DEPLOYER_KEY=0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80

if ! cast block-number --rpc-url "$RPC" >/dev/null 2>&1; then
  echo "starting anvil at block $FORK_BLOCK…"
  anvil --fork-url "$MAINNET_RPC_URL" --fork-block-number "$FORK_BLOCK" --silent &
  sleep 6
fi

# ── The part that is not obvious ────────────────────────────────────────────
# On a MAINNET FORK, anvil's default accounts are not empty EOAs. All three
# carry an EIP-7702 delegation on mainnet (0xef0100 || delegate) pointing at a
# sweeper, so every wei sent to them is forwarded straight out again.
#
# Symptom if you skip this: refunds and payouts "succeed" — the transaction
# reverts nothing, the event fires with the right amount, the contract's
# balance drops — and the recipient's balance does not move. It looks exactly
# like a contract that loses money.
echo "clearing mainnet code from the test accounts…"
for a in "${ACCOUNTS[@]}"; do
  cast rpc anvil_setCode "$a" 0x --rpc-url "$RPC" >/dev/null
done

echo "deploying BlackCheckAccelerator…"
forge script script/DeployAccelerator.s.sol \
  --rpc-url "$RPC" --broadcast --private-key "$DEPLOYER_KEY" 2>&1 |
  grep -E "BlackCheckAccelerator:|minDepositWei|currentPoolId"

echo
echo "Set VITE_CHAIN_MODE=1 and VITE_ACCELERATOR_ADDRESS=<address above> in apps/accelerator/.env"
