# Black Check Accelerator (mock)

A fully mocked frontend for the Black Check Accelerator. **No chain, no wallet, no database** —
every number comes from an in-memory store. This exists so the interactions can be judged before
the contract is written.

## Run

```bash
npm install          # from the repo root
cd apps/accelerator
npm run dev
```

## Routes

| Path | Screen |
|---|---|
| `/` | The live pool: progress, acquisition plan, holder ledger, buy, explainer |
| `/history` | Settled pools, newest first |
| `/history/:id` | One settled pool: spend against ceiling, fee, refunds, final ledger |
| `/me` | Your tickets across all pools, and claims |
| `/operator` | Route quote, pool creation, sweep execution |

## The dev strip

The orange bar at the bottom drives the mock. It reaches every reviewable state in one click:
pool state, fill level, route, clock position, wallet connection, operator mode, and supply
exhaustion. It disappears with the mock.

## Swapping in the chain

`src/data/useAccelerator.ts` is the only data seam. Routes and components import it and nothing
else. To go live, reimplement that hook against wagmi and delete `src/mock/`:

- Pool state → contract reads on `pools(uint256)`.
- The holder ledger → `TicketsBought` logs filtered by `poolId`, ENS-resolved.
- Actions → `writeContract` calls.

`src/data/math.ts` mirrors the contract's arithmetic exactly, including integer truncation, and
stays as-is after the swap. `src/data/math.test.ts` is what catches a divergence between the two.

## Known gaps

- The operator quote is hardcoded. Real figures come from checkmath's `cheapest_single_price`
  and composite basket cost. Editions are excluded from the route calculation.
- Desktop-first. Tables scroll horizontally inside their panels on narrow screens.
- State resets on reload, deliberately.

Design: `docs/plans/upcoming/2026-08-12-black-check-accelerator-frontend-design.md`
