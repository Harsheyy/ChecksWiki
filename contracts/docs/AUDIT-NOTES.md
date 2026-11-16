# BlackCheckAccelerator — notes for the audit

**Status: unaudited, and live on mainnet** at
`0xA31Ad08dc8362eD2eB9Dd15C98f707A19b8aA145` since 2026-09-22. Everything below
was established on a local mainnet fork before that deployment; none of it has
been re-derived against the live contract.

**External review, 2026-09.** A product conversation with the VV team, plus one
person reading the source briefly and recommending it be structured more like
the Checks contract — done in commit `9831b43`. That is the full extent of
outside review: no line-by-line pass, no adversarial review, and the `$BLKCHK`
isolation question below is still open. The contract is therefore still
unaudited, and having deployed it without an audit was a decision taken
knowingly rather than a gap nobody noticed.

```
contracts/src/
  BlackCheckAccelerator.sol        the contract — behavior only
  interfaces/
    IBlackCheckAccelerator.sol     State, Pool, events, errors
    IChecks.sol                    struct layouts copied from the deployed contract
    IBlkChk.sol
    ITokenStrategy.sol             carries the sellTargetNFT selector warning
  libraries/
    Ladder.sol                     the reading half of the ladder; changes no state
    SafeUnits.sol                  $BLKCHK transfers, return value checked
```

Both libraries are `internal` throughout, so they inline at compile time and
need no deploy-time linking. **This document is where the contract's reasoning
lives** — the source carries `@dev` notes that point here rather than essays,
so a claim you cannot find in the code should be findable below.

## What it does

Pools ETH from anyone, buys Checks, composites them into one single check,
deposits it into the Black Check contract, and distributes the minted `$BLKCHK`
pro-rata by wei contributed.

```
Inactive ──first deposit──▶ Active (72h) ──execute──▶ Distributed
                               └──window expires──▶ Refunding
```

There is no operator. `deposit` activates, `execute` and `expire` are both
permissionless, `claim` is pull-based. No participant depends on anyone's
continued cooperation to recover funds.

## Four ways this departs from the spec

Written against `docs/superpowers/specs/2026-08-17-accelerator-lifecycle-design.md`.

1. **The minimum deposit is absolute, not 1% of the target.** See "The minimum
   deposit is absolute" below.

2. **Execution is permissionless, not automatic.** The spec says the deposit
   that crosses the funding threshold triggers the sweep. It cannot: the sweep
   needs Seaport calldata, which is built off-chain against live listings.
   `execute` is instead open to anyone and reimburses its caller's gas, so the
   incentive to call it exists without a privileged role.

3. **The executor's gas is reimbursed from the pool.** Charging ~18M gas to
   whoever happens to cross the funding line would make depositors stall at 99%
   forever. The buffer — 10% over quote for a ladder, 3% for a single — exists
   to cover exactly this, so the cost is socialised across depositors rather
   than falling on one. The economics are "Executor gas reimbursement" below.

4. **The fee is denominated in `$BLKCHK`, not ETH.** 1% of what was minted, plus
   truncation dust. No fee is ever charged in ETH, so a refunding pool returns
   every deposit whole.

## Five things to look at first

### 1. Executor gas reimbursement — the economics, not the code

`execute` repays its caller's gas out of pool funds, bounded three ways:
`block.basefee + 5 gwei`, 15% of the raise, and whatever is actually unspent.

A deep sweep measured **18.2M gas**. At 30 gwei that is ~0.55 ETH. If the
priority cap is too tight during congestion, sending the sweep costs the
executor money and nobody sends it — the pool sits funded and unswept until the
window expires and everyone is refunded. Too generous and a griefing executor
drains the surplus depositors were promised.

**Decided 2026-09-21: `MAX_PRIORITY_FEE = 5 gwei`, `MAX_REFUND_BPS = 1500`.**

`MAX_REFUND_BPS` is a backstop, not a target. The refund is already bounded by
what the sweep actually cost and by what the pool has not spent, so this ceiling
cannot hand anyone money they did not burn. It can only stop a legitimate sweep
from being repaid.

It was set to 900 and then raised to 1500 the same day, on the following
reasoning. Sweep gas is driven by the size of the bag — `fills = N`,
`merges = N-1` — and is essentially independent of the price of checks. A buffer
expressed as a flat percentage of the quote therefore protects in inverse
proportion to the risk:

| quote | raise (+10%) | cap at 900 bps | executor whole below |
|---|---|---|---|
| 6 ETH | 6.60 | 0.594 | ~33 gwei |
| 15.9 ETH | 17.49 | 1.574 | ~86 gwei |
| 40 ETH | 44.00 | 3.960 | ~217 gwei |

A cheap market is exactly where a tight ceiling bites, and a pool can then fund
to 100% and still be unsweepable at ordinary gas prices, for reasons invisible
to everyone involved. 1500 leaves room for a funding target that budgets gas as
an absolute amount derived from the plan — `quote x (1 + drift) + estimated gas`
— rather than guessing it as a fraction of the quote. At a 6 ETH quote under
that model the gas budget is ~0.82 ETH and 900 bps caps below it; 1500 does not.

The buffer itself is off-chain and can be changed at any time. This constant
cannot, which is why it is set permissively enough not to foreclose the better
model.

Break-even, using the measured 18,221,795 gas plus 40,000 `REFUND_OVERHEAD`
against a 17.5 ETH raise with today's flat 10% buffer, where unspent is 1.59 ETH:

| `MAX_REFUND_BPS` | binding cap | executor whole below |
|---|---|---|
| 500 | 0.875 ETH (bps) | ~48 gwei |
| 750 | 1.312 ETH (bps) | ~72 gwei |
| 900 | 1.574 ETH (bps) | ~86 gwei |
| **1500** | **1.590 ETH (unspent)** | **~87 gwei** |

Note what that last row says: **under today's buffer the change from 900 to 1500
does nothing**, because the unspent cap binds first either way. It is not a
loosening of protection now, it is headroom for a funding target that budgets
gas as an absolute amount later. Raising it after deployment would be
impossible; lowering the buffer to match is always possible.

Above ~87 gwei of effective gas price the executor is out of pocket and may
simply not call `execute`. Accepted: a pool funded during sustained congestion
may sit unswept until its window expires, and refund everyone in full.

`MAX_PRIORITY_FEE` went to 5 because the sweep is over half a block and may be
passed over at a thin bid, while not being time-critical to any particular
block — only to the 72-hour window. Each additional gwei is ~0.018 ETH of
exposure to an executor who sets `tx.gasprice` at the cap and pockets the
spread, so 5 costs at most ~0.037 ETH more than 3 in that scenario.

**`REFUND_OVERHEAD` is too small, and known to be.** `gasStart` is taken inside
`execute`, so the refund cannot see the intrinsic 21,000, the calldata, or the
dispatch. `REFUND_OVERHEAD = 40,000` exists to offset that; measured on a fork
the uncovered gap is **~60,100 gas**, and that measurement excludes the
intrinsic and calldata a real transaction also pays, because forge charges
neither. So the true shortfall is larger.

At 45 gwei, 60k gas is ~0.0027 ETH. Left as it is rather than raised, because
it is a rounding error against a sweep costing ~0.8 ETH and the constant cannot
be changed after deployment — but it is a standing small tax on whoever sweeps,
and `AcceleratorExecutorSolvency.t.sol` pins it so it cannot grow unnoticed.

`minDepositWei` stays **0.05 ETH**, set at deploy. It bounds a 17.5 ETH pool at
~350 positions, and it is the product's headline: participation falls from 80
whole checks to 0.05 ETH.

### 1b. What the buffer is actually for — measured, 2026-09-21

Backtested over 610 hourly `checkmath_snapshots` rows joined to hourly mainnet
basefees (2026-08-17 to 2026-09-21), using the measured gas curve above.

**Gas is not what the buffer is protecting against.**

| basefee over 610 hourly samples | gwei |
|---|---|
| p50 | 0.09 |
| p80 | 0.20 |
| p95 | 0.68 |
| p99 | 1.96 |
| max | 5.90 |

At the worst hour in the window a full 54-token composite sweep costs **0.12
ETH**, and a single-check sweep **0.0013 ETH**. Gas consumes a median of
**0.20%** of the buffer and at most **3.79%**. Both the flat policy and a
gas-budgeted one cover 100% of hours.

The earlier analysis in this section reasoned about 45–150 gwei. Those prices
do not occur in this market, and the conclusions that depended on them — that a
flat percentage under-protects, that a gas budget is needed — do not apply at
observed gas. `MAX_REFUND_BPS = 1500` stands because it costs nothing (unspent
binds first under any percentage buffer) and is cheap insurance against a
different gas regime, not because it is needed today.

**The buffer is a drift buffer, and drift is a jump, not a slope.**

How far the quote rises inside a funding window, across 719 windows:

| percentile | rise |
|---|---|
| p50 | 0.0% |
| p80 | 2.2% |
| p90 | 21.6% |
| p95 | 155.2% |

A bigger buffer barely helps, because the tail is not reachable by any buffer:
3% covers 84.7% of windows and 30% covers 90.4%. The cause is in §5 — listings
get sniped and relisted higher — and the cheapest single is where it bites.

**Route volatility, which is the real lever:**

| route | coefficient of variation | range |
|---|---|---|
| cheapest single | 133.5% | 5.80 – 69.00 ETH |
| composite ladder | 5.2% | 13.89 – 18.97 ETH |

The single route wins on price in 81% of hours and is roughly half the cost,
but it rests on one listing that can vanish. The composite route costs about
twice as much and barely moves. A pool that targets the cheapest single is
cheap and fragile; one that targets the ladder is dear and predictable.

**`WINDOW` is the constant that matters most here, and it is immutable:**

| window | p90 rise | windows a 10% buffer covers |
|---|---|---|
| 12h | 0.4% | 96.0% |
| 24h | 2.2% | 94.8% |
| 48h | 3.1% | 92.3% |
| **72h** | **21.6%** | **89.7%** |
| 96h | 155.2% | 86.0% |

Every doubling of the window costs roughly two to three points of funding
success, because it gives the market more time to move the target.

**Decided 2026-09-21: `WINDOW` stays 3 days.** Taken deliberately with the
numbers above in hand, not inherited as a default. The reasoning that wins is
the cold start: the first pools have no depositor base and must raise 7–17 ETH
from nothing, and 24 hours is not long enough to do that by word of mouth. The
~6 points of funding success given up against a 24-hour window is the price of
being able to fund at all. It cannot be revisited after deployment.

### 1c. The backtest measured a transient, not the steady state

Raised by Harsh, 2026-09-21, and it changes the reading of §1b.

**The accelerator is its own demand shock.** Every pool that takes the single
route buys a single check and deposits it into BlackCheck, removing it from the
market permanently. The cheap singles that win 81% of hours today are a finite
supply being consumed three or four pools at a time. After that the composite
ladder is the only route, and the 18.2M-gas sweep stops being the 19% case and
becomes the normal one.

Re-running the drift profile against the composite quote alone — which is what
the market looks like once cheap singles are gone:

| window | p90 | p95 | max | 3% covers | 10% covers |
|---|---|---|---|---|---|
| 24h | 4.4% | 5.7% | 36.6% | 87.0% | 96.9% |
| 48h | 5.7% | 32.2% | 36.6% | 78.5% | 93.2% |
| **72h** | **27.0%** | **33.6%** | **36.6%** | **70.2%** | **89.7%** |
| 96h | 27.0% | 33.6% | 36.6% | 59.3% | 85.8% |

Coverage at 10% is unchanged, but the failure mode is not. Today's tail is 161%
— a single listing vanishing — and no buffer reaches it. The steady-state tail
is **bounded at 36.6%**, which a buffer *can* reach. Buffer sizing goes from
futile to worth doing.

**The asymmetry argues for a larger buffer than 10%.** Surplus refunds
pro-rata: `claim` pays back `raised - spent - executorRefund`, so over-raising
costs depositors nothing permanent, only capital locked for the window. Under-
raising costs them the whole opportunity — the pool expires and nobody gets a
check. A buffer around 35% would cover essentially every 72-hour window
observed. The counterweight is that a larger target is harder to reach at all,
which matters most for the first pools, when there is no depositor base.

Two further effects the backtest cannot see:

- **Composite cost drifts up structurally.** Each ladder pool consumes ~54
  tokens across tiers, thinning the cheap listings the DP selects. That is a
  one-directional pressure on the quote which market data from before the
  product existed does not contain.
- **Gas stops being negligible.** Not because prices rise, but because every
  pool becomes an 18.2M-gas sweep rather than one in five. At the worst basefee
  observed (5.90 gwei) that is 0.108 ETH against a ~1.5 ETH buffer, so still
  ~7% — but the executor-solvency question now applies to every pool, which is
  what `AcceleratorExecutorSolvency.t.sol` exists to answer.

**What is tunable and what is not.** `BUFFER_BPS_COMPOSITE` is off-chain and can
be changed at any time, so it does not need to be right before launch. `WINDOW`
is a `constant` and cannot. Spend the deliberation there.

### 1d. The automation layer, and why it holds no power

Two off-chain services act on this contract. Neither is named in it, neither has
a role, and neither can do anything a stranger could not do from a terminal.
They are listed here because an auditor reading only the contract would not know
they exist, and because "permissionless" is a claim about what happens when they
stop.

| | what it does | privilege |
|---|---|---|
| `sync-accelerator` | reads pool state hourly, records the funding target | none; writes only its own DB tables |
| `sweep-accelerator` | calls `execute` on a funded pool, `expire` on a dead one | none; both are `external` and unguarded |

**The invariants that make this safe, all enforced on-chain:**

- `execute` trusts nothing the bot supplies. It verifies it owns every
  `tokenIds` entry after the buys and derives the composite ladder itself. A
  bot supplying a bad plan wastes its own gas and reverts. See §4.
- `_spendWithin` caps spending at what the pool raised, before and after, so a
  bot cannot make a pool overpay. See §2.
- The two venues are constants. There is no caller-supplied target.
- The bot never holds pool funds. It pays gas and is reimbursed in the same
  transaction, bounded by `_reimburseExecutor`. Its wallet is a float, not a
  treasury.
- It cannot `claim`. `claim` pays `msg.sender` and reads that address's own
  position, so the bot has nothing to withdraw. Payouts stay pull-based.

**If the bot stops, nothing is lost.** Any depositor can sweep their own pool
and any stranger can expire it. What is lost is timeliness: a funded pool may
sit unswept until someone notices, and — until `expire` is called by anyone —
depositors cannot claim, because `claim` requires `Distributed` or `Refunding`.
That is the reason the bot expires dead pools rather than only sweeping live
ones.

**Deployer.** An encrypted keystore (`cast wallet import accelerator-deployer`),
never `--private-key` on a command line. The deployer address owns both live
minter contracts and is the hardcoded `FEE_RECIPIENT`, so it is worth keeping
out of plaintext whatever it is used for. It holds no power over the
accelerator: there is no owner, and its only privilege was choosing
`minDepositWei` at construction.

**Wallet policy.** The sweep wallet is a hot key in Supabase secrets and must
not be the deployer. The deployer address owns `ChecksRecipeMinter` and
`ChecksMarketMinter` and is the hardcoded `FEE_RECIPIENT`; the sweep wallet
should own nothing and hold only enough to front gas. A composite sweep is
~18.7M gas, so 0.05 ETH covers it to roughly 2.5 gwei — `SWEEP_MAX_BASEFEE_GWEI`
should be kept in line with the balance, and the bot refuses with `underfunded`
rather than sending a transaction it cannot pay for.

**Where the numbers live.** The bot sizes gas from a copy of the curve in
`apps/accelerator/src/data/gas.ts`, because an edge function cannot import from
`src/`. `apps/accelerator/src/data/shared.test.ts` fails if the two copies
diverge — verified by perturbing one.

### 2. Per-pool ETH isolation

Every pool's ETH sits in one balance. Claims are pull-based, so an earlier
pool's surplus and refunds can sit here for weeks, and nothing about
`address(this).balance` distinguishes them from the funding pool's deposits.

`_spendWithin` enforces that a pool spends no more than it raised, before the
buys and again after. Before that check existed the protection was accidental:
the transaction reverted with an arithmetic underflow in the refund line. That
is the shape of bug worth hunting for elsewhere in the file — an invariant that
holds by side effect rather than by statement.

**Please confirm the same reasoning for `$BLKCHK`.** Minting measures a
`balanceOf` delta and each pool stores its own `distributableUnits`, which I
believe isolates them, but it is exactly the claim that deserves a second pair
of eyes rather than the author's.

### 3. The minimum deposit is absolute, not 1% of the target

Spec 2 wants the minimum to float at 1% of the live funding target. The target
is `checkmath quote × (1 + buffer)`, and the quote is off-chain — this contract
never learns it. A floating minimum would need an oracle, and an oracle that can
raise the minimum is an oracle that can lock depositors out. So the floor is an
immutable wei amount set at deploy, and the 1% figure is UI guidance.

Consequence to weigh: the holder count is bounded by that floor rather than by a
share of the target, so a pool with a large target can accumulate more positions
than the payout loop was sized for.

### 4. `execute` trusts nothing it is given

The plan is supplied by the caller because it names live listings, which only
exist off-chain. The contract verifies it owns every `tokenIds` entry after the
buys, and derives the composite ladder itself from the tokens it holds.

Two venues are whitelisted as constants (Seaport, the TokenStrategy vault).
There is no generic call with caller-supplied target — that would be a
withdrawal path wearing a costume.

### 5. Known external risks, not mitigable here

- `BlackCheck.exchange(checkId)` is permissionless: anyone holding 1/64 of
  supply can pull our deposited check straight back out. That is the Black Check
  contract's design and it applies to every depositor equally.
- `BlackCheck.MAX_SUPPLY` is hard and shared. A third-party deposit can exhaust
  it mid-window, after which `execute` reverts and the pool can only expire into
  `Refunding`. Depositors get everything back.
- The pool's intent is public, so its listings can be front-run and relisted
  higher. `execute` reverts and the plan is rebuilt; a determined actor can hold
  a pool short at modest cost. Not solvable on-chain.

## Four bugs the tests caught

Listed because they say where this contract's risk actually lives — every one
came from an assumption about an external contract, not from its own logic.

| Bug | Effect had it shipped |
|---|---|
| `sellTargetNFT` declared with two arguments | Every Token Works purchase reverts. The two-arg selector does not exist on the deployed vault; it comes from reading Etherscan's synthetic `payableAmount` field as a parameter. 37 of the 54 tokens in a real bag come from that vault. |
| `ownerOf` called bare on a burned token | Every sweep reverts on the second rung. Checks' `ownerOf` **reverts** for a burned token rather than returning a non-owner, and the ladder re-reads the bag each rung — where most tokens have already been burned. |
| Fee dust folded into `feeUnits`, then shares divided by `minted - feeUnits` | Shares and fee stop reconciling to what was minted; a silent shortfall. Pro-rata now divides `distributableUnits`, the nominal net. |
| Overspend guarded only by arithmetic underflow | See "Per-pool ETH isolation". |

## Gas

Measured on a fork, not estimated.

| | gas |
|---|---|
| 63 merges (64 tier-80 bag) | 7,140,170 |
| Real sweep: 17 Seaport fills + 37 vault buys + 53 merges | **18,221,795** |
| Block limit | 30,000,000 |

Single-transaction execution stands; spec 2's phased-execution fallback is not
needed. The merges are fixed, so the break-even is ~357k gas per fill against a
~170k basic Seaport order.

Note the first rung costs ~133k per merge against ~92k for later rungs — 32 cold
storage slots — so the total is not 63 × a flat rate.

### The merge curve, calibrated

Measured across four bag sizes on real mainnet tokens
(`AcceleratorSweepGas.t.sol`), because a funding target that budgets gas as an
amount has to predict a bag it has never seen:

| bag | merges | merge gas | first-rung gas/merge |
|---|---|---|---|
| 8 | 7 | 798,791 | 129,647 |
| 16 | 15 | 1,697,153 | 130,977 |
| 32 | 31 | 3,528,635 | 131,231 |
| 64 | 63 | 7,097,136 | 132,561 |

The expensive first rung is a property of the **tokens**, not of the rung's
position: a token's first touch pays for cold storage whatever size the bag is,
which is why the per-merge cost barely moves across an eightfold range. That is
what makes the curve extrapolate.

```
mergeGas(N) = (N/2) x 132,561  +  (N/2 - 1) x 92,102
```

Predicts every measured size within 1%, and the test asserts 3%. Add
`fills x ~170,000` for the buys — conservative, since a basic Seaport order is
the cheapest order type and a real bag will include dearer ones.

## What is proven, and what is not

Proven on a mainnet fork:

- the full lifecycle: deposit, activation, window, permissionless expiry, refunds
- both acquisition routes, including a 54-token composite sweep that bought 17
  live OpenSea listings and 37 vault tokens, merged them 53 times, and minted
- the money: 15.899914 ETH spent against a 15.899914 ETH quote, 0.01562500
  `$BLKCHK` minted (1/64 of supply), 0.00015625 to the fee recipient (1%),
  survivor `#526` — the lowest id in the bag — now owned by the Black Check
  contract
- claims across pools: two settled pools claimed while a third was funding, paying
  exactly their surplus and units, leaving the funding pool untouched

Also proven on a fork, 2026-09-21, driven through the deployed frontend and the
sweep bot rather than from a test harness:

- a pool activated by a real wallet, funded by three depositors, swept with live
  OpenSea calldata, and claimed by all three — `handedOut + fee == minted`, 2 wei
  of ETH dust left across three holders
- the sweep sent by an address that never deposited, which is the permissionless
  property exercised rather than asserted
- `sweep-accelerator` doing the same unattended: sweeping a funded pool,
  refusing a stale plan after simulation, skipping when its wallet could not
  cover gas, and expiring a dead pool so its depositor could claim

Not proven:

- **no mainnet transaction has ever been sent by this contract**
- the 22 tests use one wallet for most paths; multi-depositor pro-rata is
  property-tested in the TypeScript mirror (`apps/accelerator/src/data/math.test.ts`)
  rather than on chain
- reentrancy is guarded with `nonReentrant` and pull payments, but no adversarial
  test suite exists
- `FEE_RECIPIENT` is a hardcoded constant, confirmed by Harsh. Confirm it again
  before deployment; it cannot be changed afterwards

## Running it yourself

```bash
cd contracts
./script/fork-setup.sh            # anvil fork + deploy, prints the address
forge test --fork-url $MAINNET_RPC_URL
```

### Driving the whole system, not just the contract

The fork must report **chain id 1**. Seaport's EIP-712 domain separator includes
the chain id and is recomputed when `block.chainid` differs from its deployment
chain, so on a fork calling itself 31337 every real listing fails to fill with
`InvalidSigner()`. The cost of chain id 1 is that a wallet will reach for its
own mainnet RPC unless told otherwise — point it at the fork for the duration,
ideally in a browser profile used for nothing real.

```bash
anvil --fork-url $MAINNET_RPC_URL --fork-block-number <recent> --block-time 12
```

Fork at a **recent** block: fulfilment calldata is minted against today's
listings, and an order created after the forked block cannot fill at it.
`--block-time 12` matters too — without it anvil mines only when a transaction
arrives, `block.timestamp` never advances, and every countdown sits still.

The edge functions run in Supabase's cloud and cannot reach `127.0.0.1`, so the
indexer cannot be exercised against a local fork. The sweep bot can, by running
it locally against the fork:

```bash
ACCELERATOR_ADDRESS=<fork address> \
SWEEP_RPC_URL=http://127.0.0.1:8545 \
SWEEP_BOT_PRIVATE_KEY=<an anvil key> \
ALCHEMY_API_KEY=... SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
deno run --allow-all supabase/functions/sweep-accelerator/index.ts
curl -X POST http://localhost:8000/
```

The accelerator's address must also be in the `FULFILLMENT_ALLOWED_FULFILLERS`
secret or `market-fulfillment` returns 403 and no sweep can be assembled.

### Secrets the automation needs

| secret | used by | if unset |
|---|---|---|
| `ACCELERATOR_ADDRESS` | both | 503, writes nothing |
| `ALCHEMY_API_KEY` | both | 503 |
| `SWEEP_BOT_PRIVATE_KEY` | sweep | 503; the indexer is unaffected |
| `SWEEP_MAX_BASEFEE_GWEI` | sweep | defaults to 50 |
| `SWEEP_DEADLINE_HOURS` | sweep | defaults to 6 |
| `FULFILLMENT_ALLOWED_FULFILLERS` | market-fulfillment | every sweep 403s |

**Monitoring is the open gap.** The bot is silent: a pool that keeps failing
simulation refunds after 72 hours with nothing but cron logs to say why. Its
responses are machine-readable and name a reason — `under_target`,
`gas_too_high`, `simulation_failed`, `underfunded`, `fulfilment_unavailable` —
so whatever watches it has something to act on. Nothing watches it yet.

`fork-setup.sh` clears the mainnet bytecode from anvil's default accounts before
deploying. On a fork those accounts are **not** empty EOAs — all three carry an
EIP-7702 delegation pointing at a sweeper, so ETH sent to them is forwarded
straight out. Skip that step and refunds appear to vanish: the event fires with
the right amount, the contract's balance drops, and the recipient's balance does
not move. It looks exactly like a contract that loses money.
