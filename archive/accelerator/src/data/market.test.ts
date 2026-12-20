import { describe, expect, it } from 'vitest'
import { cheapestPlan, planIsFillable, type Listing, type Market } from './market'
import {
  BUFFER_BPS_COMPOSITE,
  BUFFER_BPS_SINGLE,
  TARGET_WEIGHT,
  WEIGHT_BY_TIER,
} from './constants'
import type { Tier } from './types'

const ETH = 10n ** 18n
const eth = (whole: number, hundredths = 0) => (BigInt(whole) * 100n + BigInt(hundredths)) * (ETH / 100n)

let nextId = 1
function listing(tier: Tier, priceWei: bigint, over: Partial<Listing> = {}): Listing {
  return { tokenId: nextId++, tier, priceWei, source: 'opensea', available: true, ...over }
}
function many(tier: Tier, priceWei: bigint, n: number, over: Partial<Listing> = {}): Listing[] {
  return Array.from({ length: n }, () => listing(tier, priceWei, over))
}
const market = (listings: Listing[]): Market => ({ listings, fetchedAt: 0 })

const planWeight = (plan: NonNullable<ReturnType<typeof cheapestPlan>>) =>
  plan.items.reduce((sum, item) => sum + item.tokenIds.length * WEIGHT_BY_TIER[item.tier], 0)

describe('cheapestPlan', () => {
  it('returns null when nothing can reach a single check', () => {
    expect(cheapestPlan(market(many(80, eth(0, 10), 10)))).toBeNull()
  })

  it('produces a bag of exactly weight 64', () => {
    const plan = cheapestPlan(market([...many(80, eth(0, 25), 64), ...many(4, eth(9), 2)]))!
    expect(planWeight(plan)).toBe(TARGET_WEIGHT)
  })

  it('quotes the exact sum of the listings it names, in wei', () => {
    // The DP selects in gwei to stay inside float precision; the quote must be
    // recomputed from the bigints, so odd wei values survive intact.
    const odd = eth(0, 25) + 7n
    const plan = cheapestPlan(market(many(80, odd, 64)))!
    expect(plan.quoteWei).toBe(odd * 64n)
    expect(plan.items.reduce((s, i) => s + i.subtotalWei, 0n)).toBe(plan.quoteWei)
  })

  it('derives BuySingle with a 3% buffer when a single is cheapest', () => {
    const plan = cheapestPlan(
      market([...many(80, eth(1), 64), listing(1, eth(5))]),
    )!
    expect(plan.route).toBe('BuySingle')
    expect(plan.bufferBps).toBe(BUFFER_BPS_SINGLE)
    expect(plan.items).toEqual([expect.objectContaining({ tier: 1 })])
  })

  it('derives CompositeLadder with a 10% buffer when building is cheapest', () => {
    const plan = cheapestPlan(
      market([...many(80, eth(0, 10), 64), listing(1, eth(50))]),
    )!
    expect(plan.route).toBe('CompositeLadder')
    expect(plan.bufferBps).toBe(BUFFER_BPS_COMPOSITE)
    expect(plan.quoteWei).toBe(eth(0, 10) * 64n)
  })

  it('never selects an unavailable listing', () => {
    // The 64 cheap 80s are sniped; only the expensive ones remain.
    const sniped = many(80, eth(0, 10), 64, { available: false })
    const rest = many(80, eth(1), 64)
    const plan = cheapestPlan(market([...sniped, ...rest]))!
    const chosen = new Set(plan.items.flatMap(i => i.tokenIds))
    for (const l of sniped) expect(chosen.has(l.tokenId)).toBe(false)
    expect(plan.quoteWei).toBe(eth(1) * 64n)
  })

  it('pools Token Works listings alongside OpenSea ones', () => {
    const tw = many(80, eth(0, 10), 64, { source: 'tokenworks' })
    const os = many(80, eth(1), 64)
    const plan = cheapestPlan(market([...os, ...tw]))!
    const chosen = new Set(plan.items.flatMap(i => i.tokenIds))
    // Cheaper is cheaper regardless of venue — the whole point of spec 1.
    for (const l of tw) expect(chosen.has(l.tokenId)).toBe(true)
  })

  it('mixes tiers when that is cheaper than a flat bag', () => {
    // One tier-4 (weight 32) at 1 ETH beats 32 × 80s at 0.5 ETH each.
    const plan = cheapestPlan(
      market([...many(80, eth(0, 50), 64), listing(4, eth(1)), listing(4, eth(1))]),
    )!
    expect(planWeight(plan)).toBe(TARGET_WEIGHT)
    expect(plan.quoteWei).toBe(eth(2))
    expect(plan.items.map(i => i.tier)).toEqual([4])
  })

  it('orders items 80-first and ids ascending', () => {
    const plan = cheapestPlan(
      market([...many(80, eth(0, 10), 32), listing(4, eth(1)), ...many(40, eth(0, 30), 8)]),
    )!
    const tiers = plan.items.map(i => i.tier)
    expect([...tiers]).toEqual([...tiers].sort((a, b) => b - a))
    for (const item of plan.items) {
      expect(item.tokenIds).toEqual([...item.tokenIds].sort((a, b) => a - b))
    }
  })
})

describe('planIsFillable', () => {
  it('accepts a plan whose listings are untouched', () => {
    const listings = many(80, eth(0, 25), 64)
    const m = market(listings)
    expect(planIsFillable(cheapestPlan(m)!, m)).toBe(true)
  })

  it('rejects a plan whose listing was sniped', () => {
    const listings = many(80, eth(0, 25), 64)
    const m = market(listings)
    const plan = cheapestPlan(m)!
    const sniped = market(
      listings.map(l => (l.tokenId === plan.items[0].tokenIds[0] ? { ...l, available: false } : l)),
    )
    expect(planIsFillable(plan, sniped)).toBe(false)
  })

  it('rejects a plan whose listing was repriced upward', () => {
    const listings = many(80, eth(0, 25), 64)
    const m = market(listings)
    const plan = cheapestPlan(m)!
    const raised = market(
      listings.map(l =>
        l.tokenId === plan.items[0].tokenIds[0] ? { ...l, priceWei: l.priceWei * 2n } : l,
      ),
    )
    expect(planIsFillable(plan, raised)).toBe(false)
  })

  it('accepts a plan whose listing got cheaper', () => {
    // A price falling is not a reason to defer the sweep.
    const listings = many(80, eth(0, 25), 64)
    const m = market(listings)
    const plan = cheapestPlan(m)!
    const cheaper = market(
      listings.map(l =>
        l.tokenId === plan.items[0].tokenIds[0] ? { ...l, priceWei: l.priceWei / 2n } : l,
      ),
    )
    expect(planIsFillable(plan, cheaper)).toBe(true)
  })
})
