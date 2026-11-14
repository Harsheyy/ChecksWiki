import { describe, expect, it } from 'vitest'
import { computeWalletPath, type ListedCheck, type OwnedCheck } from '../packages/shared/src/walletPath'
import { computeOptimalCombination, WEIGHT_BY_CHECKS_COUNT } from '../supabase/functions/sync-checkmath/combination'

let nextId = 1000
const listed = (checksCount: number, ethPrice: number, n = 1): ListedCheck[] =>
  Array.from({ length: n }, () => ({ tokenId: nextId++, checksCount, ethPrice }))
const owned = (checksCount: number, tokenId = nextId++): OwnedCheck => ({ tokenId, checksCount })
const units = (items: { checksCount: number }[]) =>
  items.reduce((s, i) => s + WEIGHT_BY_CHECKS_COUNT[i.checksCount], 0)

describe('computeOptimalCombination target', () => {
  it('fills a custom target exactly', () => {
    const pool = new Map([[80, listed(80, 0.1, 10).map(t => ({ ...t, collection: 'checks-vv' as const }))]])
    const r = computeOptimalCombination(pool, 6)
    expect(r.items).toHaveLength(6)
    expect(r.totalCost).toBeCloseTo(0.6)
  })
})

describe('computeWalletPath', () => {
  it('empty wallet needs a whole single', () => {
    const p = computeWalletPath([], listed(80, 0.1, 64))
    expect(p.gapUnits).toBe(64)
    expect(p.ownedUnits).toBe(0)
    expect(p.cheapest?.totalCost).toBeCloseTo(6.4)
  })

  it('partial wallet fills only the gap', () => {
    const p = computeWalletPath([owned(20), owned(40)], [...listed(80, 0.1, 64), ...listed(4, 2, 2)])
    expect(p.ownedUnits).toBe(6)
    expect(p.remainderUnits).toBe(6)
    expect(p.gapUnits).toBe(58)
    expect(units(p.cheapest!.items)).toBe(58)
  })

  it('exact multiple: composable now, no gap', () => {
    const p = computeWalletPath([owned(4), owned(4)], listed(80, 0.1, 64))
    expect(p.composableSingles).toBe(1)
    expect(p.remainderUnits).toBe(0)
    expect(p.gapUnits).toBe(0)
    expect(p.cheapest).toBeNull()
  })

  it('singles are counted separately', () => {
    const p = computeWalletPath([owned(1), owned(80)], listed(80, 0.1, 64))
    expect(p.singlesOwned).toBe(1)
    expect(p.ownedUnits).toBe(65)
    expect(p.gapUnits).toBe(63)
  })

  it('excludes owned tokens from the buy list', () => {
    const cheap = listed(80, 0.01)[0]
    const p = computeWalletPath([owned(80, cheap.tokenId)], [cheap, ...listed(80, 0.1, 64)])
    expect(p.cheapest!.items.map(i => i.tokenId)).not.toContain(cheap.tokenId)
    expect(p.gapUnits).toBe(63)
  })

  it('never buys a listed single', () => {
    const p = computeWalletPath([], [...listed(1, 0.01), ...listed(80, 0.1, 64)])
    expect(p.cheapest!.items.every(i => i.checksCount !== 1)).toBe(true)
  })

  it('infeasible gap returns null cheapest', () => {
    const p = computeWalletPath([owned(80)], listed(80, 0.1, 10))
    expect(p.gapUnits).toBe(63)
    expect(p.cheapest).toBeNull()
  })

  it('keeps the tokenWorks flag on chosen items', () => {
    const tw = { tokenId: 9, checksCount: 4, ethPrice: 0.5, tokenWorks: true }
    const p = computeWalletPath([owned(4)], [tw, ...listed(80, 0.1, 64)])
    expect(p.cheapest!.items.find(i => i.tokenId === 9)?.tokenWorks).toBe(true)
  })
})

describe('review fixes', () => {
  it('a token listed twice (paging overlap) is never bought twice', () => {
    const dup = { tokenId: 777, checksCount: 4, ethPrice: 0.01 }
    const p = computeWalletPath([], [dup, dup, ...listed(80, 0.5, 64)])
    const ids = p.cheapest!.items.map(i => i.tokenId)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('remainderTokens', () => {
  it('names the owned tokens that make up the leftover units', () => {
    // 64 + 6 units: one single's worth merges away, the 20-check and 40-check are the leftover
    const p = computeWalletPath([owned(4, 1), owned(4, 2), owned(20, 3), owned(40, 4)], listed(80, 0.1, 64))
    expect(p.remainderUnits).toBe(6)
    expect(p.remainderTokens.map(t => t.tokenId).sort()).toEqual([3, 4])
  })
  it('is empty when the pieces divide exactly', () => {
    expect(computeWalletPath([owned(4), owned(4)], []).remainderTokens).toEqual([])
  })
})
