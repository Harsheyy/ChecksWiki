# Contracts

The three contracts Checks Wiki has on Ethereum mainnet, plus one that is
research only. Built and tested with [Foundry](https://book.getfoundry.sh/).

| Contract | Address | What it does |
|---|---|---|
| `ChecksRecipeMinter` | `0x68D4E9ce1e23274e1Cfb1574D2dBA4Ca84e709aF` | Buys four checks from the TokenStrategy vault and composites them into one, in a single transaction. |
| `ChecksMarketMinter` | `0x0506FBa01d2e88cD232Ed9AE141f6c5F7570EAB9` | The same for four OpenSea listings, filled through Seaport. |
| `BlackCheckAccelerator` | `0xA31Ad08dc8362eD2eB9Dd15C98f707A19b8aA145` | Pools ETH, buys the cheapest set of checks that makes one single check, and pays depositors in $BLKCHK. |
| `RerollHunter` | not listed in `deployments/` | Research for the local-only reroll console. |

All three live contracts are verified on Etherscan and **none has been
audited**. Deploy dates, transactions and constructor values are in
[`deployments/mainnet.json`](deployments/mainnet.json). The reasoning behind the
accelerator, and what is still open about it, is in
[`docs/AUDIT-NOTES.md`](docs/AUDIT-NOTES.md).

## Do not edit a deployed source file

Not even a comment. Solidity hashes the source into the bytecode's metadata, so
a restyled file no longer matches what is on chain and can never be re-verified
against it. If a deployed contract needs a note, put it in `docs/`.

## Working here

```shell
forge build
forge test                              # fork-free suites
forge test --fork-url $MAINNET_RPC_URL  # everything, including real listings
./script/fork-setup.sh                  # anvil fork + deploy, prints the address
```

The fork suites read `MAINNET_RPC_URL` from the environment. `fork-setup.sh` is
for rehearsing a sweep against real listings; the fork must report chain id 1,
because Seaport signatures are bound to it.
