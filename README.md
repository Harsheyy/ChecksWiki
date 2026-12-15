# Checks Wiki

Browse every possible two-step composite from the [Checks VV](https://checks.art) NFT collection. Given four tokens (A, B, C, D) the app simulates the on-chain merge tree:

```
A + B → L1a      C + D → L1b
         L1a + L1b → ABCD (final composite)
```

SVG rendering is done entirely client-side via a JS port of `ChecksArt.sol`, producing pixel-identical output to the contract.

The repo also holds the **Black Check Accelerator** — a pool that buys Checks
together, composites them into one single check, and mints `$BLKCHK` against it.
Its contract was deployed to mainnet on 2026-09-22 and is **unaudited**; see
[`contracts/docs/AUDIT-NOTES.md`](contracts/docs/AUDIT-NOTES.md).

There is also a remote **MCP server** at `https://checks.wiki/api/mcp`, so AI
assistants can query the same data the site shows. See *MCP server* below.

---

## Features

Four apps served by one Vercel project (`checks-landing`, which builds all of
them — see `apps/landing/scripts/build-site.mjs`): a landing page at checks.wiki,
a buy-vs-compose calculator at checks.wiki/calc, the permutation browser at
checks.wiki/explore, and the accelerator at checks.wiki/blkchk. The landing app
also serves the MCP page at checks.wiki/mcp and an owner-only stats page at
checks.wiki/mcp/stats. The old subdomains (explore., calc., blkchk.) redirect to
these paths. The features below are the browser's unless noted.

- **Landing page** — explains the collection's mechanic (80 checks, halving
  merges, 64 singles sacrificed for the Black Check) and links the tools, with
  one animated SVG per tool built from the contract's own `CHECKS_PATH` and the
  calculator's live snapshot figures in-row
- **Token Works** — randomly sampled feed of pre-computed composites from a nightly-refreshed pool of TokenStrategy-held checks
- **OpenSea** — browse buyable 4-token recipes built from checks currently listed on OpenSea, with per-token prices and direct OS links
- **My Checks** — connect your wallet to see composites generated from checks you own
- **Explore** — enter any token IDs to compute composites on the fly (no wallet required)
- **Curated Checks** — community-liked outputs; heart any composite to add it; toggle between Community and Mine views
- **Search Wallet** — explore any wallet's permutations on-the-fly (no DB writes)
- **Filters** — by Checks count, Color Band, Gradient, Speed, Shift, Token IDs, and ETH cost range
- **Mint** — purchase all four leaf checks and composite them in one transaction via the ChecksRecipeMinter contract (Token Works)
- **Infinite torus grid** — seamlessly looping virtualised grid for large result sets
- **Credits** — paid lookups (opening a recipe's token IDs, trait search, pattern
  recipes) spend credits bought with ETH. Paid recipes reach the browser as sealed
  handles from the `recipes` function, never as raw token IDs
- **Responsive** — inline filter bar on desktop, collapsible side panel on mobile

### Black Check Accelerator (`apps/accelerator`, checks.wiki/blkchk)

- Pools free-form ETH toward the cheapest way to hold one single Check — buying
  one outright or composing one from smaller pieces, whichever the market makes
  cheaper that hour
- Reads the plan from checkmath's own `optimal_combination_no_editions` basket,
  so the page shows what production would actually buy
- Renders the exact check the pool will produce, simulated through the real gene
  function rather than borrowing the surviving token's current artwork
- Production runs with `VITE_CHAIN_MODE=1` against the deployed mainnet contract;
  without it the app runs a local mock
- `sync-accelerator` (hourly at :35) samples the goal, and `sweep-accelerator`
  (every 5 minutes) buys the plan and settles it once a pool is funded

### MCP server (`supabase/functions/mcp`, checks.wiki/mcp)

A remote Streamable-HTTP MCP server, added by URL with nothing to install.

| Endpoint | Tools |
|----------|-------|
| `https://checks.wiki/api/mcp/free` | Free, no sign-in: `checkmath_current`, `checkmath_history`, `get_check`, `list_curated`, `find_pattern` |
| `https://checks.wiki/api/mcp` | Free tools plus paid ones: `get_pattern_recipes`, `search_composites`, `get_composite`, `my_credits` |

Paid tools spend the same credits, at the same prices, as the site. The client
signs in once with OAuth 2.1, approved with the person's wallet at
checks.wiki/explore/connect. `search_composites` charges once and then allows 3
free re-rolls a day. `list_curated` returns colours, never token IDs.

Every call is logged. The owner sees adoption, earnings and errors at
checks.wiki/mcp/stats, which is SIWE-gated and served by the `mcp-stats` function.

---

## Architecture

```
apps/works/        React + Vite UI (permutation browser) — checks.wiki/explore
  src/
    checksArtJS.ts                JS port of the on-chain rendering engine
    usePermutationsDB.ts          Token Works feed: loads from Supabase, price hooks
    useAllChecksPermutations.ts   OpenSea feed: listed-only permutations from all_permutations
    useAllPermutations.ts         Chain mode: live RPC calls via viem
    useMyChecks.ts                Fetches tokens owned by connected wallet
    useMyCheckPermutations.ts     Generates composites from owned checks
    useExplorePermutations.ts     Explore mode: arbitrary token ID search
    useCuratedOutputs.ts          Curated mode: loads liked outputs from Supabase
    useMyLikedKeys.ts             Tracks which outputs the connected wallet has liked
    permutationsCache.ts          sessionStorage cache (10 min TTL) for both feeds
    components/
      InfiniteGrid.tsx       Looping torus grid
      TreePanel.tsx          Merge tree detail view + like button + mint/buy flow
      FilterBar.tsx          Filters + price slider + source switcher
      Navbar.tsx             View toggle, wallet connect
      SearchPage.tsx         Search by IDs / wallet / traits, plus the Patterns browser
      PatternsBrowse.tsx     Pattern catalog + composer (layouts index from Supabase Storage)

apps/checkmath/    React + Vite UI (Buy vs. Compose calculator) — checks.wiki/calc
  src/
    useCheckmathSnapshot.ts       Latest hourly snapshot: cheapest single vs. optimal combination
    useCheckmathHistory.ts        Daily price history + sale/composite event markers
    components/                   Verdict, CheapestSingle, OptimalCombination,
                                  SweepCalculator, PriceHistory

apps/landing/      React + Vite landing page — checks.wiki
  src/
    App.tsx                       Description list + tool table
    Navbar.tsx                    Shared 48px bar, plus collection links
    CheckGlyph.tsx                CHECKS_PATH, the <symbol>, and clip-transform maths
    toolArt.tsx                   One animated SVG figure per tool
    useLivePrices.ts              Cheapest single vs. optimal build, over PostgREST
    mcp/                          The MCP page (checks.wiki/mcp), with terminal replays
    stats/                        Owner-only MCP stats (checks.wiki/mcp/stats)

apps/accelerator/  React + Vite UI (Black Check Accelerator) — checks.wiki/blkchk
  src/
    data/useAccelerator.ts        The single data seam: mock store or chain, one shape
    data/useChainAccelerator.ts   Contract reads and writes (wagmi)
    data/useSweep.ts              Seaport calldata + vault prices, then execute()
    data/market.ts                Imports sync-checkmath's DP rather than mirroring it
    data/compose.ts               The deterministic merge ladder
    mock/                         Seeded pools, dev strip, optional shared state
    components/                   PoolCard, PlanViews, Deposit, SweepStatus, CheckCard

contracts/         Foundry — Solidity sources, fork tests, deploy scripts
  src/BlackCheckAccelerator.sol   Deployed 2026-09-22, unaudited. Start at docs/AUDIT-NOTES.md
  src/ChecksRecipeMinter.sol      Deployed — see deployments/mainnet.json
  src/ChecksMarketMinter.sol      Deployed 2026-08-17
  script/fork-setup.sh            Local mainnet fork + deploy, for trying it for real

packages/shared/   Supabase client + Footer shared across all four apps
                   Import Footer from '@checks-wiki/shared/Footer', not the barrel —
                   the barrel builds a Supabase client at module scope and pulls the
                   whole SDK into any bundle that touches it

backend/           Node.js data pipeline (tsx + viem)
  scripts/
    backfill.ts                      Fetch all TokenStrategy checks → Supabase
    backfill-market-checks.ts        Fetch all market (non-TokenStrategy) Checks → Supabase
    backfill-market-prices.ts        One-time: populate OpenSea prices for market checks
    backfill-prices.ts               One-time: populate on-chain prices + permutation costs
    backfill-editions.ts             One-time: populate the editions_checks table
    backfill-market-svg.ts           One-time: recompute stored SVGs for market checks
    backfill-check-sales.ts          One-time: seed checkmath_events from historical sales
    populate-ranked-permutations.ts  Nightly (GitHub Actions): refresh Token Works pool
    populate-market-permutations.ts  Run when listings change: rebuild OpenSea permutation pool
    hunt-diversity.ts                Offline search for diverse pattern recipes
    build-pattern-library.ts         Merge every hunt's results into pattern_layouts + private Storage shards

supabase/
  functions/
    sync-tokenstr/        Hourly (:05): reconcile TokenStrategy wallet + prices via nftForSale()
    sync-market-prices/   Hourly (:15): refresh OpenSea listing prices for all market checks
    sync-editions-prices/ Hourly (:20): refresh OpenSea listing prices for editions
    sync-checkmath/       Hourly (:30): recompute the Checkmath snapshot + event markers
    sync-accelerator/     Hourly (:35): sample the accelerator's goal from checkmath
    sweep-accelerator/    Every 5 min: buy and settle a funded accelerator pool
    tokenstr-webhook/     Alchemy webhook: real-time TokenStrategy transfer events
    checks-webhook/       Alchemy webhook: real-time burn/transfer events for all checks
    credits-webhook/      Alchemy webhook: credits a wallet on inbound ETH transfer
    market-minter-webhook/ Alchemy webhook: records RecipeMinted spend
    market-fulfillment/   Builds Seaport calldata for ChecksMarketMinter (keeps the OpenSea key server-side)
    recipes/              Sealed recipe handles; opening one spends credits
    pattern-recipes/      Paid read of a pattern layout's recipes (private Storage)
    trait-search/         Paid global trait search
    blkchk-stats/         $BLKCHK holder count, derived from transfers
    mcp/                  The MCP server (free + wallet endpoints)
    mcp-stats/            Owner-gated MCP analytics for /mcp/stats
    siwe-nonce/           Issues a nonce for Sign-In With Ethereum
    siwe-verify/          Verifies the SIWE signature and opens a session
  migrations/             001–099: DB schema history (not a complete record of prod)

  The hourly and 5-minute jobs are pg_cron entries calling the functions over
  pg_net. Browser-called and MCP functions are pinned to verify_jwt = false in
  supabase/config.toml.

contracts/
  src/ChecksRecipeMinter.sol   Purchases 4 TokenStrategy checks + composites in one tx
  deployments/mainnet.json     Deployed addresses

.github/workflows/
  nightly-permutations.yml  2 AM UTC cron — refreshes Token Works pool
  keep-alive.yml            1st of each month — prevents GitHub disabling scheduled workflows
```

---

## Data flows

| Feed | Source | Refresh cadence |
|------|--------|-----------------|
| **Token Works** | `permutations` table — TokenStrategy-held checks | Nightly (GitHub Actions) |
| **OpenSea** | `all_permutations` table — listed market checks | Manual re-run of `populate-market` when listings change significantly |
| **TokenStrategy prices** | `all_checks.eth_price` via `nftForSale()` on-chain | Hourly (`sync-tokenstr` edge function) |
| **OpenSea prices** | `all_checks.eth_price` via OpenSea listings API | Hourly (`sync-market-prices` edge function) |
| **Editions prices** | `editions_checks.eth_price` via OpenSea listings API | Hourly (`sync-editions-prices` edge function) |
| **Checkmath** | `checkmath_snapshots` / `checkmath_singles` / `checkmath_events` / `checkmath_daily` | Hourly (`sync-checkmath` edge function) |
| **Accelerator** | Pool state on-chain, goal from checkmath | Hourly sync + 5-minute sweep |
| **Real-time transfers** | Alchemy webhooks → edge functions | Instant |

---

## Setup

### 1. Supabase

1. Create a [Supabase](https://supabase.com) project.
2. Run all migrations in order (`001` → `099`) via `supabase db push`.
3. Deploy edge functions: `supabase functions deploy`.
4. Note your **Project URL** and **anon key** (Settings → API).

### 2. Backend — initial backfill

```bash
cd backend
cp .env.example .env
# fill in SUPABASE_URL, SUPABASE_SERVICE_KEY, ALCHEMY_API_KEY
npm install

# Fetch all TokenStrategy wallet checks into Supabase
npm run backfill

# Fetch all market (non-TokenStrategy) checks into Supabase
npm run backfill-market

# Populate the Token Works permutation pool
npm run populate-ranked

# Populate the OpenSea permutation pool (re-run whenever listing landscape changes)
npm run populate-market
```

### 3. GitHub Actions secrets

Add to **Settings → Secrets and variables → Actions**:
- `SUPABASE_URL`
- `SUPABASE_SERVICE_KEY`

### 4. Supabase edge function secrets

Set in **Supabase Dashboard → Edge Functions → Secrets**:
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `ALCHEMY_API_KEY`
- `OPENSEA_API_KEY`
- `ETHERSCAN_API_KEY`
- Webhook signing keys: `WEBHOOK_SIGNING_KEY`, `TOKENSTR_WEBHOOK_SIGNING_KEY`,
  `CREDITS_WEBHOOK_SIGNING_KEY`, `MINTER_WEBHOOK_SIGNING_KEY`
- `RECIPE_HANDLE_KEY` (32+ random characters, e.g. `openssl rand -hex 32`; seals paid recipes)
- `CREDITS_RECEIVING_ADDRESS` (where credit top-ups are sent)
- `CRON_SECRET` (authenticates the pg_cron calls)
- Market minter: `CHECKS_MARKET_MINTER_ADDRESS`, `FULFILLMENT_ALLOWED_FULFILLERS`
- Accelerator: `ACCELERATOR_ADDRESS`, `SWEEP_BOT_PRIVATE_KEY`, `SWEEP_RPC_URL`,
  `SWEEP_MAX_BASEFEE_GWEI`, `SWEEP_DEADLINE_HOURS`

### 5. Frontend

The apps are npm workspaces, so install once from the repo root.

```bash
npm install                       # from the repo root — installs all workspaces

cp apps/works/.env.example apps/works/.env
# fill in VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY, and for the works app also
# VITE_ALCHEMY_API_KEY, VITE_WALLETCONNECT_PROJECT_ID,
# VITE_CHECKS_RECIPE_MINTER_ADDRESS
#
# checkmath and landing need VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY too.
# Vite inlines these at build time, so adding them to a deployed project has no
# effect until the next build. The landing page renders without prices rather
# than with stale ones when they are missing.

npm run dev -w apps/works         # permutation browser  — checks.wiki/explore
npm run dev -w apps/checkmath     # Buy vs. Compose calc — checks.wiki/calc
npm run dev -w apps/landing       # landing page         — checks.wiki
npm run dev -w apps/accelerator   # Black Check Accelerator — checks.wiki/blkchk
```

The accelerator runs its mock with no configuration. To point it at the contract
instead, see *Contracts* below and set `VITE_CHAIN_MODE=1` plus
`VITE_ACCELERATOR_ADDRESS` in `apps/accelerator/.env`.

---

## Contracts

| Contract | Address |
|----------|---------|
| Checks VV | `0x036721e5a769cc48b3189efbb9cce4471e8a48b1` |
| Checks Editions | `0x34eebee6942d8def3c125458d1a86e0a897fd6f9` |
| Black Check | `0x718477C471B335ee0ca29B9f4b95Edd26d2eDE54` |
| TokenStrategy | `0x2090Dc81F42f6ddD8dEaCE0D3C3339017417b0Dc` |
| ChecksRecipeMinter | See `contracts/deployments/mainnet.json` |
| ChecksMarketMinter | See `contracts/deployments/mainnet.json` |
| BlackCheckAccelerator | `0xA31Ad08dc8362eD2eB9Dd15C98f707A19b8aA145` (unaudited) |

### Working on the contracts

```bash
cd contracts
forge test                                   # fork-free suites
forge test --fork-url $MAINNET_RPC_URL       # everything, including real listings
./script/fork-setup.sh                       # anvil fork + deploy, prints the address
```

`fork-setup.sh` clears the mainnet bytecode from anvil's default accounts before
deploying. On a fork those accounts are **not** empty EOAs — all three carry an
EIP-7702 delegation pointing at a sweeper, so ETH sent to them is forwarded
straight out. Skip it and payouts appear to vanish: the event fires with the
right amount, the contract's balance drops, and the recipient's balance does
not move.

---

## Tech Stack

- **Frontend** — React 19, Vite, TypeScript, wagmi v3, viem, `@supabase/supabase-js`
- **Backend scripts** — Node 20+, `tsx`, viem
- **Database** — Supabase (Postgres + RLS + pg_cron + SECURITY DEFINER RPCs)
- **Edge functions** — Supabase (Deno runtime)
- **Rendering** — client-side JS port of `ChecksArt.sol`
