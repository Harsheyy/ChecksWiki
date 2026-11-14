import { describe, expect, it } from 'vitest'
import { buildBracket } from '../apps/checkmath/src/bracket'

const p = (weight: number, id: number, kind: 'tier' | 'owned' | 'buy' = 'tier') => ({ key: `w${weight}`, weight, kind, tokenId: id })

describe('buildBracket', () => {
  it('merges four 16-unit pieces into two 32s and then the single', () => {
    const b = buildBracket([p(16, 1), p(16, 2), p(16, 3), p(16, 4)])!
    expect(b.leaves).toHaveLength(4)
    expect(b.merges.filter(m => m.weight === 32)).toHaveLength(2)
    expect(b.root.weight).toBe(64)
  })
  it('places each leaf in the column of its own weight (80-check = 0 … single = 6)', () => {
    const b = buildBracket([p(32, 1), p(16, 2), p(8, 3), p(4, 4), p(2, 5), p(1, 6), p(1, 7)])!
    expect(Object.fromEntries(b.leaves.map(l => [l.tokenId, l.level]))).toEqual({ 1: 5, 2: 4, 3: 3, 4: 2, 5: 1, 6: 0, 7: 0 })
  })
  it('puts every merge at the mean height of its two inputs', () => {
    const b = buildBracket([p(32, 1), p(16, 2), p(16, 3)])!
    for (const m of b.merges) expect(m.y).toBeCloseTo((m.a.y + m.b.y) / 2)
  })
  it('returns null unless the pieces add up to exactly 64', () => {
    expect(buildBracket([p(32, 1), p(16, 2)])).toBeNull()
  })
  it('gives leaves distinct, ordered rows', () => {
    const b = buildBracket([p(32, 1), p(16, 2), p(16, 3)])!
    expect(b.leaves.map(l => l.y)).toEqual([0, 1, 2])
  })
})
