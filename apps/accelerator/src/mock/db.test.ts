import { describe, expect, it } from 'vitest'
import { decode, encode } from './db'
import { seedMarket, seedPools } from './seed'
import type { StoreState } from './store'

/**
 * JSON has no bigint, and every price, balance and mint figure in this app is
 * one. A lossy round-trip here would not crash — it would quietly turn wei
 * into strings and pay someone the wrong amount, which is exactly the class of
 * bug worth a test.
 */
const sample = (): Omit<StoreState, 'account'> => ({
  pools: seedPools(),
  market: seedMarket(),
  nowSeconds: 1_786_017_600,
  blockedPoolId: null,
  quotedPlan: null,
  routeOptions: { single: null, ladder: null },
  marketIsLive: false,
  totalSupplyWei: 46_386_718_750_000_000n,
})

describe('shared-state encoding', () => {
  it('round-trips the whole store without losing a bigint', () => {
    const before = sample()
    const after = decode(encode(before))
    expect(after).toEqual(before)
  })

  it('keeps bigints as bigints, not strings that look like numbers', () => {
    const after = decode(encode(sample()))
    expect(typeof after.totalSupplyWei).toBe('bigint')
    expect(typeof after.pools[0].totalDepositedWei).toBe('bigint')
    expect(typeof after.pools[0].holders[0].depositedWei).toBe('bigint')
    expect(typeof after.market.listings[0].priceWei).toBe('bigint')
  })

  it('survives values past Number.MAX_SAFE_INTEGER', () => {
    // 100 ETH in wei is ~1e20, eleven thousand times past what a float can
    // hold exactly. This is the case a naive JSON.parse would silently mangle.
    const huge = 100_000_000_000_000_000_000n
    const state = sample()
    state.pools[0].totalDepositedWei = huge
    expect(decode(encode(state)).pools[0].totalDepositedWei).toBe(huge)
  })

  it('leaves ordinary strings alone', () => {
    const state = sample()
    const ens = state.pools[0].holders[0].ens
    expect(decode(encode(state)).pools[0].holders[0].ens).toBe(ens)
  })
})
