import { describe, expect, it } from 'vitest'
import { composeSteps, finalTokenId, mergeCount } from './compose'
import { LADDER_TIERS, TARGET_WEIGHT, WEIGHT_BY_TIER } from './constants'
import type { AcquisitionItem, Tier } from './types'

// ── Fixtures ─────────────────────────────────────────────────────────────────

/** Deterministic PRNG (mulberry32) — a property failure must be reproducible. */
function rng(seed: number) {
  let s = seed
  return () => {
    s |= 0
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * A random bag whose tier weights sum to exactly 64 — the only shape the
 * ladder accepts, and the shape cheapestPlan always produces.
 */
function randomBag(rand: () => number, idSpace = 100_000): AcquisitionItem[] {
  const tiers: Tier[] = []
  let remaining = TARGET_WEIGHT
  while (remaining > 0) {
    const usable = LADDER_TIERS.filter(t => WEIGHT_BY_TIER[t] <= remaining)
    const tier = usable[Math.floor(rand() * usable.length)] as Tier
    tiers.push(tier)
    remaining -= WEIGHT_BY_TIER[tier]
  }

  const ids = new Set<number>()
  while (ids.size < tiers.length) ids.add(1 + Math.floor(rand() * idSpace))
  const idList = [...ids]

  const byTier = new Map<Tier, number[]>()
  tiers.forEach((tier, i) => {
    const list = byTier.get(tier) ?? []
    list.push(idList[i])
    byTier.set(tier, list)
  })

  return [...byTier.entries()].map(([tier, tokenIds]) => ({
    tier,
    tokenIds,
    subtotalWei: BigInt(tokenIds.length) * 10n ** 17n,
  }))
}

const bagTokenIds = (items: AcquisitionItem[]) => items.flatMap(i => i.tokenIds)

/** Tier each bought token starts at, for the same-tier assertion. */
function tierByTokenId(items: AcquisitionItem[]): Map<number, Tier> {
  const map = new Map<number, Tier>()
  for (const item of items) for (const id of item.tokenIds) map.set(id, item.tier)
  return map
}

// ── The worked example from the spec ─────────────────────────────────────────

describe('worked example', () => {
  // 40 × tier-80, 4 × tier-40, 2 × tier-20, 1 × tier-10 = 40 + 8 + 8 + 8 = 64
  const bag: AcquisitionItem[] = [
    { tier: 80, tokenIds: range(1000, 40), subtotalWei: 1n },
    { tier: 40, tokenIds: range(2000, 4), subtotalWei: 1n },
    { tier: 20, tokenIds: range(3000, 2), subtotalWei: 1n },
    { tier: 10, tokenIds: range(4000, 1), subtotalWei: 1n },
  ]

  it('merges the counts the spec predicts, rung by rung', () => {
    const steps = composeSteps(bag)
    expect(steps.map(s => [s.fromTier, s.pairs.length])).toEqual([
      [80, 20],
      [40, 12],
      [20, 7],
      [10, 4],
      [5, 2],
      [4, 1],
    ])
    expect(mergeCount(steps)).toBe(46)
    expect(bagTokenIds(bag)).toHaveLength(47)
    // The invariant: one merge per token bought, less the one that survives.
    expect(mergeCount(steps)).toBe(bagTokenIds(bag).length - 1)
  })

  it('carries survivors into the next rung rather than stranding purchases', () => {
    const steps = composeSteps(bag)
    // Rung 40 sees 4 bought + 20 carried = 24 tokens → 12 pairs. A naive
    // implementation that dropped the bought 40s would emit 10 and still
    // terminate in one token, which is why this is asserted explicitly.
    const rung40 = steps.find(s => s.fromTier === 40)!
    const ids = rung40.pairs.flat()
    expect(ids).toHaveLength(24)
    expect(ids.filter(id => id >= 2000 && id < 3000)).toHaveLength(4)
  })
})

function range(start: number, n: number): number[] {
  return Array.from({ length: n }, (_, i) => start + i)
}

// ── Properties over random bags ──────────────────────────────────────────────

describe('ladder properties', () => {
  const bags = Array.from({ length: 200 }, (_, i) => randomBag(rng(0x5eed + i)))

  it('consumes every bought token and terminates in exactly one', () => {
    for (const bag of bags) {
      const steps = composeSteps(bag)
      const ids = bagTokenIds(bag)
      const burned = steps.flatMap(s => s.pairs.map(([, burn]) => burn))
      expect(mergeCount(steps)).toBe(ids.length - 1)
      expect(burned).toHaveLength(ids.length - 1)
      // Every burn id is a real token, burned exactly once.
      expect(new Set(burned).size).toBe(burned.length)
      for (const id of burned) expect(ids).toContain(id)
    }
  })

  it('never pairs across tiers', () => {
    // The chain enforces this with a revert (_tokenOperation, checks.sol:417),
    // so it must hold here first. Mixed bags are essential: an all-80s bag
    // could never catch a cross-tier bug.
    for (const bag of bags) {
      const currentTier = new Map(tierByTokenId(bag))
      for (const step of composeSteps(bag)) {
        for (const [keep, burn] of step.pairs) {
          expect(currentTier.get(keep)).toBe(step.fromTier)
          expect(currentTier.get(burn)).toBe(step.fromTier)
          currentTier.set(keep, step.toTier)
          currentTier.delete(burn)
        }
      }
    }
  })

  it('emits rungs in strict ladder order, each tier at most once', () => {
    for (const bag of bags) {
      const emitted = composeSteps(bag).map(s => s.fromTier)
      const expectedOrder = LADDER_TIERS.filter(t => emitted.includes(t))
      expect(emitted).toEqual([...expectedOrder])
      expect(new Set(emitted).size).toBe(emitted.length)
    }
  })

  it('lets the lowest token id survive, never burning it', () => {
    for (const bag of bags) {
      const ids = bagTokenIds(bag)
      const lowest = Math.min(...ids)
      const steps = composeSteps(bag)
      const burned = steps.flatMap(s => s.pairs.map(([, burn]) => burn))

      expect(finalTokenId(bag)).toBe(lowest)
      expect(burned).not.toContain(lowest)
      // And it is a token that was actually bought, not a synthesised id.
      expect(ids).toContain(finalTokenId(bag))
    }
  })

  it('is invariant to input ordering', () => {
    // The contract sorts each rung, so a shuffled bag must yield a
    // byte-identical plan — otherwise the prediction shown in the UI depends
    // on an ordering the chain will not honour.
    const rand = rng(0xc0ffee)
    for (const bag of bags.slice(0, 50)) {
      const shuffled = bag
        .map(item => ({ ...item, tokenIds: shuffle(item.tokenIds, rand) }))
        .sort(() => rand() - 0.5)
      expect(composeSteps(shuffled)).toEqual(composeSteps(bag))
    }
  })
})

function shuffle<T>(items: T[], rand: () => number): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

describe('malformed bags', () => {
  it('refuses a bag that does not sum to weight 64', () => {
    // Three 80s: weight 3. Rung 80 has an odd pool, so a token would be
    // stranded and the ladder could never reach a single check.
    const bag: AcquisitionItem[] = [{ tier: 80, tokenIds: [1, 2, 3], subtotalWei: 1n }]
    expect(() => composeSteps(bag)).toThrow(/weight 64/)
  })

  it('has no final token for an empty bag', () => {
    expect(() => finalTokenId([])).toThrow()
  })
})
