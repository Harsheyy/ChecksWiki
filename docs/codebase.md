# Checks Wiki — Codebase Reference

Last rewritten 2026-08-12 against `3ae8dcb`; §2, §7, §10–11, §13–15 updated
2026-08-18 against `c2568a7`.

`README.md` is the setup guide. This document is the internal reference: what each
piece does, why it is shaped that way, and which parts have bitten us before.

---

## 1. What this is

A workbench for the [Checks VV](https://checks.art) NFT collection, shipped as four
apps from one npm-workspace monorepo, backed by Supabase and one deployed mainnet
contract.

The collection's mechanic: merge two tokens of equal check-count and one burns while
the survivor keeps half its checks — 80 → 40 → 20 → 10 → 5 → 4 → 1. Sacrifice 64
single checks to form the Black Check. Every app here is built around pricing,
previewing, or chasing that ladder.

The central object is a **two-level composite tree** built from four tokens:

```
A + B → L1a      C + D → L1b
         L1a + L1b → ABCD
```

Tuples are **ordered**: `(keeper1, burner1, keeper2, burner2)`. Swapping keeper and
burner produces different art, so the permutation space is P(n,4), not C(n,4).

### The crux: the rendering engine

`apps/works/src/checksArtJS.ts` is a faithful JS port of `Source/ChecksArt.sol` and
`Source/Utilities.sol`. It renders SVGs client-side that are pixel-identical to the
contract's own output. `backend/lib/engine.ts` is the Node twin (uses `Buffer`
instead of `atob`, and adds jsonb serialisation helpers).

This one decision drives most of the architecture. Because SVGs can be recomputed
from a `check_struct` in about a millisecond, the database stores structs instead of
images — migration 003 dropped the SVG columns after the arithmetic came out at
~10KB × 657k rows ≈ 6.5GB.

**The port deviates from Solidity in exactly one place**, deliberately:

```ts
// Solidity's minGt0(0, x) returns 0; this returns x, the non-zero value.
export function minGt0(a: number, b: number): number {
  if (a === 0) return b
  if (b === 0) return a
  return a < b ? a : b
}
```

Everything else mirrors the contract exactly, including integer truncation. If you
change one engine, change the other — there are three copies in the tree
(`apps/works`, `backend/lib`, and the local-only `apps/reroll`).

**Key engine exports**

| Function | Purpose |
|---|---|
| `simulateCompositeJS(keeper, burner, burnerVirtualId)` | The composite. `burnerVirtualId` becomes `composites[divisorIndex]` — the burner's real token ID at L1, `CD_VIRTUAL_ID` (65535) at L2 |
| `computeL2(l1a, l1b)` | Wires l1a's composite pointer to `CD_VIRTUAL_ID`, then composites |
| `buildL2RenderMap(l1a, l1b, burner1, burner2)` | The `virtualMap` `generateSVGJS` needs to resolve ABCD colours recursively |
| `colorIndexes(divisorIndex, check, virtualMap)` | Recursive colour resolution up the parent tree |
| `generateSVGJS(check, virtualMap)` | Full animated SVG string |

---

## 2. Repository layout

```
apps/
  works/         checks.wiki/explore  — permutation browser (the big one)
  checkmath/     checks.wiki/calc     — buy-vs-compose calculator
  landing/       checks.wiki          — landing page
  reroll/        LOCAL ONLY           — gitignored, never deployed (see §9)
packages/
  shared/        Supabase client, Footer, design tokens
archive/
  accelerator/   Black Check Accelerator (off the site since December 2026);
                 not a workspace, not built or deployed
backend/         Node data pipeline (tsx + viem)
supabase/
  functions/     16 Deno edge functions
  migrations/    001–100
contracts/       Foundry — ChecksRecipeMinter + ChecksMarketMinter (deployed),
                 BlackCheckAccelerator (deployed 2026-09-22, unaudited)
Source/          Checks VV Solidity, reference only (gitignored, not compiled here)
docs/
  plans/         design + impl plans, shipped/ and upcoming/ (gitignored)
  codebase.md    this file
```

Vercel deploys each app as its own project from `main`.

---

## 3. `packages/shared`

Three exports, and the import path matters:

```ts
import { supabase, hasSupabase } from '@checks-wiki/shared'   // barrel
import { Footer } from '@checks-wiki/shared/Footer'           // subpath
import '@checks-wiki/shared/theme.css'
```

**Import `Footer` by subpath, never from the barrel.** The barrel constructs a
Supabase client at module scope, which drags the whole SDK into any bundle that
touches it — it took the landing page from 200KB to 418KB for a component that
never calls it.

`theme.css` holds the design tokens. Two contrast decisions are load-bearing:
`--border` (#333) is for decorative edges, `--border-interactive` (#5e5e5e ≈ 3.1:1)
is for anything operable, which is what WCAG 1.4.11 actually asks for. The accent
`#b5f13b` is taken from the collection's own palette (`EightyColors.sol`) rather
than invented.

---

## 4. `apps/works` — the permutation browser

React 19 + Vite + wagmi v3 + Reown AppKit. Routing is `react-router`; the SPA
rewrites live in `apps/landing/vercel.json`, which serves every app.

| Path | View |
|---|---|
| `/` | Explore, Token Works feed |
| `/opensea` | Explore, OpenSea feed |
| `/curated` | Community-liked outputs |
| `/search` | Token IDs / Wallet / Patterns |
| `/tokenworks` | legacy → redirects to `/` |

`viewMode` is derived from `pathname`, not held in state. Filters mirror into query
params (`checks`, `band`, `gradient`, `speed`, `shift`, `ids`, `pmin`, `pmax`,
`mine`) with `replace: true` so filter tweaks don't pile up history. `?recipe=k1,b1,k2,b2`
deep-links a specific tree panel open.

### Data hooks

| Hook | Source | Notes |
|---|---|---|
| `usePermutationsDB` | `permutations` table | Token Works feed. Counts rows, picks a random offset, takes 900 ordered by `rand_key` |
| `useAllChecksPermutations` | `all_permutations` where `is_all_listed` | OpenSea feed, 900/page |
| `useCuratedOutputs` | `recipes` function (`curated`) | Locked cards; the server pages the RPC |
| `useExplorePermutations` | `all_checks` + on-chain fallback | Up to 10 arbitrary IDs |
| `useMyChecks` | Alchemy `getNFTsForOwner` → `all_checks` → chain | 10 min localStorage cache |
| `useMyCheckPermutations` | in-memory | Generates P(n,4), capped 2500, chunked 80/frame |
| `useGlobalTraitSearch` | `permutations` | Server-side trait filter, capped 500 |
| `usePatternLayouts` | `search_pattern_layouts` RPC | 180ms debounce, keyed on bitmask |
| `useAllPermutations` | live RPC only | Chain mode, used when Supabase is unconfigured |

**Struct caching.** `fetchCheckStructMap` caches `check_struct` forever (immutable
on-chain) but **always refetches `eth_price`** — prices are updated hourly by cron,
so freezing them at first sight would leave sold or delisted tokens showing stale
prices for the rest of the session.

**Lazy SVGs.** Composite structs are computed eagerly (cheap); SVG strings are
getters that only run `generateSVGJS` when a card first scrolls into view.

**Session cache.** `permutationsCache.ts` — sessionStorage, 10-minute TTL, separate
keys per feed.

### Components

- **`InfiniteGrid`** — under 25 items, a plain CSS grid. At 25+, a 3×3 tiled torus
  with virtual rendering: only cards within viewport + 2 rows/cols of overscan are
  mounted (~55 DOM nodes for a 2500-item grid), and scroll teleports by one tile at
  the edges. Selection is keyed on a **stable `permKey`**, not an array index,
  because an `onBeforeSelect` credit charge can take seconds and `visible` may be
  recomputed underneath it.
- **`TreePanel`** — the merge tree, per-token prices, and the mint button. Minting
  is offered only for Token Works recipes; everywhere else it degrades to an
  informational cost badge or an `n/4 tokens listed` readout.
- **`FilterBar`** — inline row on desktop, slide-in panel under 1280px. Option
  counts come from the loaded set, and any active filter whose value disappears
  from the data resets itself.
- **`PatternsBrowse` / `PatternComposer` / `PatternPaintGrid`** — paint a 20-cell
  minority pattern, match it against the library, open a layout to see real recipes.

### Monetization

SIWE (`siweConfig.ts`) → `wallet_sessions` → `charge_credits`. Prices are read live
from `pricing_config`, never hardcoded: `search_query` 0.5, `recipe_view` 0.25,
`pattern_query` 0.5 credits. Credits are bought in fixed packages ($10/$25/$50 →
10/25/50 credits) by sending ETH to the receiving address; `credits-webhook` prices
the transfer via Chainlink and credits the wallet.

Free by exemption: browsing Explore and Curated grids, and searching or opening
recipes for **your own connected wallet**.

Two safety patterns appear at every charge site and both are deliberate:

1. **A synchronous `useRef` re-entrancy guard.** `isLoading` doesn't flip until
   after an `await` resolves, so a rapid double-click would otherwise charge twice
   for one perceived click. It must be a ref, not state — it has to block within
   the same tick, before any `await` yields.
2. **A per-invocation `crypto.randomUUID()` idempotency key.** Protects against a
   *lost response* for that attempt; a deliberate re-click is a new attempt and
   correctly gets a new key.

`siweConfig` sets `required: false` so wagmi's silent reconnect on page load does
not trigger a signature prompt before the user has clicked anything.

---

## 5. `apps/checkmath` — the calculator

Answers one question: is it cheaper to buy a single Check outright, or to compose
one from smaller pieces? Verdict first, in a sentence; everything below it is
evidence. Deliberately text-only — no data-viz chrome — with the single exception
of the price-history chart, which earns it by showing a crossover that cannot be
said in a sentence.

- `useCheckmathSnapshot` — latest row from `checkmath_snapshots`
- `useCheckmathHistory` — `get_checkmath_daily_history(90)`
- `useTokenImages` — a follow-up query, kept out of the snapshot so hourly rows stay small

**Two aggregation rules that must not be "simplified"** (they live in
`rollup_checkmath_day`, migration 053):

1. **Daily MIN, not average or last-of-day.** The page answers "what was the best
   price available that day"; a last-of-day sample would swing on whatever happened
   to be listed at 23:30.
2. **The premium ratio is computed per snapshot row, then aggregated.** Never
   `MIN(compose)/MIN(buy)` — that pairs numbers from two different hours and
   describes a gap that never existed at any single moment.

The chart's rightmost point is the **live** price, not a settled daily low, so it is
drawn hollow with a faded leg and the tooltip reports today's running low
separately. Sale and composite markers annotate days where something actually
happened.

---

## 6. `apps/landing`

Static, and the fastest-painting page, so it is deliberately dependency-light:
`useLivePrices.ts` talks to **PostgREST directly** rather than importing
`@supabase/supabase-js`. Everything degrades to `null` — a stale cron or missing env
var renders no numbers rather than a number someone might act on, and the verdict is
derived from the pair rather than assumed.

`CheckGlyph.tsx` holds `CHECKS_PATH` and the clip-transform maths. Three things
about that path are easy to get wrong and all three are load-bearing:
`fill-rule="evenodd"` is mandatory (without it the tick vanishes into a solid blob),
the glyph occupies 8→28 inside a 36px frame, and a `clipPath` can't reference a
`<symbol>` so it carries its own positioned copy.

---

## 7. `archive/accelerator` — the Black Check Accelerator

A pool that collects ETH, buys the cheapest route to one single Check, composes it,
sends it to the Black Check contract and splits the resulting $BLKCHK pro-rata.
**Taken off the site in December 2026 after the contract exploit.** It is not built
or deployed, and its edge functions (`sweep-accelerator`, `sync-accelerator`,
`blkchk-stats`) and cron jobs are removed. The source is kept because it may be
needed for claims or refunds; the rest of this section describes that source as it
was in `apps/accelerator`. It does not build from the archive. The modules it shared
with the landing page, the edge function's `plan.ts` and a root test moved with it,
to `shared/`, `functions/` and `tests/`.

Routes: `/` live pool · `/history` · `/history/:id` · `/me` (reached from the wallet
menu as "Your pools") · `/operator` (unlinked diagnostics: which mode, which
contract, which clock, and every derived number on one page).

### The seam

**`src/data/useAccelerator.ts` is the only data seam.** Every route and component
reads the app through it, and it picks its source from `VITE_CHAIN_MODE`:

| | mock | chain |
|---|---|---|
| pools, deposits | `src/mock/store.ts` (in-memory, optionally shared via Supabase) | `useChainAccelerator` → contract reads |
| clock | `state.nowSeconds`, moved only by the mock | `block.timestamp` |
| the plan | production's checkmath basket, else a local DP | same |

Both modes have run end to end: the mock in the browser, and chain mode against a
local **mainnet fork** (`contracts/script/fork-setup.sh`), where a real sweep bought
54 checks across Seaport and TokenStrategy, ran 53 merges, spent exactly the quote
and minted 0.015625 $BLKCHK.

### What the mock is and is not

- The plan is **real**: `src/data/market.ts` imports the production DP from
  `supabase/functions/sync-checkmath/combination.ts` rather than reimplementing it,
  and the page adopts the basket `checkmath_snapshots` actually computed. The
  artwork, prices and token ids are the ones a sweep would buy.
- `src/data/math.ts` mirrors the contract's arithmetic including truncation.
  `math.test.ts` is what catches divergence — it already caught a fee-dust bug where
  shares and fee failed to add back up to what was minted.
- The mock is driven **from the page**, not a dev strip: deposit offers only the
  outcomes the amount in the field has earned, and "Speed up" beside the clock runs
  the window down to its last ten seconds. `src/mock/MockBar.tsx` holds the two
  things that are genuinely view choices — which route the card shows, and starting
  over.
- Mock state is in-memory and local to the tab. It used to be shareable through a
  world-writable `accelerator_mock_state` row; that table and the code that
  mirrored into it were dropped in migration 093, once the site ran chain mode.
- `usePredictedCheck` simulates the ladder from `all_checks.check_struct` and shows
  nothing rather than a partial result — a missing burner changes the genes of
  everything above it.

It had 113 vitest tests when it was archived. They no longer run.

### Wallet failures

`src/data/chainErrors.ts` turns a viem failure into one actionable sentence, and
every write path goes through it. A revert is translated from the contract's **own
custom error name** rather than re-described in the UI, so the two cannot drift.
Two failures are caught before anyone signs, by `useWalletReadiness`: the wrong
network (offering a switch button) and an amount larger than the wallet holds. Gas
is deliberately not subtracted from that check — the wallet knows the gas price and
the page does not.

### To go live (as written before the removal; do not follow)

1. Audit and deploy the contract; set `VITE_ACCELERATOR_ADDRESS` and
   `VITE_CHAIN_MODE=1` (both are build-time, so redeploy after setting them).
2. Land spec 3's indexer **first**: `goal_at_activation_wei` and `peak_funding_bps`
   are sampled while a pool is live and cannot be backfilled afterwards.
3. Delete `src/mock/` and the six imports of it —
   `routes/LivePool.tsx` (MockBar), `routes/Operator.tsx` (mock-state row),
   `data/useAccelerator.ts` (the store branch), `data/useChecksData.ts` (the dynamic
   import), `components/Deposit.tsx` (outcome picker) and `components/PoolCard.tsx`
   (speed-up).

---

## 8. `backend/` — the data pipeline

Node 20+, `tsx`, viem. No bundler. Every script logs to `sync_log`.

| Script | Cadence | Purpose |
|---|---|---|
| `backfill.ts` | manual / `--incremental` | TokenStrategy wallet holdings → `all_checks` |
| `backfill-market-checks.ts` | manual | All market Checks → `all_checks` |
| `backfill-market-prices.ts` | one-time | Seed OpenSea prices |
| `backfill-market-svg.ts` | one-time | Fill missing SVGs |
| `backfill-editions.ts` | one-time | Seed `editions_checks` |
| `backfill-prices.ts` | one-time | On-chain prices + permutation costs |
| `backfill-check-structs.ts` | repair | Re-decode broken `check_struct` rows |
| `backfill-check-sales.ts` | one-time | Seed `checkmath_events` from OpenSea history |
| `populate-ranked-permutations.ts` | **nightly, 2AM UTC (GitHub Actions)** | Token Works feed, cap 100k |
| `populate-market-permutations.ts` | manual | OpenSea feed, cap 250k |
| `hunt-diversity.ts` | offline, long-running | Unbiased pattern census; resumable |
| `build-pattern-library.ts` | after hunts | Merge every hunt into `pattern_layouts` + private Storage shards (`pattern_variations` was dropped in 084) |

**`tokenURI` is never multicalled.** Each call renders an SVG on-chain at ~2M gas;
500 of them would be 1B gas against a 550M limit. `backfill.ts` keeps two viem
clients for this reason — a multicall client for `ownerOf`/`getCheck`, and a direct
one running 20 concurrent `eth_call`s for `tokenURI`.

**The nightly refresh is staging-and-swap, and this is not optional.** It writes to
`permutations_staging` and calls `swap_permutation_source()` only after a complete run.
The swap is one transaction and **refuses to publish empty staging**. Before
migration 054 the script truncated first and computed second; on 2026-08-06 it
crashed in between and left the Explore feed blank. It also fails loudly rather than
swapping when the eligible-token set comes back empty, since that means an upstream
fault, not a legitimately empty day.

Weighted sampling biases both populate scripts toward rare bands and gradients
(`One`→12, `Five`→9, … plus +5 for any gradient) using an exponential-race shuffle:
`key = -log(random()) / weight`, sorted ascending.

---

## 9. `apps/reroll` — local only

Gitignored, bound to `127.0.0.1:5199` with `strictPort`, no `vercel.json`, no Vercel
project. **Must never be deployed.**

It drives the Checks migration reveal against an Anvil mainnet fork to demonstrate
that a migrant can reroll their art: the reveal mixes in `block.difficulty`
(PREVRANDAO of the *executing* block) and `resolveEpochIfNecessary()` is public and
atomically abortable, so a guard contract can reveal, inspect, and revert until it
likes the result. `REROLL-ANALYSIS.md` is a write-up addressed to the Checks
maintainers, including a minimal fix diff.

This is security research on a third-party contract, kept private deliberately.
Treat it as sensitive: it is off the public repo on purpose.

---

## 10. Supabase

### Core tables

**`all_checks`** — one row per Checks VV token (renamed from `tokenstr_checks` in
migration 015).

```sql
token_id bigint PRIMARY KEY, owner text, is_burned boolean,
is_tokenstr boolean,          -- held by the TokenStrategy wallet
is_listed boolean,
price_source text,            -- 'contract' | 'opensea'
eth_price float,              -- null when unlisted
checks_count smallint, color_band text, gradient text, speed text, shift text,
svg text,                     -- null for market tokens (computed client-side)
check_struct jsonb,           -- seed stored as a STRING; see below
last_synced_at timestamptz
```

`check_struct.seed` is a `uint256`. It is stored as a decimal **string** because
`JSON.stringify` silently destroys precision above `Number.MAX_SAFE_INTEGER`.

**`permutations`** — Token Works feed. Ordered 4-tuple + ABCD attributes +
`rank_score`, `rand_key`, `total_cost`. `rand_key` is a random float indexed for
fast window sampling without `ORDER BY random()`.

**`all_permutations`** — market feed. Same shape plus `color_family` and
`is_all_listed`.

**`curated_outputs` / `curated_likes`** — liked recipes. `curated_outputs` stores the
four `check_struct` blobs inline, so a curated card renders without a second fetch
and works for tokens that aren't in `all_checks` at all. No FK constraints on token
IDs, for that same reason. A row is deleted when its like count reaches zero.

**`uncredited_payments`** — ETH that reached the credits address and could not be
credited: no package within tolerance, or sent from a contract wallet. Written by
`credits-webhook`, resolved by hand (credit or refund, then set `resolved_at`).

**Others:** `editions_checks`, `checkmath_snapshots`, `checkmath_daily`,
`checkmath_events`, `checkmath_singles`, `pattern_layouts`
(+ `_staging` twin), `connected_wallets`, `wallet_credits`, `credit_charges`,
`credited_transfers`, `recipe_mints`, `pricing_config`, `pricing_packages`,
`wallet_sessions`, `siwe_nonces`, `sync_log`.

**Per-wallet money** (migrations 074–077). Every figure is a column on
`connected_wallets` — one row per wallet, one place to look. `credited_transfers`
and `recipe_mints` sit behind it as the receipts those columns accumulate from;
they are not duplicates, they are what makes the totals rebuildable.

| column | meaning |
|---|---|
| `total_eth_paid`, `total_usd_paid`, `credits_bought`, `purchase_count`, `last_purchase_at` | ETH sent in to buy credits |
| `total_check_spend_eth`, `checks_acquired`, `mint_count`, `last_mint_at` | Checks bought to compose |

Kept deliberately separate rather than summed into one "spend": different money
going to different places, and the sum would mean nothing on its own.

Both sides accumulate inside their writer — `credit_wallet_from_transfer` and
`log_recipe_mint` — and **only when the ledger insert actually created a row**,
so a redelivered webhook or a re-org replay counts nothing twice. When the
numbers are doubted, `recompute_wallet_spend()` rebuilds all of them from the
ledgers. That function is the reason stored totals are acceptable here.

Everything reads in **ETH**; the ledgers store **wei**, because integers cannot
round. `recipe_mints.token_cost_wei` is the event's `tokenCost`
(`msg.value - serviceFee - refund`), not what the wallet offered — Seaport can
refund excess mid-fill, so the amount sent overstates the spend.
`total_check_spend_eth` accumulates cost **plus** fee.

History note: 077 renamed `total_spent_eth`/`checks_purchased` (dead and zero
since the table was hand-made) to the names above, dropped `log_wallet_purchase`
— dead per the 051 audit and broken by the rename — and dropped the
`connected_wallets_spend` view that 074–076 had built.

**Backfill.** `credited_transfers` stored only `tx_hash` before 074.
`backend/scripts/backfill-credit-transfers.ts` (idempotent, `--dry-run`) recovers
the rest: sender and value off the transaction, and `usd_value` by reading the
**same Chainlink feed at the block the payment landed in** — reproducing what the
webhook would have recorded, not repricing old ETH at today's rate. `credits` is
then matched against `pricing_packages` on the webhook's own 5% tolerance; no
match leaves it NULL rather than inventing a tier. Historical reads need archive
access; a failed read leaves NULLs and says so.

Of the 10 transfers as of 2026-08-19, 3 are mainnet and fully recovered ($10,
$10, $5); the other 7 are **Sepolia test transfers** from the dev wallet, left
NULL on purpose so testnet money never enters a spend figure. Re-running always
reports those 7 as unresolved — expected, not a failure.

The mint side needs no backfill: nothing has been minted yet.

### RPCs

*Public (anon-callable):*
`log_wallet_connect`, `log_explore_query`, `get_checkmath_daily_history`,
`get_wallet_balance`, `charge_credits`, `search_pattern_layouts`,
`get_feed_page` (Token Works only).

*Service-role only:* `get_curated_outputs`, `get_like_summaries`, `get_my_liked_keys`,
`toggle_like` and the market branch of `get_feed_page` (all since 095; reached
through the `recipes` function), `swap_permutation_source`, `truncate_permutations_staging_source`,
`swap_pattern_library`, `truncate_pattern_staging`, `bulk_update_check_prices`,
`bulk_update_editions_prices`, `bulk_update_check_svg`,
`sync_all_listed_permutations`, `backfill_permutation_costs`,
`update_permutation_costs`, `credit_wallet_from_transfer`, `rollup_checkmath_day`,
`checkmath_nightly_maintenance`.

Supabase grants `EXECUTE` to `PUBLIC` on every new function by default and exposes
it at `/rest/v1/rpc/<name>`. **Every new SECURITY DEFINER function needs an explicit
`REVOKE`** — migrations 024 and 052 exist because that was missed.

Two concurrency patterns worth copying:

- **`toggle_like`** deletes first and reads `GET DIAGNOSTICS ROW_COUNT`, which is
  atomic — avoiding the TOCTOU race of `SELECT … IF EXISTS … INSERT` under rapid
  double-clicks.
- **`charge_credits`** debits with `UPDATE … WHERE balance >= price RETURNING`, so a
  concurrent double-spend cannot pass the balance check twice.

### Edge functions

| Function | Trigger | Job |
|---|---|---|
| `sync-tokenstr` | cron :05 | Reconcile the TokenStrategy wallet, refresh unpriced tokens |
| `sync-market-prices` | cron :15 | OpenSea listings → `all_checks` |
| `sync-editions-prices` | cron :20 | OpenSea listings → `editions_checks` |
| `sync-checkmath` | cron :30 | Recompute the snapshot, record events, roll up today |
| `checkmath-nightly` | cron 00:35 | Re-roll yesterday, trim old jsonb baskets |
| `tokenstr-webhook` | Alchemy | TokenStrategy wallet transfers |
| `checks-webhook` | Alchemy | Burns and transfers across the collection |
| `credits-webhook` | Alchemy | Inbound ETH → credits |
| `market-minter-webhook` | Alchemy | `RecipeMinted` → per-wallet check spend |
| `siwe-nonce` / `siwe-verify` | browser | Sign-In With Ethereum |
| `market-fulfillment` | browser | Seaport calldata for ChecksMarketMinter |
| `recipes` | browser | Paid recipes as sealed handles: feed, curated, art, likes, and the one paid call that opens a recipe |
| `trait-search` | browser | Charges `search_query`, returns matches as handles |
| `pattern-recipes` | browser | Charges `pattern_query`, returns a layout's recipes as handles |

The stagger is intentional: prices land at :15 and :20 so checkmath at :30 always
computes on fresh data.

### Paid recipes never reach the browser as token ids

A recipe is four token ids, and on the OpenSea feed, in Curated, in trait search
and in pattern results those ids are what a credit buys. Cards there carry a
**handle** instead: the four ids sealed by the server
(`_shared/recipeHandle.ts`, keyed by the `RECIPE_HANDLE_KEY` secret). The same
recipe always seals to the same handle, which is what lets likes be counted per
recipe without naming it.

- **Art.** A card cannot draw itself without its tokens, so `recipes` composes it
  and returns only what to draw (`CheckArt`: colour indexes, speed, direction).
  Cards ask as they scroll into view, 48 to a call. `svgFromArt()` draws it.
- **Opening.** `recipes` action `open` charges `recipe_view` and returns the ids
  in the same call. Reopening the same recipe the same UTC day is free. Action
  `mint` returns them free for a blind mint, to a signed-in wallet, for at most
  ten different recipes a day (`recipe_mint_unlocks`).
- **Likes** are keyed by handle. A card built from ids the browser holds asks for
  its handle (`handleOf` in `apps/works/src/recipes.ts`).
- **Still in the clear, on purpose:** the Token Works feed (free to open) and the
  ID and wallet searches (the browser builds those from ids the visitor typed or
  owns).
- **One art engine, copied.** Edge functions cannot import from `packages/`, so
  `_shared/checksArt.ts` is a byte-for-byte copy of
  `packages/shared/src/checksArt.ts`. `tests/recipe-handle.test.ts` fails if they
  differ; after editing one, copy it over the other.
- **Working on it locally.** Run the function with `deno run` and set
  `VITE_RECIPES_FN_URL` to its address; the works app then talks to that copy.

**All of these run with `verify_jwt = false`** (`supabase/config.toml`), because
pg_net can't sign JWTs and Alchemy doesn't send one. They authenticate themselves:
cron functions compare an `x-cron-secret` header (from Vault) using a timing-safe
comparison; webhooks verify an HMAC-SHA256 Alchemy signature. All of them **fail
closed** if the secret is unset.

`sync-checkmath` is the most substantial. It runs an **exact bounded-knapsack DP**
over weight-units 0–64, where a tier's weight is `2^divisorIndex` — not
`80/checksCount`, which was the original Checkmath's bug and which also made
single checks unselectable. Editions are pooled into the weight-1 tier as an
economic equivalent but keep a `collection` tag so the UI never implies they can be
composited with Checks VV. Since migration 071 it runs the DP **twice** and stores
both variants — `optimal_combination` (with Editions) and
`optimal_combination_no_editions`, the executable one, which is what the accelerator
swept. The DP deliberately excludes existing single checks from
its own candidate pool: if "compose" were allowed to answer "just buy one", the
buy-vs-compose comparison would stop being a comparison.

### Migration history worth knowing

The 73 migrations read as an incident log. The ones that will bite you if unknown:

- **003** — dropped SVG columns; rendering moved client-side.
- **015** — `tokenstr_checks` → `all_checks`. Postgres does **not** rewrite stored
  function bodies on rename, so functions referencing the old name had to be
  recreated by hand.
- **032** — `sync_all_listed_permutations()` had been hitting a statement timeout on
  *every* hourly run since 2026-07-21 while `sync_log` reported "done", because the
  edge function only `console.warn`ed the error. Fixed with a per-function
  `statement_timeout`. **A green `sync_log` is not proof a job worked.**
- **051 / 052** — a drift audit that found `connected_wallets` and
  `log_wallet_connect` existed in production but in no migration. Migrations are not
  a complete record of prod; diff before trusting them.
- **054 / 055** — staging-and-swap for the nightly refresh, plus the raised timeout
  the larger result set then needed.
- **056** — the pattern library moved out of a 38.9MB downloaded blob into Postgres,
  recovering the 68% of colour variations and 72% of recipes the build-time cap had
  been discarding. Cards had been advertising "30 colour pairs" while only 4 could
  be opened.
- **071** — the two combination variants above. A schema change is not shipped until
  the *deployed* code is reading it; applying this one before the edge function was
  redeployed is what caused a production incident.
- **072** — `accelerator_mock_state`, the world-writable mock row. Dropped in 093.
- **091** — the two accelerator cron jobs now send the cron secret. Apply before
  deploying the functions that check it. Both jobs are unscheduled by 100.
- **092** — `uncredited_payments`, and a daily prune of expired sign-in rows.
- **093** — drops four functions nothing calls and `accelerator_mock_state`.
- **094** — `recipe_mint_unlocks`, the daily cap on blind mints. Apply before
  deploying `recipes`.
- **095** — closes every anonymous path to a paid recipe's token ids: the market
  branch of `get_feed_page`, the curated and like functions, and the two curated
  tables. Apply **last**, after the functions and both frontends are live.
- **100** — unschedules every cron job that calls an accelerator function.

---

## 11. Contracts

| Contract | Address |
|---|---|
| Checks VV | `0x036721e5a769cc48b3189efbb9cce4471e8a48b1` |
| Checks Editions | `0x34eebee6942d8def3c125458d1a86e0a897fd6f9` |
| TokenStrategy (proxy) | `0x2090Dc81F42f6ddD8dEaCE0D3C3339017417b0Dc` |
| TokenStrategy (impl) | `0x4839e62bceb19b38938f15e2edeb8cdc98bfbb74` |
| ChecksRecipeMinter | `0x68D4E9ce1e23274e1Cfb1574D2dBA4Ca84e709aF` |
| ChecksMarketMinter | deployed 2026-08-17, unaudited, no real mint has run |
| BlackCheckAccelerator | `0xA31Ad08dc8362eD2eB9Dd15C98f707A19b8aA145`, deployed 2026-09-22, unaudited |
| Black Check | `0x718477c471b335ee0ca29b9f4b95edd26d2ede54` |

### ChecksRecipeMinter

Buys four TokenStrategy checks and composites them to a single ABCD in one
transaction. `quote()` returns `(totalCost, tokenCost, fee)`; `mintRecipe()` buys,
runs three composites, transfers the survivor (`k1`) to the caller, forwards the fee
and refunds any excess. Service fee 0.005 ETH, owner-settable, hard-capped at
`MAX_FEE = 0.05 ETH`. Foundry fork tests in `contracts/test/`.

### BlackCheckAccelerator

Participant-driven, no operator: `deposit()` opens a 72-hour window on the first
deposit, `execute()` and `expire()` are both permissionless, and payouts are pulled
with `claim()`. `contracts/docs/AUDIT-NOTES.md` is the handoff document; 22 Foundry
tests, several against a mainnet fork.

Laid out after VV's Checks: types in `src/interfaces/` (`IBlackCheckAccelerator`
holds `State`, `Pool`, the events and the errors), stateless mechanics in
`src/libraries/` (`Ladder`, `SafeUnits`), and behavior alone in the contract. Both
libraries are `internal`, so they inline and need no deploy-time linking. The
reasoning that used to sit in header comments now lives in AUDIT-NOTES, and the
source's `@dev` notes point there by heading.

Four things a reader should know before touching it:

- **One transaction.** Gas was measured before the contract was written: 64 fills
  plus 63 merges came to ~18.2M of the 30M block limit, which is what kept execution
  single-transaction instead of phased. A stale plan therefore cannot half-execute —
  a gone listing reverts the whole thing and the pool stays Active.
- **`_spendWithin`.** A pool may only spend its own money. The contract holds every
  pool's ETH in one balance, including unclaimed refunds, so planned and actual
  spend are both checked against `totalDepositedWei`. It reverted before this
  existed too — but only by arithmetic underflow, which is protection by accident.
- **`_ownedHere`.** `ownerOf` *reverts* for a burned token, and the ladder re-reads
  the bag each rung, so ownership checks are try/catch. Without it every real sweep
  would have reverted on rung two.
- **Claims are pull-based.** `expire()` and `execute()` settle a pool; they pay
  nobody. A push loop over every holder can be griefed by one reverting recipient.
  UI copy has to say *claimable*, not *returned*.

Fork testing gotcha: **anvil's default accounts carry EIP-7702 delegations** on a
mainnet fork, so payouts to them silently vanish. `contracts/script/fork-setup.sh`
clears them with `anvil_setCode addr 0x`.

### TokenStrategy — the `sellTargetNFT` trap

**`sellTargetNFT(uint256 tokenId)` takes ONE argument.** The ETH goes in the
transaction's `value`, not in a parameter.

`apps/works/src/tokenStrategyAbi.ts` declared a leading `payableAmount` parameter
until 2026-08-12. That parameter does not exist — Etherscan's write tab renders a
synthetic `payableAmount (ether)` field above the real inputs of any payable
function, and it was transcribed as though it were one. The resulting two-arg
selector `0x7d7e5e66` is absent from the deployed implementation, so the original
"Buy All 4" flow (commit `8ad63c3`) could never have succeeded. It went unnoticed
because that flow was replaced by `mintRecipe`, leaving the bad entry as unexercised
dead code.

Verified against the live chain: the implementation contains `0x24abf962` =
`sellTargetNFT(uint256)` and `0x90ba7a32` = `nftForSale(uint256)`, and does not
contain the two-arg form. **TokenStrategy is a proxy — check the implementation at
the EIP-1967 slot, not the proxy, when looking for selectors.**

---

## 12. Data flows

**Explore (Token Works)**
```
loadRandom() → COUNT permutations → random offset → 900 rows ORDER BY rand_key
  → attachChecks: batch-fetch check_struct (cached) + eth_price (always fresh)
  → rowToPermutationResult: simulateCompositeJS ×2 → computeL2 → lazy SVG getters
  → InfiniteGrid
```

**Nightly refresh**
```
GitHub Actions 2AM UTC → populate-ranked-permutations.ts
  → truncate_permutations_staging_source(4, 4)
  → load eligible tokenstr checks (low band OR gradient, usable struct)
  → P(n,4) per checks_count group, weighted, cap 100k → insert to staging
  → swap_permutation_source(4, 4)   ← the only moment the live table changes
```

**Price sync**
```
:05 sync-tokenstr        Alchemy wallet holdings → add/remove, price unpriced tokens
:15 sync-market-prices   OpenSea listings → all_checks → sync_all_listed_permutations()
:20 sync-editions-prices OpenSea listings → editions_checks
:30 sync-checkmath       knapsack DP + sweeps → checkmath_snapshots
                         → record sales/composites → rollup_checkmath_day(today)
```

**An accelerator sweep** (chain mode; no longer running)
```
:30 sync-checkmath → checkmath_snapshots.optimal_combination_no_editions
  → page adopts that basket as the pool's plan (refreshed every 3 min / on focus)
  → funded → market-fulfillment mints fresh Seaport calldata for the pool address
  → execute(): fills + 53 merges + mint + settle, one transaction, or reverts whole
  → survivor → Black Check contract → $BLKCHK minted → claim() pulls each share
```

**A credited charge**
```
connect → SIWE nonce → sign → siwe-verify → wallet_sessions (24h)
action → ref guard → ensureSignedIn() → charge_credits(wallet, action, token, idemKey)
       → insufficient_balance? → FundingPrompt → ETH transfer
       → credits-webhook → Chainlink ETH/USD → match package → credit_wallet_from_transfer
```

---

## 13. Environment

**`apps/works/.env`** — `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`,
`VITE_ALCHEMY_API_KEY`, `VITE_WALLETCONNECT_PROJECT_ID`,
`VITE_CHECKS_RECIPE_MINTER_ADDRESS`, `VITE_CREDITS_RECEIVING_ADDRESS`,
`VITE_ENABLE_TESTNET`.

**`apps/checkmath/.env`, `apps/landing/.env`** — Supabase URL + anon key only.

**`archive/accelerator/.env`** (no longer read by anything) — Supabase URL + anon
key, `VITE_ACCELERATOR_DB` (1 = share mock state through Supabase),
`VITE_CHAIN_MODE` (1 = read the contract), `VITE_ACCELERATOR_ADDRESS` (written by
the deploy script). The app is archived and does not build.

**`backend/.env`** — `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `ALCHEMY_API_KEY`,
`OPENSEA_API_KEY`.

**Edge function secrets** — `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`,
`ALCHEMY_API_KEY`, `OPENSEA_API_KEY`, `CRON_SECRET`,
`TOKENSTR_WEBHOOK_SIGNING_KEY`, `WEBHOOK_SIGNING_KEY`,
`CREDITS_WEBHOOK_SIGNING_KEY`, `CREDITS_RECEIVING_ADDRESS`, `RECIPE_HANDLE_KEY`
(32+ random characters; changing it changes every handle, which is harmless but
empties browser caches of them). `CRON_SECRET` must also
exist in Vault as `cron_secret` for pg_cron to read.

**GitHub Actions** — `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`.

Vite inlines `VITE_*` at build time, so adding one to a deployed project does
nothing until the next build.

---

## 14. Design decisions

| Decision | Rationale |
|---|---|
| SVGs computed, not stored | ~6.5GB avoided; the JS engine renders in ~1ms |
| `seed` as a string in jsonb | `uint256` loses precision through `JSON.stringify` |
| `tokenURI` never multicalled | ~2M gas each; 500 would exceed the 550M block limit |
| `rand_key` column | Fast random windows without `ORDER BY random()` |
| No FKs on `curated_outputs` | Must accept tokens that aren't in `all_checks` |
| Structs stored on curated rows | Renders any source with no second fetch |
| Delete-first toggle | Atomic; survives double-clicks |
| Staging + swap | A crashed refresh leaves yesterday's data serving |
| Refuse to publish empty staging | An empty result is how the 2026-08-06 outage presented |
| Client-side price filter | The feed is already loaded; no extra query |
| Ref guards on charges | State updates too late to block a same-tick second click |
| Idempotency keys per invocation | Protects against lost responses, not against deliberate retries |
| Prices in a table, read live | Retunable by SQL without a redeploy |
| PostgREST direct on landing | Avoids a 218KB SDK on the page that must paint fastest |
| Weighted shuffle | Surfaces rare bands and gradients without sorting the whole space |
| Accelerator sweeps in one tx | Measured at ~18.2M gas of 30M; phased execution would need a recovery path for a half-composed pool |
| Pull-based claims | A push loop over every holder is griefable by one reverting recipient |
| Mock imports the production DP | Two implementations of the same knapsack cannot be kept in agreement by intention |
| Mock market kept across resets | A local re-quote against seeded tokens has no artwork to render |

---

## 15. Operational gotchas

1. **A green `sync_log` is not proof a job worked.** Several edge functions
   `console.warn` RPC failures and continue. Migration 032 exists because that hid a
   three-week outage.
2. **Deployed edge functions drift from git.** Compare Supabase deploy timestamps
   against `git log` when data looks stale.
3. **Migrations are not a complete schema record.** Objects were created by hand in
   the dashboard; 051 and 052 captured two of them. Diff prod before trusting.
4. **TokenStrategy is a proxy.** Selector lookups must target the implementation.
5. **Three copies of the rendering engine.** Change one, change the others.
6. **`apps/reroll` must never be deployed**, and its findings are unpublished.
7. **A migration is not a deploy.** Check what the *deployed* code sees against the
   new schema; applying 071 before redeploying `sync-checkmath` caused an incident.
8. **anvil default accounts carry EIP-7702 delegations** on a mainnet fork. Clear
   them or payouts vanish without an error.
9. **The accelerator is off the site on purpose.** Do not add `archive/accelerator`
   to `build-site.mjs` or redeploy its functions; `/blkchk` redirects to the home page.
10. **Never auto-push.** Push only when explicitly asked.
