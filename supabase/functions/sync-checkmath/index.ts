/**
 * sync-checkmath — Supabase Edge Function
 *
 * Hourly: compute the Checkmath numbers (cheapest single, optimal
 * combination, sweep prices for Checks VV, Checks Editions, and Token
 * Works) and insert one row into checkmath_snapshots.
 *
 * Merge-cost model: Checks VV composites are a strict binary tree — every
 * composite burns two same-tier tokens and produces one token at the next
 * tier (verified against Source/checks.sol's _composite, and matching
 * backend/lib/engine.ts's DIVISORS constant). Reaching one checks_count=1
 * token therefore always costs exactly 2^6 = 64 base (checks_count=80)
 * tokens, regardless of what checksCount label each tier carries. So the
 * per-tier weight is 2^divisorIndex, not 80/checksCount (the bug in the
 * original Checkmath, which also — because of it — excluded checks_count=1
 * tokens from ever being selected as part of a combination, since weight 80
 * could never fit a target of 64).
 *
 * The combination is computed TWICE, over two pools, and both are stored:
 *
 *   optimal_combination_cost (with Editions) — Checks Editions, a separate
 *     non-mergeable collection, are treated as economically equivalent to a
 *     checks_count=80 Checks VV token (weight 1) and pooled with real
 *     80-count tokens, so the DP picks whichever is actually cheaper. This is
 *     a price signal, not a plan: an Edition cannot be composited on-chain
 *     with Checks VV tokens without first being minted into a Checks
 *     Original, an extra contract call the combination does not model. Every
 *     item carries a `collection` tag ('checks-vv' | 'editions') and the
 *     frontend must always show which collection an item came from.
 *
 *   optimal_combination_no_editions_cost — the same DP with Editions removed
 *     from the pool. Every item is a real Checks VV token, so the bag can be
 *     bought and merged exactly as listed. This is the executable variant,
 *     the one the Black Check Accelerator quotes from, and the one the
 *     checkmath card shows by default.
 *
 * Token Works (TokenStrategy-held) tokens are in BOTH headline numbers and in
 * every tier of both pools. They are ordinary Checks VV tokens; nftForSale()
 * quotes them and ChecksMarketMinter buys them. They used to be excluded so
 * the headline numbers stayed OpenSea-linkable — a presentation concern that
 * let both numbers quote above a price anyone could pay right now.
 *
 * `computeOptimalCombination` is an exact bounded-knapsack DP (see
 * combination.ts) — any multiset of these powers-of-two weights summing to
 * exactly 64 is mechanically valid (no partial/leftover merge pieces), so
 * the DP finds the true minimum-cost combination, not a heuristic estimate.
 *
 * "Optimal Combination" is deliberately the cost to BUILD a checks_count=1
 * token by merging smaller pieces (tiers 80/40/20/10/5/4 only) — it excludes
 * existing checks_count=1 tokens from its own candidate pool on purpose, so
 * it stays an honest counterpart to the separately-reported "Cheapest
 * Single" number (which already covers "just buy one outright"). If the
 * combination DP were allowed to secretly answer with an existing single,
 * "buy vs. build" would stop being a real comparison.
 *
 * Deploy:   supabase functions deploy sync-checkmath
 * Schedule: supabase/migrations/045_checkmath_cron.sql (pg_cron, hourly at :30 —
 *           after sync-market-prices at :15 and sync-editions-prices at :20)
 * Manual:   POST /functions/v1/sync-checkmath with header x-cron-secret: <CRON_SECRET>
 *
 * Required secrets (set in Supabase dashboard → Edge Functions → Secrets):
 *   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, CRON_SECRET
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import {
  buildCombinationPools,
  computeOptimalCombination,
  type PricedToken,
  type TieredToken,
} from './combination.ts'

const SWEEP_SIZE = 64
const PAGE_SIZE = 900 // PostgREST caps rows per request at ~1000; page under that

type SupabaseLike = ReturnType<typeof createClient>

Deno.serve(async (req: Request) => {
  const cronSecret = Deno.env.get('CRON_SECRET')
  if (!cronSecret) {
    console.error('CRON_SECRET not set — rejecting request')
    return new Response('CRON_SECRET not configured', { status: 500 })
  }
  if (!timingSafeEqual(req.headers.get('x-cron-secret') ?? '', cronSecret)) {
    return new Response('Unauthorized', { status: 401 })
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  )

  try {
    // ── 1. Load listed, non-burned Checks VV tokens ────────────────────────────
    // Token Works (TokenStrategy-held) tokens are included: is_tokenstr comes
    // back as a column and the partition happens in memory, rather than the
    // two separate queries this used to issue. Their price comes from the
    // TokenStrategy contract's nftForSale() (synced by sync-tokenstr) instead
    // of an OpenSea listing, and is_listed carries the same meaning either way
    // — sync-tokenstr sets it true only for a real, non-zero quote. They are
    // ordinary Checks VV tokens that composite normally, so they belong in the
    // cheapest-single race and in every tier of both combination pools; the
    // partition below exists only to report tokenworks_sweep_cost separately.
    // A Token Works token has no OpenSea listing, so anything it appears in
    // carries a `tokenWorks` flag for the frontend to link on.
    //
    // Ordered + paged (PAGE_SIZE=900) to stay under PostgREST's ~1000-row cap —
    // an unbounded .select() would silently truncate to an arbitrary unordered
    // slice instead of erroring if listings ever exceed the cap. token_id is a
    // secondary sort key so page boundaries are deterministic even though many
    // listings share the same eth_price — without it, a tied-price token could
    // land on two consecutive pages (duplicated) or neither (dropped), since
    // each page is an independent query and Postgres doesn't guarantee stable
    // ordering among ties across separate ORDER BY ... LIMIT ... OFFSET calls.
    const checksRows = await fetchAllPaged<{
      token_id: number
      checks_count: number
      eth_price: number
      is_tokenstr: boolean
    }>((from, to) =>
      supabase
        .from('all_checks')
        .select('token_id, checks_count, eth_price, is_tokenstr')
        .eq('is_listed', true)
        .eq('is_burned', false)
        .not('eth_price', 'is', null)
        .order('eth_price', { ascending: true })
        .order('token_id', { ascending: true })
        .range(from, to),
    )

    // Token Works tokens are Checks VV, just held by TokenStrategy — hence the
    // same collection tag. `tokenWorks` is provenance: it splits the sweeps
    // below, and it rides along into the stored combination so the frontend
    // can send readers to the Token Works browser instead of a dead OpenSea
    // page. The DP itself never looks at it.
    const checksTokens: TieredToken[] = checksRows.map(r => ({
      tokenId: r.token_id,
      checksCount: r.checks_count,
      ethPrice: r.eth_price,
      collection: 'checks-vv' as const,
      ...(r.is_tokenstr === true ? { tokenWorks: true as const } : {}),
    }))

    // ── 2. Load listed Editions tokens ──────────────────────────────────────────
    const editionsRows = await fetchAllPaged<{ token_id: number; eth_price: number }>((from, to) =>
      supabase
        .from('editions_checks')
        .select('token_id, eth_price')
        .eq('is_listed', true)
        .not('eth_price', 'is', null)
        .order('eth_price', { ascending: true })
        .order('token_id', { ascending: true })
        .range(from, to),
    )

    const editionsTokens: PricedToken[] = editionsRows.map(r => ({
      tokenId: r.token_id,
      ethPrice: r.eth_price,
      collection: 'editions' as const,
    }))

    // ── 3. Cheapest single ──────────────────────────────────────────────────────
    // Always a real Checks VV token — Editions have no checks_count/merge
    // concept, so "a single" only ever means a genuine checks_count=1 token.
    // Token Works singles compete here now: ChecksMarketMinter can buy one, so
    // a cheaper Token Works single is genuinely the cheapest single.
    const singles = checksTokens.filter(t => t.checksCount === 1).sort((a, b) => a.ethPrice - b.ethPrice)
    const cheapestSingle = singles[0] ?? null

    // ── 4. Optimal combination, both variants ───────────────────────────────────
    // Only builds tiers 80/40/20/10/5/4 (COMBINATION_TIERS) — checks_count=1 is
    // deliberately excluded from the DP's own pool; see header comment. The
    // pools differ only in whether Editions join the weight-1 tier, which is
    // what makes withEditions a superset of noEditions and its cost always the
    // lower (or equal) of the two.
    const pools = buildCombinationPools(checksTokens, editionsTokens)
    const optimal = computeOptimalCombination(pools.withEditions)
    const optimalNoEditions = computeOptimalCombination(pools.noEditions)

    // ── 5. Sweep prices ─────────────────────────────────────────────────────────
    // The three sweeps are unchanged, and stay three separate markets:
    // checks_sweep is the OpenSea Checks VV book, tokenworks_sweep the
    // TokenStrategy book. Folding Token Works into checks_sweep would silently
    // redefine a metric the history and the sweep card both read.
    const checksSweep = computeSweep(checksTokens.filter(t => !t.tokenWorks))
    const editionsSweep = computeSweep(editionsTokens)
    const tokenworksSweep = computeSweep(checksTokens.filter(t => t.tokenWorks))

    // ── 6. Insert snapshot ──────────────────────────────────────────────────────
    const { error: insertErr } = await supabase.from('checkmath_snapshots').insert({
      cheapest_single_price: cheapestSingle?.ethPrice ?? null,
      cheapest_single_token_id: cheapestSingle?.tokenId ?? null,
      cheapest_single_is_tokenworks: cheapestSingle ? cheapestSingle.tokenWorks === true : null,
      optimal_combination_cost: optimal.totalCost,
      optimal_combination: optimal.totalCost !== null ? { items: optimal.items } : null,
      // Independently null: inventory can reach 64 weight-units with Editions
      // in the pool and fail to without them.
      optimal_combination_no_editions_cost: optimalNoEditions.totalCost,
      optimal_combination_no_editions:
        optimalNoEditions.totalCost !== null ? { items: optimalNoEditions.items } : null,
      checks_sweep_cost: checksSweep.cost,
      checks_sweep_count: checksSweep.count,
      editions_sweep_cost: editionsSweep.cost,
      editions_sweep_count: editionsSweep.count,
      tokenworks_sweep_cost: tokenworksSweep.cost,
      tokenworks_sweep_count: tokenworksSweep.count,
    })
    if (insertErr) throw insertErr

    // ── 7. Event markers ────────────────────────────────────────────────────────
    // Best-effort: these annotate the history chart, and a failure to reach
    // OpenSea's event feed must not cost us the snapshot that was just
    // written. Errors are logged and reported in the response, not thrown.
    const events = { sales: 0, composites: 0, errors: [] as string[] }

    try {
      events.sales = await recordSingleSales(supabase)
    } catch (err) {
      console.error('sync-checkmath: sale events failed:', err)
      events.errors.push(`sales: ${errMsg(err)}`)
    }

    try {
      events.composites = await recordNewSingles(supabase)
    } catch (err) {
      console.error('sync-checkmath: composite events failed:', err)
      events.errors.push(`composites: ${errMsg(err)}`)
    }

    // ── 8. Roll up today ────────────────────────────────────────────────────────
    // Runs after the events above so today's sale count and sale low are
    // included rather than picked up an hour late. The rollup recomputes the
    // whole day from scratch, so re-running it is always safe.
    //
    // Best-effort for the same reason as the events: checkmath_daily is a
    // derived cache, and a nightly cron re-rolls yesterday regardless — so a
    // failure here costs at most one hour of freshness on today's point, never
    // the snapshot itself.
    let rolledUp = true
    const today = new Date().toISOString().slice(0, 10) // UTC, matches the rollup's bucketing
    const { error: rollupErr } = await supabase.rpc('rollup_checkmath_day', { p_day: today })
    if (rollupErr) {
      console.error('sync-checkmath: daily rollup failed:', rollupErr)
      rolledUp = false
      events.errors.push(`rollup: ${rollupErr.message}`)
    }

    return new Response(
      JSON.stringify({
        ok: true,
        cheapestSingle: cheapestSingle?.ethPrice ?? null,
        optimalCombinationCost: optimal.totalCost,
        optimalCombinationNoEditionsCost: optimalNoEditions.totalCost,
        checksSweep,
        editionsSweep,
        tokenworksSweep,
        events,
        rolledUp,
      }),
      { headers: { 'Content-Type': 'application/json' } },
    )
  } catch (err) {
    console.error('sync-checkmath error:', err)
    return new Response(JSON.stringify({ error: errMsg(err) }), {
      status: 500, headers: { 'Content-Type': 'application/json' },
    })
  }
})

function computeSweep(tokens: PricedToken[], n = SWEEP_SIZE): { cost: number | null; count: number } {
  if (tokens.length === 0) return { cost: null, count: 0 }
  const sorted = [...tokens].sort((a, b) => a.ethPrice - b.ethPrice)
  const selected = sorted.slice(0, n)
  return { cost: selected.reduce((sum, t) => sum + t.ethPrice, 0), count: selected.length }
}

// ─── Event markers ────────────────────────────────────────────────────────────
//
// Two different questions from two different sources, both landing in
// checkmath_events:
//
//   sale      — a checks_count=1 token actually changed hands. OpenSea's
//               event feed, filtered to tokens we know to be singles.
//   composite — a token became a single. Derived by diffing the set of
//               checks_count=1 token ids against checkmath_singles rather
//               than reading the contract's Composite event, because
//               eth_getLogs is capped at a 10-block range on our Alchemy
//               plan. The set is ~70 rows, so the diff is cheap, and it is
//               exact for anything that happens after migration 050 seeded
//               the table — it just can't see backwards.
//
// Both write with ignoreDuplicates on event_key, so re-running is harmless.

/**
 * Pulls recent sales from OpenSea and records the ones that were singles.
 *
 * Paging stops at the newest sale already recorded — the first sync after
 * deploy walks back SALE_BACKFILL_PAGES worth of history, and every sync
 * after that reads a page or two.
 *
 * Caveat worth knowing: "was a single" is judged from the token's CURRENT
 * checks_count. Singles are terminal (a checks_count=1 token can only leave
 * that state by being burned into an Infinity), so this can't misjudge
 * recent sales — but a token sold years ago as a 4-check and composed up
 * since would be tagged wrongly. Hence the page cap: this is a recent-events
 * feed, not an archive.
 */
const OPENSEA_COLLECTION = 'vv-checks-originals'
const SALE_PAGE_LIMIT = 50
const SALE_BACKFILL_PAGES = 20

interface OpenSeaSaleEvent {
  event_type: string
  event_timestamp: number
  transaction?: string
  nft?: { identifier?: string }
  payment?: { quantity?: string; decimals?: number; symbol?: string }
}

async function recordSingleSales(supabase: SupabaseLike): Promise<number> {
  const apiKey = Deno.env.get('OPENSEA_API_KEY')
  if (!apiKey) throw new Error('OPENSEA_API_KEY secret not set')

  // The set of token ids that are singles right now — the filter for which
  // sales are interesting. ~70 rows.
  const { data: singleRows, error: singlesErr } = await supabase
    .from('all_checks')
    .select('token_id')
    .eq('checks_count', 1)
    .eq('is_burned', false)
  if (singlesErr) throw singlesErr
  const singleIds = new Set((singleRows ?? []).map((r: TokenIdRow) => r.token_id))
  if (singleIds.size === 0) return 0

  // Where to stop paging: the most recent sale we already have.
  const { data: latest, error: latestErr } = await supabase
    .from('checkmath_events')
    .select('occurred_at')
    .eq('kind', 'sale')
    .order('occurred_at', { ascending: false })
    .limit(1)
  if (latestErr) throw latestErr
  const latestAt = (latest as { occurred_at: string }[] | null)?.[0]?.occurred_at
  const stopAt = latestAt ? Date.parse(latestAt) / 1000 : 0

  const rows: EventRow[] = []
  let cursor: string | null = null

  for (let page = 0; page < SALE_BACKFILL_PAGES; page++) {
    const url = new URL(`https://api.opensea.io/api/v2/events/collection/${OPENSEA_COLLECTION}`)
    url.searchParams.set('event_type', 'sale')
    url.searchParams.set('limit', String(SALE_PAGE_LIMIT))
    if (cursor) url.searchParams.set('next', cursor)

    const res = await fetch(url, { headers: { 'x-api-key': apiKey } })
    if (!res.ok) throw new Error(`OpenSea events ${res.status}: ${await res.text()}`)
    const body = await res.json() as { asset_events?: OpenSeaSaleEvent[]; next?: string }

    const batch = body.asset_events ?? []
    if (batch.length === 0) break

    let reachedKnown = false
    for (const ev of batch) {
      if (ev.event_timestamp <= stopAt) { reachedKnown = true; continue }
      const tokenId = Number(ev.nft?.identifier)
      if (!Number.isFinite(tokenId) || !singleIds.has(tokenId)) continue
      const tx = ev.transaction
      if (!tx) continue

      rows.push({
        kind: 'sale',
        token_id: tokenId,
        occurred_at: new Date(ev.event_timestamp * 1000).toISOString(),
        eth_price: parsePaymentEth(ev.payment),
        event_key: `sale:${tx}:${tokenId}`,
      })
    }

    cursor = body.next ?? null
    if (reachedKnown || !cursor) break
  }

  return await insertEvents(supabase, rows)
}

/**
 * Records a composite for every token that has become a single since the
 * last run, and grows checkmath_singles to match.
 *
 * The event is dated now rather than at the composite's block time: the diff
 * only tells us it happened within the last hour. Keyed by token and day so
 * a token composed, burned into an Infinity, and composed again on the same
 * day is counted once — a rare enough case that undercounting it is better
 * than the alternative of keying on the sync timestamp, where a retry would
 * double-count every time.
 */
async function recordNewSingles(supabase: SupabaseLike): Promise<number> {
  const { data: currentRows, error: currentErr } = await supabase
    .from('all_checks')
    .select('token_id')
    .eq('checks_count', 1)
    .eq('is_burned', false)
  if (currentErr) throw currentErr

  const { data: knownRows, error: knownErr } = await supabase
    .from('checkmath_singles')
    .select('token_id')
  if (knownErr) throw knownErr

  const known = new Set((knownRows ?? []).map((r: TokenIdRow) => r.token_id))
  const fresh = (currentRows ?? [])
    .map((r: TokenIdRow) => r.token_id)
    .filter((id: number) => !known.has(id))
  if (fresh.length === 0) return 0

  const now = new Date()
  const day = now.toISOString().slice(0, 10)
  const inserted = await insertEvents(
    supabase,
    fresh.map((tokenId: number) => ({
      kind: 'composite' as const,
      token_id: tokenId,
      occurred_at: now.toISOString(),
      eth_price: null,
      event_key: `composite:${tokenId}:${day}`,
    })),
  )

  // Only after the events are safely written — if this ran first and the
  // insert then failed, the tokens would be marked as seen and the
  // composites would be lost for good.
  const { error: trackErr } = await supabase
    .from('checkmath_singles')
    .upsert(fresh.map((token_id: number) => ({ token_id })), { onConflict: 'token_id', ignoreDuplicates: true })
  if (trackErr) throw trackErr

  return inserted
}

interface TokenIdRow { token_id: number }

interface EventRow {
  kind: 'sale' | 'composite'
  token_id: number
  occurred_at: string
  eth_price: number | null
  event_key: string
}

async function insertEvents(supabase: SupabaseLike, rows: EventRow[]): Promise<number> {
  if (rows.length === 0) return 0
  const { error } = await supabase
    .from('checkmath_events')
    .upsert(rows, { onConflict: 'event_key', ignoreDuplicates: true })
  if (error) throw error
  return rows.length
}

/** OpenSea reports payment in the token's own base units. Only ETH/WETH counts. */
function parsePaymentEth(payment: OpenSeaSaleEvent['payment']): number | null {
  if (!payment?.quantity) return null
  const symbol = (payment.symbol ?? 'ETH').toUpperCase()
  if (symbol !== 'ETH' && symbol !== 'WETH') return null
  const decimals = payment.decimals ?? 18
  const value = Number(payment.quantity) / 10 ** decimals
  return Number.isFinite(value) ? value : null
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

// Pages through a Supabase query in PAGE_SIZE-row batches (PostgREST caps a
// single response at ~1000 rows; an unpaged .select() would silently return
// an arbitrary truncated slice instead of erroring once listings cross that
// cap). Mirrors the .range()-based paging in
// apps/works/src/useAllChecksPermutations.ts.
async function fetchAllPaged<T>(
  queryFactory: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<T[]> {
  const rows: T[] = []
  let offset = 0
  for (;;) {
    const { data, error } = await queryFactory(offset, offset + PAGE_SIZE - 1)
    if (error) throw error
    const batch = data ?? []
    rows.push(...batch)
    if (batch.length < PAGE_SIZE) break
    offset += PAGE_SIZE
  }
  return rows
}

function errMsg(err: unknown): string {
  if (err instanceof Error) return err.message
  try { return JSON.stringify(err) } catch { return String(err) }
}

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder()
  const ab  = enc.encode(a)
  const bb  = enc.encode(b)
  if (ab.length !== bb.length) return false
  let diff = 0
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i]
  return diff === 0
}
