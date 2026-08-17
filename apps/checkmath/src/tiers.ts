import type { CombinationItem, Collection } from './useCheckmathSnapshot'

const CHECKS_CONTRACT = '0x036721e5a769cc48b3189efbb9cce4471e8a48b1'
const EDITIONS_CONTRACT = '0x34eebee6942d8def3c125458d1a86e0a897fd6f9'

/**
 * Where Token Works tokens are actually buyable: the TokenStrategy vault's own
 * page. The path is the strategy's contract address — the same
 * 0x2090…b0Dc that `nftForSale()` quotes these tokens from.
 */
const TOKEN_WORKS_URL =
  'https://www.nftstrategy.fun/strategies/0x2090dc81f42f6ddd8deace0d3c3339017417b0dc'

/**
 * Token Works tokens are grouped apart from the rest of their tier: they are
 * bought through the TokenStrategy contract rather than OpenSea, so a reader
 * comparing "what would I actually do here" needs to see them separately even
 * though they merge identically.
 */
export function tierKey(checksCount: number, collection: Collection, tokenWorks?: boolean): string {
  return `${checksCount}-${collection}${tokenWorks ? '-tokenworks' : ''}`
}

/** Singular label for one token at this tier. */
export function tierLabel(checksCount: number, collection: Collection, tokenWorks?: boolean): string {
  if (collection === 'editions') return 'Edition'
  return tokenWorks ? `${checksCount}-check (Token Works)` : `${checksCount}-check`
}

/** Pluralized label with a count, e.g. "80-checks × 20". */
export function tierCountLabel(
  checksCount: number,
  collection: Collection,
  n: number,
  tokenWorks?: boolean,
): string {
  const label = tierLabel(checksCount, collection, tokenWorks)
  // "80-check (Token Works)" pluralizes on the noun, not the parenthetical.
  const plural = n > 1 ? label.replace('-check', '-checks').replace('Edition', 'Editions') : label
  return `${plural} × ${n}`
}

/**
 * Where to send someone who wants to buy this token.
 *
 * Token Works tokens are held by the TokenStrategy contract and priced by
 * nftForSale() — they have no OpenSea listing, so linking them there lands on
 * a dead page. They go to the Token Works browser instead, which has no
 * per-token route, so this is the collection view rather than a deep link.
 */
export function marketUrl(item: {
  tokenId: number
  collection: Collection
  tokenWorks?: boolean
}): string {
  if (item.tokenWorks) return TOKEN_WORKS_URL
  const contract = item.collection === 'editions' ? EDITIONS_CONTRACT : CHECKS_CONTRACT
  return `https://opensea.io/assets/ethereum/${contract}/${item.tokenId}`
}

export interface Tier {
  key: string
  checksCount: number
  collection: Collection
  tokenWorks: boolean
  items: CombinationItem[]
  subtotal: number
}

/**
 * Group combination items into tiers, highest checksCount first, with each
 * tier's tokens sorted cheapest-first and its subtotal precomputed — the
 * subtotal is what makes the list answer "where does the cost actually sit?"
 * rather than just "what would I buy?".
 */
export function groupIntoTiers(items: CombinationItem[]): Tier[] {
  const byKey = new Map<string, CombinationItem[]>()
  for (const item of items) {
    const key = tierKey(item.checksCount, item.collection, item.tokenWorks)
    const list = byKey.get(key) ?? []
    list.push(item)
    byKey.set(key, list)
  }

  return [...byKey.entries()]
    .map(([key, tierItems]) => ({
      key,
      checksCount: tierItems[0].checksCount,
      collection: tierItems[0].collection,
      tokenWorks: tierItems[0].tokenWorks === true,
      items: [...tierItems].sort((a, b) => a.ethPrice - b.ethPrice),
      subtotal: tierItems.reduce((sum, t) => sum + t.ethPrice, 0),
    }))
    .sort((a, b) => {
      if (b.checksCount !== a.checksCount) return b.checksCount - a.checksCount
      if (a.collection !== b.collection) return a.collection.localeCompare(b.collection)
      return Number(a.tokenWorks) - Number(b.tokenWorks)
    })
}
