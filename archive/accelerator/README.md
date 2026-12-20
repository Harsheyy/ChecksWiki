# Black Check Accelerator

> **Archived December 2026.** This app is not built or deployed, and it is not an npm
> workspace. The third-party BLKCHK contract it depended on was exploited. Do not
> redeploy it as is.
>
> The contract source is in [`contracts/`](../../contracts). The code here is kept as it
> was, so it does not build from this folder: its imports still use the old paths.
>
> | Here | Came from |
> |---|---|
> | everything else | `apps/accelerator/` |
> | `shared/` | `packages/shared/src/accelerator/` |
> | `functions/plan.ts` | `supabase/functions/_shared/plan.ts` |
> | `tests/pool-summary.test.ts` | `tests/pool-summary.test.ts` |

The frontend for the Black Check Accelerator: a pool that collects ETH, buys the cheapest route
to one single Check, composites it, deposits it into the Black Check contract, and splits the
minted `$BLKCHK` pro-rata by wei contributed.

It runs in one of two modes. **Chain** (`VITE_CHAIN_MODE=1`) reads and writes the real
`BlackCheckAccelerator` and is what checks.wiki/blkchk served. **Mock** is the default for
local development — no chain, no wallet, no contract.

> The contract (`contracts/src/BlackCheckAccelerator.sol`) was deployed to mainnet on
> 2026-09-22 at `0xA31Ad08dc8362eD2eB9Dd15C98f707A19b8aA145`
> (`contracts/deployments/mainnet.json`). It is **unaudited**; see
> `contracts/docs/AUDIT-NOTES.md`.

## Routes

| Path | Screen |
|---|---|
| `/` | The live pool: progress, acquisition plan, holder ledger, deposit, explainer |
| `/history` | Settled pools, newest first |
| `/history/:id` | One settled pool: spend against ceiling, fee, refunds, final ledger |
| `/me` | Your tickets across all pools, and claims. Reached from the wallet menu as "Your pools" |
| `/operator` | Unlinked diagnostics: which mode, which contract, which clock, every derived number on one page |

## The seam

**`src/data/useAccelerator.ts` is the data seam.** Every route and component reads the app
through it — including the market, which components must never import directly — and it picks
its source from `isChainMode()`:

| | mock | chain |
|---|---|---|
| pools, holders, deposits, claims | `src/mock/store.ts` | `useChainAccelerator` → contract reads |
| wallet | a fake address in the store | wagmi, through the Reown AppKit modal |
| clock | `state.nowSeconds`, settable | `block.timestamp`, falling back to a wall clock |
| the plan | production's checkmath basket, else a local DP | same |
| minimum deposit | the fixed 0.05 ETH constant | whatever the contract was deployed with |

Fields the contract does not have stay `null` or `0` rather than being invented —
`goalAtCloseWei` and `peakFundingBps` are indexer state, and `finalColorIndex` is derived from
artwork. A mock that guessed them would be lying in a way that looks authoritative.

Actions are `async` in both modes. They were promises in the mock before there was a chain
precisely so that wiring one up would not silently stop every `try`/`catch` around them from
catching.

### The one thing outside the seam

`useSweep` is imported by `PoolCard` directly, because executing a sweep needs three things no
contract read can supply: Seaport calldata minted **for the accelerator's address** by the
`market-fulfillment` edge function, a live per-token vault price, and the full token id list.
None of it is trusted — the contract verifies ownership of every id after the buys and derives
the merge ladder itself. A stale plan wastes the caller's gas and reverts the whole transaction.

In mock mode a funded pool sweeps itself. On chain it does not: execution is permissionless, so
someone has to actually send it.

## What the mock is and is not

- The plan is **real**. `src/data/market.ts` imports the production DP from
  `supabase/functions/sync-checkmath/combination.ts` rather than reimplementing it, and the page
  adopts the basket `checkmath_snapshots` actually computed. The artwork, prices and token ids
  are the ones a sweep would buy.
- `src/data/math.ts` mirrors the contract's arithmetic exactly, including integer truncation,
  and stays as-is in chain mode. `math.test.ts` is what catches a divergence between the two —
  it already caught a fee-dust bug where shares and fee failed to add back up to what was minted.
- The mock is driven **from the page**, not a dev strip. You deposit, and the pool does what the
  money says. `src/mock/MockBar.tsx` is down to the two things that are a view choice rather than
  an event: which of the two real routes the card shows, and "Start over". The one concession is
  "Speed up" beside the clock, because a 72-hour window has no other way to end while someone is
  watching.
- The mock is purely in-memory and resets on reload.

## Known gaps

- Desktop-first. Tables scroll horizontally inside their panels on narrow screens.
- Editions are excluded from the route calculation.

## Tests

The tests covered: the contract-mirroring arithmetic, the composite ladder, the market DP, wallet
error mapping, and the mock store's own state machine.

Design: `docs/plans/upcoming/2026-08-12-black-check-accelerator-frontend-design.md`
Reference: `docs/codebase.md` §7
