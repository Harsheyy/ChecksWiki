import {
  buildCombinationPools,
  computeOptimalCombination,
  type TieredToken,
} from '../../../../supabase/functions/sync-checkmath/combination'
import { BUFFER_BPS_COMPOSITE, BUFFER_BPS_SINGLE, SINGLE_CHECK_UNITS } from './constants'
import type { AcquisitionItem, AcquisitionPlan, Tier } from './types'

/**
 * The mock's market, and the seam that makes listing staleness demonstrable.
 *
 * Without a market the "verify the listings, then sweep, else re-quote"
 * behaviour is a button that fakes itself — there is nothing for a listing to
 * go stale *against*. `available` is what the DevStrip's "snipe a listing"
 * control flips, and what the pre-sweep verification reads.
 */
export interface Listing {
  tokenId: number
  tier: Tier
  priceWei: bigint
  source: 'opensea' | 'tokenworks'
  /** false = sniped since the last quote. Never a candidate. */
  available: boolean
}

export interface Market {
  listings: Listing[]
  fetchedAt: number
}

/**
 * The DP is imported from the production edge function rather than
 * reimplemented here.
 *
 * The spec asked this module to mirror sync-checkmath's algorithm exactly.
 * Two implementations of the same bounded-knapsack cannot be kept exactly in
 * agreement by intention alone, and the mock's whole job is to predict what
 * the real pool will do — so it runs the same code. `combination.ts` is pure
 * and has no Deno or network dependencies precisely so it can be shared.
 *
 * The one adaptation: that module prices in floats (it reads ETH-denominated
 * numbers out of Postgres), while everything here is wei. Wei exceeds float
 * precision — 0.25 ETH is 2.5e17, well past 2^53 — so selection runs in
 * **gwei**, where even a 64-item bag stays under 1e11 and every comparison is
 * exact. The quote is then recomputed by summing the original bigints, so no
 * displayed or charged figure is ever a float round-trip.
 */
const WEI_PER_GWEI = 1_000_000_000n

/** Cheapest path to one single check, or null if the market cannot reach one. */
export function cheapestPlan(market: Market): AcquisitionPlan | null {
  const available = market.listings.filter(l => l.available)
  const byTokenId = new Map(available.map(l => [l.tokenId, l]))

  // ── Build one: the combination DP over tiers 80..4 ─────────────────────────
  // Editions are excluded by construction — the mock has no Editions listings,
  // and this is the executable variant by definition (spec 1). OpenSea and
  // Token Works listings pool together: both are ordinary Checks VV tokens
  // that composite normally.
  const tokens: TieredToken[] = available
    .filter(l => l.tier !== 1)
    .map(l => ({
      tokenId: l.tokenId,
      checksCount: l.tier,
      ethPrice: Number(l.priceWei / WEI_PER_GWEI),
      collection: 'checks-vv' as const,
      ...(l.source === 'tokenworks' ? { tokenWorks: true as const } : {}),
    }))

  const { noEditions } = buildCombinationPools(tokens, [])
  const combination = computeOptimalCombination(noEditions)

  // ── Buy one: the cheapest single ──────────────────────────────────────────
  const singles = available.filter(l => l.tier === 1).sort((a, b) => cmp(a.priceWei, b.priceWei))
  const cheapestSingle = singles[0] ?? null

  // ── Whichever is cheaper ──────────────────────────────────────────────────
  // The DP deliberately excludes tier-1 tokens from its own pool (spec 1), so
  // "buy vs build" stays a real comparison and the caller takes the minimum
  // itself. That is this line.
  const combinationWei =
    combination.totalCost === null
      ? null
      : sumWei(combination.items.map(i => priceOf(byTokenId, i.tokenId)))

  if (combinationWei === null && cheapestSingle === null) return null

  const buildWins =
    combinationWei !== null && (cheapestSingle === null || combinationWei < cheapestSingle.priceWei)

  if (!buildWins && cheapestSingle) {
    return {
      route: 'BuySingle',
      quoteWei: cheapestSingle.priceWei,
      bufferBps: BUFFER_BPS_SINGLE,
      items: [{ tier: 1, tokenIds: [cheapestSingle.tokenId], subtotalWei: cheapestSingle.priceWei }],
      resultingUnits: SINGLE_CHECK_UNITS,
    }
  }

  return {
    route: 'CompositeLadder',
    quoteWei: combinationWei!,
    bufferBps: BUFFER_BPS_COMPOSITE,
    items: groupIntoItems(combination.items.map(i => byTokenId.get(i.tokenId)!)),
    resultingUnits: SINGLE_CHECK_UNITS,
  }
}

/**
 * Whether every listing a plan names is still available at or below its quoted
 * price. This is the pre-sweep check: a plan that fails it must be re-quoted
 * rather than executed, and the pool stays Active.
 */
export function planIsFillable(plan: AcquisitionPlan, market: Market): boolean {
  const byTokenId = new Map(market.listings.map(l => [l.tokenId, l]))
  return plan.items.every(item => {
    // Per-token price isn't carried on the item, only the tier subtotal, so
    // the check is "still available, and the tier's cost has not risen".
    const listings = item.tokenIds.map(id => byTokenId.get(id))
    if (listings.some(l => !l || !l.available)) return false
    return sumWei(listings.map(l => l!.priceWei)) <= item.subtotalWei
  })
}

/** Group selected listings into one AcquisitionItem per tier, ids ascending. */
function groupIntoItems(listings: Listing[]): AcquisitionItem[] {
  const byTier = new Map<Tier, Listing[]>()
  for (const l of listings) {
    const list = byTier.get(l.tier) ?? []
    list.push(l)
    byTier.set(l.tier, list)
  }
  return [...byTier.entries()]
    .sort((a, b) => b[0] - a[0]) // 80 first: ladder order, so the UI reads bottom-up
    .map(([tier, ls]) => ({
      tier,
      tokenIds: ls.map(l => l.tokenId).sort((a, b) => a - b),
      subtotalWei: sumWei(ls.map(l => l.priceWei)),
    }))
}

function priceOf(byTokenId: Map<number, Listing>, tokenId: number): bigint {
  const listing = byTokenId.get(tokenId)
  if (!listing) throw new Error(`Plan names token ${tokenId}, which is not listed`)
  return listing.priceWei
}

function sumWei(values: bigint[]): bigint {
  return values.reduce((sum, v) => sum + v, 0n)
}

function cmp(a: bigint, b: bigint): number {
  return a < b ? -1 : a > b ? 1 : 0
}
