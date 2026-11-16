/**
 * The pure half of sync-checkmath: the tier weights, the two combination
 * pools, and the bounded-knapsack DP over them.
 *
 * Extracted from index.ts so it can be unit-tested without Deno, a network,
 * or a database — everything here is a total function of its arguments. The
 * edge function imports it by relative path; the tests import it from
 * tests/sync-checkmath-combination.test.ts at the repo root.
 */

export const DIVISORS = [80, 40, 20, 10, 5, 4, 1] as const

/**
 * Checks VV composites are a strict binary tree: every composite burns two
 * same-tier tokens and produces one token at the next tier (verified against
 * Source/checks.sol's _composite). Reaching one checks_count=1 token
 * therefore always costs exactly 2^6 = 64 base (checks_count=80) tokens,
 * regardless of what checksCount label each tier carries. So the per-tier
 * weight is 2^divisorIndex, not 80/checksCount.
 */
export const WEIGHT_BY_CHECKS_COUNT: Record<number, number> = Object.fromEntries(
  DIVISORS.map((count, i) => [count, 2 ** i]),
) // {80:1, 40:2, 20:4, 10:8, 5:16, 4:32, 1:64}

/**
 * Tiers the combination DP is allowed to build FROM — deliberately excludes
 * checks_count=1 (weight 64), since "Optimal Combination" answers "what does
 * it cost to compose one from smaller pieces," as the counterpart to the
 * separately-reported "Cheapest Single" (buy one outright).
 */
export const COMBINATION_TIERS = DIVISORS.filter(count => count !== 1)

/** Editions are pooled into the weight-1 tier of the with-Editions variant. */
export const EDITIONS_TIER_CHECKS_COUNT = 80

export const TARGET = 64

export type Collection = 'checks-vv' | 'editions'

export interface PricedToken {
  tokenId: number
  ethPrice: number
  collection: Collection
  /**
   * Set on TokenStrategy-held ("Token Works") tokens. They are ordinary
   * Checks VV tokens and composite normally, so `collection` stays
   * 'checks-vv' — this is provenance, not merge semantics. It matters because
   * they have no OpenSea listing: a reader sent to OpenSea for one lands on a
   * dead page. Omitted rather than set false, to keep the stored jsonb small.
   */
  tokenWorks?: boolean
}

export type TieredToken = PricedToken & { checksCount: number }

export interface CombinationItem {
  tokenId: number
  checksCount: number
  ethPrice: number
  collection: Collection
  /** See PricedToken.tokenWorks. Present only when true. */
  tokenWorks?: boolean
}

export interface CombinationResult {
  totalCost: number | null
  items: CombinationItem[]
}

/**
 * Builds the two candidate pools the DP is run over, keyed by checksCount.
 *
 *   withEditions[80]    = checksVV(80) ++ editions
 *   withEditions[tier]  = checksVV(tier)                for tier != 80
 *   noEditions[tier]    = checksVV(tier)                for all tiers
 *
 * `checksTokens` is expected to already include Token Works (TokenStrategy-
 * held) tokens: they are ordinary Checks VV tokens that composite normally,
 * and ChecksMarketMinter buys them, so excluding them would let both headline
 * numbers quote above a price anyone could pay right now.
 *
 * The two pools stand in a strict superset relationship — noEditions is
 * withEditions minus the Editions rows — which is what guarantees
 * `withEditions` cost <= `noEditions` cost for every possible inventory.
 * The frontend's decision to plot only the with-Editions history series
 * rests on that property; see the monotonicity test.
 */
export function buildCombinationPools(
  checksTokens: readonly TieredToken[],
  editionsTokens: readonly PricedToken[],
): { withEditions: Map<number, PricedToken[]>; noEditions: Map<number, PricedToken[]> } {
  const withEditions = new Map<number, PricedToken[]>()
  const noEditions = new Map<number, PricedToken[]>()

  for (const count of COMBINATION_TIERS) {
    const checksVVPool = checksTokens.filter(t => t.checksCount === count)
    const byPrice = (a: PricedToken, b: PricedToken) => a.ethPrice - b.ethPrice

    noEditions.set(count, [...checksVVPool].sort(byPrice))
    withEditions.set(
      count,
      (count === EDITIONS_TIER_CHECKS_COUNT ? [...checksVVPool, ...editionsTokens] : [...checksVVPool]).sort(byPrice),
    )
  }

  return { withEditions, noEditions }
}

// ─── Combination algorithm ───────────────────────────────────────────────────
//
// Exact bounded-knapsack DP over weight-units 0..TARGET(64), built ONLY from
// COMBINATION_TIERS (checks_count 80/40/20/10/5/4 — weights 1/2/4/8/16/32).
// checks_count=1 (weight 64) is deliberately excluded from this DP's own
// candidate pool. Any multiset of these six tiers' weights summing to exactly
// TARGET is mechanically valid (no partial/leftover merge pieces) and 64 is
// still always reachable from them in principle (e.g. two weight-32 tokens,
// or four weight-16), so this DP finds the true minimum-cost combination, not
// an approximation — it just isn't allowed to shortcut to "buy an existing
// single".
//
// Process tiers one at a time (COMBINATION_TIERS order). For each tier, build
// a prefix-sum of its sorted-ascending prices (prefix[k] = cost of the k
// cheapest available tokens at that tier). Then, using the *previous* tiers'
// complete dp array as a fixed base, try using k = 0, 1, 2, ... (up to what's
// in stock and up to what fits under TARGET) of this tier's cheapest tokens
// for every reachable weight-total so far, and take the best cost for each
// resulting total. This is the standard "grouped / bounded knapsack"
// technique: because each tier's whole dp pass reads only from the previous
// tier's finished array (never updates dp for the same tier in place), a
// tier's tokens can't be selected more than once per combination by
// construction, and every combination of counts across tiers is considered
// exhaustively.
//
// Cost: at most 6 tiers × 65 totals × up to (64/weight + 1) counts per tier ≈
// a few thousand transitions — cheap enough to run twice per sync, once per
// variant.

export function computeOptimalCombination(
  byChecksCount: Map<number, PricedToken[]>,
  target: number = TARGET,
): CombinationResult {
  const sortedByTier = new Map<number, PricedToken[]>()
  const prefixByTier = new Map<number, number[]>()
  for (const count of COMBINATION_TIERS) {
    const tokens = [...(byChecksCount.get(count) ?? [])].sort((a, b) => a.ethPrice - b.ethPrice)
    sortedByTier.set(count, tokens)
    const prefix = [0]
    for (const t of tokens) prefix.push(prefix[prefix.length - 1] + t.ethPrice)
    prefixByTier.set(count, prefix)
  }

  let dp: number[] = new Array(target + 1).fill(Infinity)
  dp[0] = 0
  // choiceAtTier[tierIdx][n] = how many of that tier's cheapest tokens were
  // used to reach weight-total n, once tiers 0..tierIdx have been processed.
  const choiceAtTier: number[][] = []

  for (const count of COMBINATION_TIERS) {
    const weight = WEIGHT_BY_CHECKS_COUNT[count]
    const prefix = prefixByTier.get(count)!
    const available = prefix.length - 1
    const maxCount = Math.min(available, Math.floor(target / weight))

    const newDp = new Array(target + 1).fill(Infinity)
    const choice = new Array(target + 1).fill(0)

    for (let n = 0; n <= target; n++) {
      if (dp[n] === Infinity) continue
      for (let k = 0; k <= maxCount; k++) {
        const nn = n + k * weight
        if (nn > target) break
        const cost = dp[n] + prefix[k]
        if (cost < newDp[nn]) {
          newDp[nn] = cost
          choice[nn] = k
        }
      }
    }

    dp = newDp
    choiceAtTier.push(choice)
  }

  if (dp[target] === Infinity) return { totalCost: null, items: [] }

  // Reconstruct: walk tiers in reverse processing order to recover how many
  // tokens each tier contributed, then take that many cheapest tokens from
  // each tier's sorted list.
  const items: CombinationItem[] = []
  let remaining = target
  for (let tierIdx = COMBINATION_TIERS.length - 1; tierIdx >= 0; tierIdx--) {
    const count = COMBINATION_TIERS[tierIdx]
    const weight = WEIGHT_BY_CHECKS_COUNT[count]
    const k = choiceAtTier[tierIdx][remaining]
    const tokens = sortedByTier.get(count)!
    for (let j = 0; j < k; j++) {
      const token = tokens[j]
      items.push({
        tokenId: token.tokenId,
        checksCount: count,
        ethPrice: token.ethPrice,
        collection: token.collection,
        ...(token.tokenWorks ? { tokenWorks: true } : {}),
      })
    }
    remaining -= k * weight
  }

  return { totalCost: dp[target], items }
}
