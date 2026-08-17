import { describe, expect, it } from 'vitest'
import {
  buildCombinationPools,
  computeOptimalCombination,
  COMBINATION_TIERS,
  TARGET,
  WEIGHT_BY_CHECKS_COUNT,
  type CombinationItem,
  type PricedToken,
  type TieredToken,
} from '../supabase/functions/sync-checkmath/combination'

// ── Fixture helpers ──────────────────────────────────────────────────────────

let nextId = 1
const check = (checksCount: number, ethPrice: number): TieredToken => ({
  tokenId: nextId++,
  checksCount,
  ethPrice,
  collection: 'checks-vv',
})
const edition = (ethPrice: number): PricedToken => ({
  tokenId: nextId++,
  ethPrice,
  collection: 'editions',
})
/** n tokens at one tier, all the same price. */
const checks = (checksCount: number, ethPrice: number, n: number) =>
  Array.from({ length: n }, () => check(checksCount, ethPrice))

function bothVariants(checksTokens: TieredToken[], editionsTokens: PricedToken[] = []) {
  const pools = buildCombinationPools(checksTokens, editionsTokens)
  return {
    withEditions: computeOptimalCombination(pools.withEditions),
    noEditions: computeOptimalCombination(pools.noEditions),
  }
}

const weightSum = (items: CombinationItem[]) =>
  items.reduce((sum, item) => sum + WEIGHT_BY_CHECKS_COUNT[item.checksCount], 0)

/** The cheapest reachable inventory: 64 tokens at weight 1. */
const SIXTY_FOUR_EIGHTIES = () => checks(80, 0.1, 64)

// ── Token Works inclusion ────────────────────────────────────────────────────
//
// Token Works tokens reach the DP as ordinary collection:'checks-vv' rows —
// the edge function drops the is_tokenstr filter and tags them the same as any
// other Checks VV token. So "inclusion" is tested as: a cheaper token at a
// tier must be selected and must lower the total.

describe('Token Works inclusion', () => {
  it('selects a cheaper Token Works token and lowers the total', () => {
    const base = [...checks(4, 5.0, 2)] // two weight-32 tokens = 64
    const withTokenWorks = [...base, check(4, 1.0)] // a Token Works 4-check, cheaper

    const before = computeOptimalCombination(buildCombinationPools(base, []).noEditions)
    const after = computeOptimalCombination(buildCombinationPools(withTokenWorks, []).noEditions)

    expect(before.totalCost).toBeCloseTo(10.0, 10)
    expect(after.totalCost).toBeCloseTo(6.0, 10)
    expect(after.items.map(i => i.ethPrice)).toContain(1.0)
  })

  it('carries provenance through to the selected items', () => {
    // The flag is what stops the card linking a TokenStrategy-held token to an
    // OpenSea page that does not exist. It has to survive reconstruction.
    const tw: TieredToken = { ...check(4, 1.0), tokenWorks: true }
    const { noEditions } = bothVariants([...checks(4, 5.0, 2), tw])

    const selected = noEditions.items.find(i => i.tokenId === tw.tokenId)
    expect(selected?.tokenWorks).toBe(true)
    // Absent rather than false on everything else, to keep the jsonb small.
    expect(noEditions.items.filter(i => i.tokenId !== tw.tokenId).every(i => !('tokenWorks' in i))).toBe(
      true,
    )
  })

  it('lets a Token Works token be the whole plan when it is cheapest everywhere', () => {
    const tokens = [...checks(80, 1.0, 64), ...checks(4, 0.01, 2)]
    const { noEditions } = bothVariants(tokens)
    expect(noEditions.totalCost).toBeCloseTo(0.02, 10)
    expect(noEditions.items).toHaveLength(2)
  })
})

// ── The two variants ─────────────────────────────────────────────────────────

describe('variants', () => {
  it('are identical when no Editions are listed', () => {
    const tokens = [...checks(80, 0.2, 40), ...checks(40, 0.5, 12), ...checks(20, 1.0, 6)]
    const { withEditions, noEditions } = bothVariants(tokens, [])
    expect(withEditions).toEqual(noEditions)
  })

  it('diverge only via Editions', () => {
    const tokens = [...SIXTY_FOUR_EIGHTIES()]
    const editions = [edition(0.01), edition(0.01)]
    const { withEditions, noEditions } = bothVariants(tokens, editions)

    // Two cheap Editions displace two 0.1 tokens in the weight-1 tier.
    expect(withEditions.totalCost!).toBeLessThan(noEditions.totalCost!)
    expect(withEditions.items.some(i => i.collection === 'editions')).toBe(true)
    expect(noEditions.items.every(i => i.collection === 'checks-vv')).toBe(true)
  })

  it('never lets the no-Editions variant come out cheaper', () => {
    const tokens = [...SIXTY_FOUR_EIGHTIES()]
    const { withEditions, noEditions } = bothVariants(tokens, [edition(5.0)])
    // An expensive Edition is simply not selected; costs match exactly.
    expect(withEditions.totalCost).toBe(noEditions.totalCost)
  })
})

// ── Monotonicity ─────────────────────────────────────────────────────────────
//
// The fact the history chart's single-series decision rests on: the
// with-Editions pool is a strict superset of the no-Editions pool, so its DP
// minimum can never be the higher of the two. If this fails, the pools are no
// longer in a superset relationship and the chart is plotting the wrong line.

describe('monotonicity', () => {
  it('holds across randomised inventories', () => {
    // Deterministic PRNG (mulberry32) — a failure has to be reproducible.
    let seed = 0x9e3779b9
    const rand = () => {
      seed |= 0
      seed = (seed + 0x6d2b79f5) | 0
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }

    for (let trial = 0; trial < 300; trial++) {
      const tokens: TieredToken[] = []
      for (const tier of COMBINATION_TIERS) {
        const n = Math.floor(rand() * 20)
        for (let i = 0; i < n; i++) tokens.push(check(tier, Number((rand() * 4).toFixed(4))))
      }
      const editions: PricedToken[] = Array.from({ length: Math.floor(rand() * 10) }, () =>
        edition(Number((rand() * 4).toFixed(4))),
      )

      const { withEditions, noEditions } = bothVariants(tokens, editions)

      if (noEditions.totalCost === null) continue // nothing to compare against
      expect(withEditions.totalCost).not.toBeNull()
      expect(withEditions.totalCost!).toBeLessThanOrEqual(noEditions.totalCost! + 1e-9)
    }
  })
})

// ── Structural invariants ────────────────────────────────────────────────────

describe('weight-64 invariant', () => {
  it('holds for both variants', () => {
    const tokens = [
      ...checks(80, 0.3, 10),
      ...checks(40, 0.5, 8),
      ...checks(20, 0.9, 6),
      ...checks(10, 2.0, 4),
      ...checks(5, 3.0, 3),
      ...checks(4, 7.0, 2),
    ]
    const { withEditions, noEditions } = bothVariants(tokens, [edition(0.05), edition(0.05)])

    expect(weightSum(withEditions.items)).toBe(TARGET)
    expect(weightSum(noEditions.items)).toBe(TARGET)
  })

  it('never selects an existing single', () => {
    // checks_count=1 is excluded from the DP's own pool, so a free single
    // still cannot short-circuit the build.
    const tokens = [...SIXTY_FOUR_EIGHTIES(), check(1, 0.0001)]
    const { noEditions } = bothVariants(tokens)
    expect(noEditions.items.every(i => i.checksCount !== 1)).toBe(true)
  })
})

describe('null propagation', () => {
  it('returns null cost and no items when inventory cannot reach 64', () => {
    const { withEditions, noEditions } = bothVariants(checks(80, 0.1, 3))
    for (const result of [withEditions, noEditions]) {
      expect(result.totalCost).toBeNull()
      expect(result.items).toEqual([])
    }
  })

  it('nulls the two variants independently', () => {
    // 62 Checks VV 80s plus two Editions: only the with-Editions pool reaches
    // 64 weight-units.
    const { withEditions, noEditions } = bothVariants(checks(80, 0.1, 62), [edition(0.1), edition(0.1)])
    expect(withEditions.totalCost).not.toBeNull()
    expect(noEditions.totalCost).toBeNull()
  })
})
