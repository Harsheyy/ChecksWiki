import { describe, expect, it } from 'vitest'
import { perm4, pickTuples } from '../backend/lib/tuples'

/** Deterministic stand-in for Math.random, so a failure reproduces. */
function seeded(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

function take<T>(gen: Generator<T>, count: number): T[] {
  const out: T[] = []
  for (const value of gen) {
    out.push(value)
    if (out.length >= count) break
  }
  return out
}

describe('pickTuples', () => {
  it('offers every ordering of a small space exactly once', () => {
    const tuples = [...pickTuples([1, 1, 1, 1, 1], 1000, seeded(1))]
    expect(tuples).toHaveLength(perm4(5))
    expect(new Set(tuples.map(t => t.join(','))).size).toBe(perm4(5))
  })

  it('never repeats an index inside an ordering, or an ordering', () => {
    const weights = Array.from({ length: 700 }, (_, i) => 1 + (i % 12))
    const tuples = take(pickTuples(weights, 20_000, seeded(2)), 20_000)
    expect(tuples).toHaveLength(20_000)
    for (const t of tuples) expect(new Set(t).size).toBe(4)
    expect(new Set(tuples.map(t => t.join(','))).size).toBe(20_000)
  })

  // The regression this exists for: a nested walk capped at 100k rows out of
  // 2.4e11 gave every row the same first token.
  it('spreads a large space across every slot', () => {
    const weights = Array.from({ length: 700 }, () => 1)
    const tuples = take(pickTuples(weights, 20_000, seeded(3)), 20_000)
    for (const slot of [0, 1, 2, 3]) {
      expect(new Set(tuples.map(t => t[slot])).size).toBeGreaterThan(650)
    }
  })

  it('draws heavier tokens more often without drawing only them', () => {
    const weights = Array.from({ length: 200 }, (_, i) => (i < 20 ? 17 : 1))
    const tuples = take(pickTuples(weights, 10_000, seeded(4)), 10_000)
    const firstSlotHeavy = tuples.filter(t => t[0] < 20).length
    // 20 tokens at 17 against 180 at 1 is 340/520 of the weight.
    expect(firstSlotHeavy / tuples.length).toBeGreaterThan(0.55)
    expect(firstSlotHeavy / tuples.length).toBeLessThan(0.75)
    expect(new Set(tuples.map(t => t[0])).size).toBeGreaterThan(150)
  })

  it('yields nothing for fewer than four tokens', () => {
    expect([...pickTuples([1, 1, 1], 10)]).toHaveLength(0)
  })
})
