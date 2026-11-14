import { LADDER_TIERS } from './constants'
import type { AcquisitionItem, Tier } from './types'

/**
 * One rung of the ladder: every merge performed at a single tier, batched into
 * one `compositeMany(tokenIds, burnIds)` call (Source/checks.sol:146).
 */
export interface ComposeStep {
  fromTier: Tier
  toTier: Tier
  /**
   * [keepId, burnId] — matches Checks' `_composite`, which burns burnId and
   * mutates keepId up to the next tier (Source/checks.sol:350).
   */
  pairs: [number, number][]
}

/**
 * The ladder is fully determined by the bag. There is nothing to choose,
 * submit, or verify.
 *
 * Process tiers in strict order — 80 → 40 → 20 → 10 → 5 → 4 — one rung at a
 * time, never moving up until the current rung is fully merged. At each rung:
 *
 *   1. Assemble the pool: tokens *bought* at this tier, unioned with the
 *      survivors *carried up* from the rung below. This union is the step that
 *      matters — a sweep buys a mixed bag, so rung 40 is fed both by 40s that
 *      were purchased and by 40s just minted from the 80s.
 *   2. Sort ascending by token ID.
 *   3. Pair adjacent: (t0,t1), (t2,t3), …
 *   4. Emit one step; the lower ID of each pair keeps, the higher burns.
 *   5. Carry the keepers up.
 *
 * **Every pair is same-tier by construction**, because a token only enters a
 * rung once it has been merged up to that rung's tier. That is not a
 * convention: `_tokenOperation` (Source/checks.sol:417) checks
 * `divisorIndex != toBurn.divisorIndex` and throws `NotAllowed()`, reverting
 * the whole transaction. In an auto-triggered sweep that means the crossing
 * depositor's transaction reverts and the pool sits funded but unexecuted — so
 * the contract must derive the ladder itself and get it right, rather than
 * trusting one submitted off-chain.
 *
 * Two supporting facts from the same contract: `compositeMany` takes no `swap`
 * parameter (only single `composite()` does, checks.sol:129), so batching per
 * rung makes swap structurally impossible rather than merely unset; and
 * `divisorIndex > 5` reverts, so the ladder legitimately terminates at the
 * single check rather than needing a stop condition of its own.
 *
 * Input order does not matter — every rung sorts — so a shuffled bag yields a
 * byte-identical plan. The contract will sort too.
 */
export function composeSteps(items: AcquisitionItem[]): ComposeStep[] {
  const boughtByTier = new Map<number, number[]>()
  for (const item of items) {
    const list = boughtByTier.get(item.tier) ?? []
    list.push(...item.tokenIds)
    boughtByTier.set(item.tier, list)
  }

  const steps: ComposeStep[] = []
  let carried: number[] = []

  for (const [index, tier] of LADDER_TIERS.entries()) {
    const pool = [...(boughtByTier.get(tier) ?? []), ...carried].sort((a, b) => a - b)
    if (pool.length === 0) {
      carried = []
      continue
    }
    // The weight-64 property guarantees this: at every rung below the top the
    // pool is even, so pairing never strands a token. An odd pool means the
    // bag did not sum to 64 and the ladder cannot terminate in one check.
    if (pool.length % 2 !== 0) {
      throw new Error(`Rung ${tier} has an odd pool (${pool.length}) — bag does not sum to weight 64`)
    }

    const pairs: [number, number][] = []
    for (let i = 0; i < pool.length; i += 2) pairs.push([pool[i], pool[i + 1]])

    const toTier = (LADDER_TIERS[index + 1] ?? 1) as Tier
    steps.push({ fromTier: tier, toTier, pairs })
    carried = pairs.map(([keep]) => keep)
  }

  return steps
}

/**
 * The token that survives the whole ladder — known before execution begins,
 * and worth surfacing: it is the check that ends up in the black check wallet.
 *
 * Survivors of a rung are the minimum of each pair, so the global minimum is
 * never burned; by induction it survives every rung. No solver needed.
 */
export function finalTokenId(items: AcquisitionItem[]): number {
  const ids = items.flatMap(i => i.tokenIds)
  if (ids.length === 0) throw new Error('An empty bag has no final token')
  return Math.min(...ids)
}

/** Total merges the ladder performs. Always `tokensBought − 1`. */
export function mergeCount(steps: ComposeStep[]): number {
  return steps.reduce((n, s) => n + s.pairs.length, 0)
}
