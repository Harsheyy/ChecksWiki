import { useEffect, useState } from 'react'
import { supabase, hasSupabase } from '@checks-wiki/shared'
import { BUFFER_BPS_COMPOSITE, BUFFER_BPS_SINGLE, SINGLE_CHECK_UNITS } from './constants'
import { isChainMode } from './chain'
import type { Listing } from './market'
import type { AcquisitionPlan, Tier } from './types'

/**
 * Real Checks data for the mock.
 *
 * The pool is pretend; the checks are not. `all_checks` already holds every
 * token's rendered SVG, its tier, its owner and its live listing price, so the
 * mock can show the actual tokens a sweep would buy rather than invented ones.
 * That matters for review: a bag of 54 token ids says nothing, and a grid of
 * the actual artwork says exactly what the pool is assembling.
 */

const BLACK_CHECK = '0x718477C471B335ee0ca29B9f4b95Edd26d2eDE54'

/** Single checks the Black Check contract needs before it can be created. */
export const CHECKS_FOR_BLACK_CHECK = 64

/**
 * Holders of $BLKCHK, derived rather than hardcoded.
 *
 * Etherscan's own holder count is behind API Pro, so the blkchk-stats edge
 * function replays the token's Transfer history (free `getLogs`) and counts
 * the addresses left holding a positive balance. This reads the number it
 * cached.
 *
 * It does not match Etherscan's exactly — 132 against their 130 — because a
 * holder list depends on whether you filter contracts, dust or rounding.
 * Ours is stated exactly: balance > 0, zero address excluded.
 */
export interface BlkchkStats {
  holders: number | null
  computedAt: string | null
  loading: boolean
}

export function useBlkchkStats(): BlkchkStats {
  const [state, setState] = useState<BlkchkStats>({
    holders: null,
    computedAt: null,
    loading: true,
  })

  useEffect(() => {
    let cancelled = false
    async function load() {
      if (!hasSupabase() || !supabase) {
        if (!cancelled) setState(s => ({ ...s, loading: false }))
        return
      }
      // Invoke the function rather than reading its table: it serves the
      // cached row while fresh and recomputes when stale, so the number stays
      // current without a cron job to keep alive. Falls back to the cache if
      // the function is unreachable.
      const { data, error } = await supabase.functions.invoke<{
        holders: number
        computed_at: string
      }>('blkchk-stats')

      if (cancelled) return

      if (!error && data) {
        setState({ holders: data.holders, computedAt: data.computed_at, loading: false })
        return
      }

      const { data: cached } = await supabase
        .from('blkchk_stats')
        .select('holders, computed_at')
        .eq('id', 1)
        .maybeSingle<{ holders: number; computed_at: string }>()

      if (cancelled) return
      setState({
        holders: cached?.holders ?? null,
        computedAt: cached?.computed_at ?? null,
        loading: false,
      })
    }
    void load()
    return () => { cancelled = true }
  }, [])

  return state
}

export interface BlackCheckStatus {
  /** Single checks the contract holds right now. */
  checksHeld: number
  /** $BLKCHK minted so far, derived from what the contract holds. */
  mintedWei: bigint
  loading: boolean
}

export function useBlackCheckStatus(): BlackCheckStatus {
  const [state, setState] = useState<BlackCheckStatus>({
    checksHeld: 0,
    mintedWei: 0n,
    loading: true,
  })

  useEffect(() => {
    let cancelled = false
    async function load() {
      if (!hasSupabase() || !supabase) {
        if (!cancelled) setState(s => ({ ...s, loading: false }))
        return
      }
      const { data } = await supabase
        .from('all_checks')
        .select('token_id, checks_count')
        .ilike('owner', BLACK_CHECK)
        .eq('is_burned', false)

      if (cancelled) return
      const rows = (data ?? []) as { token_id: number; checks_count: number }[]
      const singles = rows.filter(r => r.checks_count === 1)
      setState({
        checksHeld: singles.length,
        // Each single check mints 1/64 of the supply. Derived from holdings
        // rather than read from the token, because exchange() moves both
        // together — a check leaving burns the units that minted it.
        mintedWei: BigInt(singles.length) * SINGLE_CHECK_UNITS,
        loading: false,
      })
    }
    void load()
    return () => { cancelled = true }
  }, [])

  return state
}

/** SVGs by token id, fetched in one query and cached across renders. */
const svgCache = new Map<number, string>()

export function useCheckSvgs(tokenIds: number[]): Map<number, string> {
  const [svgs, setSvgs] = useState<Map<number, string>>(() => new Map(svgCache))
  const key = tokenIds.join(',')

  useEffect(() => {
    let cancelled = false
    const missing = tokenIds.filter(id => !svgCache.has(id))
    if (missing.length === 0 || !hasSupabase() || !supabase) return

    async function load() {
      const { data } = await supabase!
        .from('all_checks')
        .select('token_id, svg')
        .in('token_id', missing)

      if (cancelled) return
      for (const row of (data ?? []) as { token_id: number; svg: string | null }[]) {
        if (row.svg) svgCache.set(row.token_id, row.svg)
      }
      setSvgs(new Map(svgCache))
    }
    void load()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  return svgs
}

/**
 * The live market, straight from the listings table.
 *
 * With this the mock's plan is the plan: same tokens, same prices, same tier
 * mix the production optimiser would pick. Falls back to the seeded market
 * when Supabase is not configured, so the app still runs offline.
 */
export async function fetchLiveListings(): Promise<Listing[] | null> {
  if (!hasSupabase() || !supabase) return null

  const { data, error } = await supabase
    .from('all_checks')
    .select('token_id, checks_count, eth_price, is_tokenstr')
    .eq('is_listed', true)
    .eq('is_burned', false)
    .not('eth_price', 'is', null)
    .order('eth_price', { ascending: true })
    .limit(400)

  if (error || !data) return null

  return (data as {
    token_id: number
    checks_count: number
    eth_price: number
    is_tokenstr: boolean
  }[]).map(r => ({
    tokenId: r.token_id,
    tier: r.checks_count as Tier,
    // eth_price is a float in the database; wei is exact. Round through gwei,
    // which is finer than any listing is priced and safely inside float range.
    priceWei: BigInt(Math.round(r.eth_price * 1e9)) * 1_000_000_000n,
    source: r.is_tokenstr ? 'tokenworks' : 'opensea',
    available: true,
  }))
}

/**
 * Keep the market and the basket the page is quoting from up to date.
 *
 * Order matters: listings first so the market is populated and re-quoting has
 * somewhere to go, then the stored basket on top as the plan the pool intends.
 *
 * This used to run once, at mount. sync-checkmath writes a new snapshot every
 * hour at :30, so a page left open showed a target that could be an hour stale
 * while the card underneath promised that the target moves — someone watching
 * a pool creep toward funding could be reading a number the market had already
 * left behind. It now refreshes on an interval and whenever the tab comes back
 * to the foreground, which is when someone is actually looking.
 *
 * Nothing is fetched while the tab is hidden: a background tab that polls for
 * hours is a cost with no reader.
 */
const MARKET_REFRESH_MS = 3 * 60 * 1000

export function useLiveMarketSync(): void {
  useEffect(() => {
    let cancelled = false
    // On chain the quote is a live number and a funding pool must be allowed
    // to restate it. In the mock it stays put; see applyOptimalBasket.
    const whileActive = isChainMode()

    async function sync() {
      if (document.hidden) return
      const [listings, basket] = await Promise.all([fetchLiveListings(), fetchOptimalBasket()])
      if (cancelled) return
      const store = await import('../mock/store')
      if (listings) store.applyLiveMarket(listings, { whileActive })
      if (basket) store.applyOptimalBasket(basket, { whileActive })
    }

    void sync()
    const timer = setInterval(() => { void sync() }, MARKET_REFRESH_MS)
    const onVisible = () => { if (!document.hidden) void sync() }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)

    return () => {
      cancelled = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
    }
  }, [])
}

/**
 * The basket production actually computed.
 *
 * `cheapestPlan` runs the same DP as sync-checkmath, but "the same algorithm
 * over listings fetched a moment apart" is not the same answer — prices move,
 * float-to-wei rounding differs, and a tie breaks either way. Since this bag
 * is what the pool will really sweep, the page should show the row the cron
 * wrote rather than a local re-derivation of it.
 *
 * The local DP still earns its place: it is what re-quotes when a listing is
 * sniped, which is exactly the case where the stored basket is stale.
 */
export interface RouteOption {
  plan: AcquisitionPlan
  listings: Listing[]
}

export interface OptimalBasket {
  /** Buy one outright, if a single is listed at all. */
  single: RouteOption | null
  /** Compose one from smaller pieces, if inventory can reach weight 64. */
  ladder: RouteOption | null
  /** The one production would take: whichever is cheaper. */
  cheaper: 'BuySingle' | 'CompositeLadder' | null
  computedAt: string
}

interface BasketItem {
  tokenId: number
  checksCount: number
  ethPrice: number
  tokenWorks?: boolean
}

interface SnapshotRow {
  computed_at: string
  cheapest_single_price: number | null
  cheapest_single_token_id: number | null
  cheapest_single_is_tokenworks: boolean | null
  optimal_combination_no_editions_cost: number | null
  optimal_combination_no_editions: { items: BasketItem[] } | null
}

/** eth_price is a float in Postgres; wei is exact. Round through gwei. */
const toWei = (eth: number): bigint => BigInt(Math.round(eth * 1e9)) * 1_000_000_000n

export async function fetchOptimalBasket(): Promise<OptimalBasket | null> {
  if (!hasSupabase() || !supabase) return null

  const { data } = await supabase
    .from('checkmath_snapshots')
    .select(
      'computed_at, cheapest_single_price, cheapest_single_token_id, cheapest_single_is_tokenworks, optimal_combination_no_editions_cost, optimal_combination_no_editions',
    )
    .order('computed_at', { ascending: false })
    .limit(1)
    .maybeSingle<SnapshotRow>()

  if (!data) return null

  const items = data.optimal_combination_no_editions?.items ?? []
  const combinationCost = data.optimal_combination_no_editions_cost
  const singlePrice = data.cheapest_single_price
  const singleId = data.cheapest_single_token_id

  // Both routes are built whether or not they win. Only one is what the pool
  // will do, but seeing the other is how you tell whether it is close.
  let single: RouteOption | null = null
  if (singlePrice !== null && singleId !== null) {
    const priceWei = toWei(singlePrice)
    single = {
      plan: {
        route: 'BuySingle',
        quoteWei: priceWei,
        bufferBps: BUFFER_BPS_SINGLE,
        items: [{ tier: 1, tokenIds: [singleId], subtotalWei: priceWei }],
        resultingUnits: SINGLE_CHECK_UNITS,
      },
      listings: [{
        tokenId: singleId,
        tier: 1,
        priceWei,
        source: data.cheapest_single_is_tokenworks ? 'tokenworks' : 'opensea',
        available: true,
      }],
    }
  }

  let ladder: RouteOption | null = null
  if (items.length > 0 && combinationCost !== null) {
    const byTier = new Map<Tier, BasketItem[]>()
    for (const item of items) {
      const tier = item.checksCount as Tier
      byTier.set(tier, [...(byTier.get(tier) ?? []), item])
    }
    ladder = {
      plan: {
        route: 'CompositeLadder',
        // Summed from the items rather than read from the cost column, so the
        // quote and the shopping list can never disagree.
        quoteWei: items.reduce((sum, i) => sum + toWei(i.ethPrice), 0n),
        bufferBps: BUFFER_BPS_COMPOSITE,
        items: [...byTier.entries()]
          .sort((a, b) => b[0] - a[0])
          .map(([tier, group]) => ({
            tier,
            tokenIds: group.map(i => i.tokenId).sort((a, b) => a - b),
            subtotalWei: group.reduce((sum, i) => sum + toWei(i.ethPrice), 0n),
          })),
        resultingUnits: SINGLE_CHECK_UNITS,
      },
      listings: items.map(i => ({
        tokenId: i.tokenId,
        tier: i.checksCount as Tier,
        priceWei: toWei(i.ethPrice),
        source: i.tokenWorks ? 'tokenworks' : 'opensea',
        available: true,
      })),
    }
  }

  if (!single && !ladder) return null

  // The DP deliberately excludes existing singles from its own pool, so the
  // caller takes the minimum itself — this is that comparison.
  const cheaper: OptimalBasket['cheaper'] =
    single && ladder
      ? single.plan.quoteWei <= ladder.plan.quoteWei ? 'BuySingle' : 'CompositeLadder'
      : single ? 'BuySingle' : 'CompositeLadder'

  return { single, ladder, cheaper, computedAt: data.computed_at }
}
