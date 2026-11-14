/**
 * How far a wallet is from its next single check, and the cheapest listed
 * tokens that close the gap.
 *
 * Builds on the same exact-fill knapsack sync-checkmath runs for "compose one
 * from scratch", imported by relative path because that file must stay inside
 * supabase/functions for the Deno deploy bundle.
 *
 * Any multiset of these power-of-two weights summing to 64 merges down to one
 * single by binary carry, so what the wallet already holds plus the bought gap
 * is always executable.
 */
import {
  computeOptimalCombination,
  TARGET,
  WEIGHT_BY_CHECKS_COUNT,
  type CombinationResult,
  type PricedToken,
} from '../../../supabase/functions/sync-checkmath/combination'

export type { CombinationResult, CombinationItem } from '../../../supabase/functions/sync-checkmath/combination'
export { WEIGHT_BY_CHECKS_COUNT, TARGET as UNITS_PER_SINGLE }

export interface OwnedCheck {
  tokenId: number
  checksCount: number
}

export interface ListedCheck {
  tokenId: number
  checksCount: number
  ethPrice: number
  tokenWorks?: boolean
}

export interface WalletPath {
  /** Sum of weights, singles included. */
  ownedUnits: number
  /** checksCount === 1 tokens already held. */
  singlesOwned: number
  /** Singles the non-single holdings can already merge into. */
  composableSingles: number
  /** Non-single units left over after those merges. */
  remainderUnits: number
  /** The owned tokens that make up remainderUnits — the pieces the next single is built on. */
  remainderTokens: OwnedCheck[]
  /** Units still needed for the next single; 0 when the remainder is exact. */
  gapUnits: number
  /** Cheapest listed bag filling exactly gapUnits; null when there is no gap or inventory can't fill it. */
  cheapest: CombinationResult | null
}

export function computeWalletPath(owned: OwnedCheck[], listings: ListedCheck[]): WalletPath {
  let nonSingleUnits = 0
  let singlesOwned = 0
  for (const t of owned) {
    if (t.checksCount === 1) singlesOwned++
    else nonSingleUnits += WEIGHT_BY_CHECKS_COUNT[t.checksCount] ?? 0
  }

  const composableSingles = Math.floor(nonSingleUnits / TARGET)
  const remainderUnits = nonSingleUnits % TARGET
  // A wallet with no non-single pieces is a whole single away; one whose
  // pieces divide exactly has nothing left to buy.
  const gapUnits = nonSingleUnits === 0 ? TARGET : remainderUnits === 0 ? 0 : TARGET - remainderUnits

  // Largest-first greedy over power-of-two weights finds an exact subset
  // whenever one exists; the rest of the pieces merge into whole singles.
  const remainderTokens: OwnedCheck[] = []
  let left = remainderUnits
  for (const t of [...owned].filter(t => t.checksCount !== 1).sort((a, b) => (WEIGHT_BY_CHECKS_COUNT[b.checksCount] ?? 0) - (WEIGHT_BY_CHECKS_COUNT[a.checksCount] ?? 0))) {
    const w = WEIGHT_BY_CHECKS_COUNT[t.checksCount] ?? 0
    if (w > 0 && w <= left) { remainderTokens.push(t); left -= w }
  }

  let cheapest: CombinationResult | null = null
  if (gapUnits > 0) {
    // Owned tokens are excluded; `seen` also drops a token that appears twice
    // (e.g. paging overlap), so a bag can never buy the same token twice.
    const ownedIds = new Set(owned.map(t => t.tokenId))
    const seen = new Set<number>()
    const byTier = new Map<number, PricedToken[]>()
    for (const l of listings) {
      if (l.checksCount === 1 || ownedIds.has(l.tokenId) || seen.has(l.tokenId)) continue
      seen.add(l.tokenId)
      if (!(l.checksCount in WEIGHT_BY_CHECKS_COUNT)) continue
      const list = byTier.get(l.checksCount) ?? []
      list.push({
        tokenId: l.tokenId,
        ethPrice: l.ethPrice,
        collection: 'checks-vv',
        ...(l.tokenWorks ? { tokenWorks: true } : {}),
      })
      byTier.set(l.checksCount, list)
    }
    const result = computeOptimalCombination(byTier, gapUnits)
    cheapest = result.totalCost === null ? null : result
  }

  return {
    ownedUnits: nonSingleUnits + singlesOwned * TARGET,
    singlesOwned,
    composableSingles,
    remainderUnits,
    remainderTokens: left === 0 ? remainderTokens : [],
    gapUnits,
    cheapest,
  }
}
