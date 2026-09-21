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

# --legacy, because forge's EIP-1559 estimation asks anvil for fee history,
# anvil forwards that upstream, and a rate-limited or flaky fork source turns
# it into "Failed to get EIP-1559 fees". The fork's gas price is fiction
# anyway.
#
# Not piped into grep: that swallowed a failed broadcast once and still printed
# the address from the SIMULATION, so the setup looked like it had worked and
# the contract had no code. Failures must be loud here.
forge script script/DeployAccelerator.s.sol \
  --rpc-url "$RPC" --broadcast --legacy --with-gas-price 1000000000 \
  --private-key "$DEPLOYER_KEY"

DEPLOYED=$(python3 -c "
import json
d = json.load(open('broadcast/DeployAccelerator.s.sol/1/run-latest.json'))
print(next(t['contractAddress'] for t in d['transactions']
           if t.get('contractName') == 'BlackCheckAccelerator'))
")

# Assert rather than announce: a printed address that has no code behind it is
# worse than an error, because everything downstream quietly reads zeroes.
if [ "$(cast code "$DEPLOYED" --rpc-url "$RPC")" = "0x" ]; then
  echo "FAILED: no code at $DEPLOYED — the broadcast did not land." >&2
  exit 1
fi
echo
echo "BlackCheckAccelerator: $DEPLOYED"

echo
echo "In apps/accelerator/.env set:"
echo "  VITE_CHAIN_MODE=1"
echo "  VITE_ACCELERATOR_ADDRESS=$DEPLOYED"
echo "  VITE_RPC_URL=$RPC"
