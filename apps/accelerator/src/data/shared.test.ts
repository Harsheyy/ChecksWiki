import { describe, expect, it } from 'vitest'
import {
  BASE_SWEEP_GAS,
  COLD_TOUCH_GAS,
  FILL_GAS,
  MERGE_BASE_GAS,
  MIXED_TIER_MARGIN_BPS,
  sweepGasConservative,
} from './gas'
import {
  BUFFER_BPS_COMPOSITE,
  BUFFER_BPS_SINGLE,
  estimateSweepGas,
  planFromSnapshot,
  toWei,
  type Snapshot,
} from '../../../../supabase/functions/_shared/plan'
import { BUFFER_BPS_COMPOSITE as UI_COMPOSITE, BUFFER_BPS_SINGLE as UI_SINGLE } from './constants'

const ETH = 1_000_000_000_000_000_000n

/**
 * The edge functions cannot import from `src/`, so the sweep bot carries its
 * own copy of the gas curve and the route buffers. Copies drift. This file is
 * what makes drift fail a test rather than quietly mis-price a sweep or
 * mis-state a funding target — the same job math.test.ts does between the
 * TypeScript mirror and the contract.
 */
describe('the bot agrees with the frontend', () => {
  it('uses the same gas coefficients', () => {
    // Re-derived rather than compared constant by constant: what matters is
    // that both produce the same number, not that they spell it the same way.
    for (const [tokens, fills] of [[1, 1], [8, 8], [44, 44], [64, 64]] as const) {
      expect(estimateSweepGas(tokens, fills)).toBe(sweepGasConservative(tokens, fills))
    }
  })

  it('applies the same mixed-tier margin', () => {
    const raw = BASE_SWEEP_GAS + FILL_GAS + 0n // one fill, no merges
    expect(estimateSweepGas(1, 1)).toBe((raw * (10_000n + BigInt(MIXED_TIER_MARGIN_BPS))) / 10_000n)
  })

  it('uses the same route buffers the UI quotes', () => {
    expect(Number(BUFFER_BPS_COMPOSITE)).toBe(UI_COMPOSITE)
    expect(Number(BUFFER_BPS_SINGLE)).toBe(UI_SINGLE)
  })

  it('shares the merge curve, not just the totals', () => {
    // 64 tokens: 64 cold touches and 63 merges.
    const merges = 64n * COLD_TOUCH_GAS + 63n * MERGE_BASE_GAS
    const expected = ((BASE_SWEEP_GAS + 64n * FILL_GAS + merges) * 11_000n) / 10_000n
    expect(estimateSweepGas(64, 64)).toBe(expected)
  })
})

/**
 * `planFromSnapshot` decides whether a pool is funded. The bot acts on it and
 * the indexer records it, so a mistake here is either a sweep that never fires
 * or a history page disagreeing with the bot about what the target was.
 */
describe('planFromSnapshot', () => {
  const snap = (over: Partial<Snapshot>): Snapshot => ({
    cheapest_single_price: null,
    cheapest_single_token_id: null,
    optimal_combination_no_editions_cost: null,
    optimal_combination_no_editions: null,
    ...over,
  })

  it('buys a single when that is cheaper, and budgets 3%', () => {
    const p = planFromSnapshot(snap({
      cheapest_single_price: 7.42,
      cheapest_single_token_id: 256,
      optimal_combination_no_editions_cost: 15.38,
      optimal_combination_no_editions: { items: [{ tokenId: 1 }, { tokenId: 2 }] },
    }))
    expect(p?.route).toBe('BuySingle')
    expect(p?.tokenIds).toEqual([256])
    expect(p?.goalWei).toBe((toWei(7.42)! * 10_300n) / 10_000n)
  })

  it('builds a ladder when that is cheaper, and budgets 10%', () => {
    const p = planFromSnapshot(snap({
      cheapest_single_price: 20,
      cheapest_single_token_id: 256,
      optimal_combination_no_editions_cost: 15.38,
      optimal_combination_no_editions: { items: [{ tokenId: 1 }, { tokenId: 2 }] },
    }))
    expect(p?.route).toBe('CompositeLadder')
    expect(p?.tokenIds).toEqual([1, 2])
    expect(p?.goalWei).toBe((toWei(15.38)! * 11_000n) / 10_000n)
  })

  it('falls back to whichever route actually has a quote', () => {
    expect(planFromSnapshot(snap({ cheapest_single_price: 9.5, cheapest_single_token_id: 7 }))?.route)
      .toBe('BuySingle')
    expect(planFromSnapshot(snap({
      optimal_combination_no_editions_cost: 9.5,
      optimal_combination_no_editions: { items: [{ tokenId: 1 }] },
    }))?.route).toBe('CompositeLadder')
  })

  /**
   * A plan with no tokens would have the bot call execute with an empty bag,
   * which reverts — but worse, it would have the indexer record a target the
   * pool could "reach" while there was nothing to buy.
   */
  it('refuses a quote with nothing to buy behind it', () => {
    expect(planFromSnapshot(snap({
      optimal_combination_no_editions_cost: 9.5,
      optimal_combination_no_editions: { items: [] },
    }))).toBeNull()
    expect(planFromSnapshot(snap({ cheapest_single_price: 9.5 }))).toBeNull() // no token id
    expect(planFromSnapshot(snap({}))).toBeNull()
    expect(planFromSnapshot(null)).toBeNull()
  })

  it('never reaches a target of zero, which everything would clear', () => {
    const p = planFromSnapshot(snap({ cheapest_single_price: 7.42, cheapest_single_token_id: 1 }))
    expect(p!.goalWei).toBeGreaterThan(7n * ETH)
  })
})
