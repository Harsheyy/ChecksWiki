// backend/lib/rankScore.ts
//
// Composite quality score, shared by the two permutation populate scripts.
//
// Lives here rather than in engine.ts because engine.ts mirrors the Checks
// contract and nothing else. This is a product ranking heuristic — it has no
// on-chain counterpart, and folding it into the engine would blur the line that
// makes the engine auditable against the contract.
//
// Definition matches migration 009, which introduced permutations.rank_score:
//   score = (gradient_count × 4) + rarity_score
//   rarity: Twenty=1, Ten=2, Five=3, One=4 per check (max 16)
//   gradient: +4 per check with a gradient (max 16)
//   range: 0 (four Twenty-band, no gradient) → 32 (four One-band, all gradient)
//
// colorBand is the contract's band index; `- 2` maps Twenty→1 … One→4, and the
// max(0, …) floors everything wider than Twenty at zero.

import type { CheckStruct } from './engine.js'

export const LOW_BAND_NAMES = new Set(['Twenty', 'Ten', 'Five', 'One'])

/** A check earns a place in a feed by being rare or by carrying a gradient. */
export function isEligibleCheck(colorBand: string | null, gradient: string | null): boolean {
  return LOW_BAND_NAMES.has(colorBand ?? '') || (gradient !== null && gradient !== 'None')
}

export function computeRankScore(structs: CheckStruct[]): number {
  const gradientCount = structs.filter(s => s.gradient > 0).length
  const rarityScore   = structs.reduce((sum, s) => sum + Math.max(0, s.colorBand - 2), 0)
  return gradientCount * 4 + rarityScore
}
