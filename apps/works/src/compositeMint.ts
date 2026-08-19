// apps/works/src/compositeMint.ts
//
// Which minter, if any, can fill a given recipe. Lives outside BlindMintFlow
// because the locked panel needs the answer before any mint UI is mounted —
// it decides whether the "buy this composite" button appears at all.
import { CHECKS_RECIPE_MINTER_ADDRESS } from './checksRecipeMinterAbi'
import { CHECKS_MARKET_MINTER_ADDRESS } from './checksMarketMinterAbi'
import type { PermutationResult } from './useAllPermutations'

export type MintKind = 'market' | 'token-works'

/** Which minter, if any, can fill this recipe — mirrors TreePanel's
 *  `isMarketRecipe` / `isMintable`, which are the same two conditions with the
 *  panel's own display concerns mixed in. Returns null when neither applies,
 *  and the locked panel then offers no buy button at all: a CTA that always
 *  reverts is worse than no CTA. */
export function compositeMintKind(
  result: PermutationResult,
  opts: { dbMode?: boolean; hideBuy?: boolean; marketBuy?: boolean },
): MintKind | null {
  if (!opts.dbMode) return null
  if (result.fromTokenWorks === false) {
    // `marketMintable` is the per-row truth; `fromTokenWorks === false` alone
    // also covers Curated's mixed-source recipes, which the market minter
    // cannot fill.
    return opts.marketBuy && result.marketMintable && CHECKS_MARKET_MINTER_ADDRESS
      ? 'market'
      : null
  }
  return !opts.hideBuy && CHECKS_RECIPE_MINTER_ADDRESS ? 'token-works' : null
}
