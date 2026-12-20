import { SINGLE_CHECK_UNITS } from '../data/constants'
import { feeUnitsWithDust } from '../data/math'
import type { Listing, Market } from '../data/market'
import type { AcquisitionPlan, Holder, Pool, Tier } from '../data/types'

const ETH = 1_000_000_000_000_000_000n
const DAY = 86_400

/** Fixed clock so the mock is reproducible: 2026-08-12T12:00:00Z. */
export const SEED_NOW = 1_786_017_600

/** BlackCheck.totalSupply() as read on mainnet 2026-08-11: 0.04638671875. */
export const SEED_TOTAL_SUPPLY = 46_386_718_750_000_000n

/** Wallets that recur across pools, so /history and /me have continuity. */
const CAST: { address: string; ens: string | null }[] = [
  { address: '0xc6f5d0f2d5cb4b1a1f0c0b8e6c2b9d3a4e5f6071', ens: 'vv.eth' },
  { address: '0x5efdb6d8c798c2c2bea5b1961982a5944f92a5c1', ens: null },
  { address: '0x0ad9c3f57e4c0297040def86acb22ba9a2da38a1', ens: 'harsh.eth' },
  { address: '0x9b2f1c7a3d4e5f60718293a4b5c6d7e8f9012345', ens: 'jalil.eth' },
  { address: '0x1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d', ens: null },
  { address: '0xfeedfacecafebeef0123456789abcdef01234567', ens: 'punk6529.eth' },
]

/** The wallet the mock connects as. Its positions are the ones the page calls yours. */
export const ME = CAST[2].address

/** Holders from wei amounts, skipping anyone who contributed nothing. */
export function holders(...amounts: bigint[]): Holder[] {
  return amounts
    .map((depositedWei, i) => ({ ...CAST[i], depositedWei }))
    .filter(h => h.depositedWei > 0n)
}

export const FILLER_HOLDER = {
  address: '0xf111e40000000000000000000000000000000000',
  ens: 'pool.eth' as string | null,
}

// ── The market ───────────────────────────────────────────────────────────────
//
// Prices and the tier mix are taken from the real checkmath basket of
// 2026-08-17 23:30 UTC — 48 × 80, 4 × 40, 2 × 20, mostly Token Works — so the
// mock's plan looks like a plan the live optimiser would actually produce, and
// the ladder it drives is mixed-tier rather than a flat bag of 80s.

let nextListingId = 1

function listing(tier: Tier, priceWei: bigint, source: Listing['source']): Listing {
  return { tokenId: nextListingId++, tier, priceWei, source, available: true }
}

function many(tier: Tier, priceWei: bigint, n: number, source: Listing['source']): Listing[] {
  return Array.from({ length: n }, (_, i) =>
    // A slight spread, so "cheapest first" has something to sort and sniping
    // the cheapest actually changes the quote.
    listing(tier, priceWei + BigInt(i) * (priceWei / 200n), source),
  )
}

export function seedMarket(): Market {
  nextListingId = 1
  return {
    fetchedAt: SEED_NOW,
    listings: [
      // Token Works dominates the weight-1 tier, as it does in production.
      ...many(80, 250_000_000_000_000_000n, 40, 'tokenworks'),
      ...many(80, 258_000_000_000_000_000n, 24, 'opensea'),
      ...many(40, 373_700_000_000_000_000n, 10, 'opensea'),
      ...many(20, 790_000_000_000_000_000n, 6, 'opensea'),
      ...many(10, 1_600_000_000_000_000_000n, 4, 'opensea'),
      ...many(5, 3_200_000_000_000_000_000n, 3, 'opensea'),
      ...many(4, 6_400_000_000_000_000_000n, 2, 'tokenworks'),
      // Singles: the buy-one-outright route. Priced above the build cost by
      // default, so CompositeLadder wins until the dev strip says otherwise.
      ...many(1, 24_000_000_000_000_000_000n, 3, 'opensea'),
    ],
  }
}

// ── Past pools ───────────────────────────────────────────────────────────────

function planFrom(items: { tier: Tier; tokenIds: number[]; subtotalWei: bigint }[]): AcquisitionPlan {
  return {
    route: items.length === 1 && items[0].tier === 1 ? 'BuySingle' : 'CompositeLadder',
    quoteWei: items.reduce((a, i) => a + i.subtotalWei, 0n),
    bufferBps: items.length === 1 && items[0].tier === 1 ? 300 : 1000,
    items,
    resultingUnits: SINGLE_CHECK_UNITS,
  }
}

const singlePlan = (quoteWei: bigint, tokenId: number) =>
  planFrom([{ tier: 1, tokenIds: [tokenId], subtotalWei: quoteWei }])

/**
 * A composed plan whose surviving token is a REAL single check.
 *
 * The survivor is the lowest id in the bag, and the settled-pool view renders
 * that token's current artwork — so if the id belongs to an 80-check on
 * mainnet, the page shows eighty glyphs under the word "single". Passing a
 * genuine single id as `survivorId` keeps the mock's history honest about what
 * it claims to have produced.
 */
const ladderPlan = (quoteWei: bigint, seedId: number, survivorId: number) =>
  planFrom([
    { tier: 80, tokenIds: [survivorId, ...range(seedId, 47)], subtotalWei: (quoteWei * 60n) / 100n },
    { tier: 40, tokenIds: range(seedId + 100, 4), subtotalWei: (quoteWei * 25n) / 100n },
    { tier: 20, tokenIds: range(seedId + 200, 2), subtotalWei: quoteWei - (quoteWei * 85n) / 100n },
  ])

function range(start: number, n: number): number[] {
  return Array.from({ length: n }, (_, i) => start + i)
}

/** A pool that swept and distributed. */
function distributed(
  id: number,
  plan: AcquisitionPlan,
  spentWei: bigint,
  hs: Holder[],
  closedAt: number,
  /** Leave this pool's position for the connected wallet uncollected. */
  ownerUnclaimed = false,
): Pool {
  const totalDepositedWei = hs.reduce((a, h) => a + h.depositedWei, 0n)
  const acquiredTokenIds = plan.items.flatMap(i => i.tokenIds)
  const base: Pool = {
    id,
    state: 'Distributed',
    targetUnits: SINGLE_CHECK_UNITS,
    activatedAt: closedAt - 2 * DAY,
    totalDepositedWei,
    holders: hs,
    executedPlan: plan,
    ethSpentWei: spentWei,
    blkchkMinted: SINGLE_CHECK_UNITS,
    feeUnits: 0n,
    acquiredTokenIds,
    finalTokenId: Math.min(...acquiredTokenIds),
    finalColorIndex: mockColorIndex(Math.min(...acquiredTokenIds)),
    claimedBy: hs
      .slice(0, Math.max(1, hs.length - 1))
      .map(h => h.address)
      .filter(a => !(ownerUnclaimed && a === ME)),
    refundReason: null,
    closedAt,
    goalAtCloseWei: (plan.quoteWei * BigInt(10_000 + plan.bufferBps)) / 10_000n,
    peakFundingBps: 10_000,
  }
  return { ...base, feeUnits: feeUnitsWithDust(base, SINGLE_CHECK_UNITS) }
}

/**
 * The colour the pool's check will carry.
 *
 * MOCK ONLY. Against the chain this comes from simulating the ladder through
 * `simulateCompositeJS`, whose gene function is keccak(keeper.seed,
 * burner.seed) — deterministic, but needing real token seeds the mock does not
 * have. Derived from the surviving token id here so that prediction and
 * execution agree by construction, which is the property the UI depends on.
 */
export function mockColorIndex(tokenId: number): number {
  return tokenId % 80
}

/**
 * Five settled pools, one refunded, and a fresh Inactive one waiting.
 *
 * The refunded pool matters: every history view needs a failed pool in it or
 * the refund copy never gets looked at. It peaked at 89% of its goal, which is
 * the case the history UI exists to distinguish from one nobody wanted.
 */
export function seedPools(): Pool[] {
  const p1 = distributed(
    1,
    singlePlan(7n * ETH + 210_000_000_000_000_000n, 1),
    7_180_000_000_000_000_000n,
    holders(3n * ETH, 2n * ETH, 1n * ETH + ETH / 2n, ETH, ETH / 2n),
    SEED_NOW - 62 * DAY,
  )

  const p2 = distributed(
    2,
    singlePlan(7n * ETH + 40_000_000_000_000_000n, 14),
    6_990_000_000_000_000_000n,
    holders(4n * ETH, 2n * ETH, 1n * ETH, ETH / 2n),
    SEED_NOW - 48 * DAY,
  )

  const p3 = distributed(
    3,
    ladderPlan(17n * ETH + 900_000_000_000_000_000n, 300, 9),
    17_640_000_000_000_000_000n,
    holders(6n * ETH, 5n * ETH, 4n * ETH, 3n * ETH, 1n * ETH),
    SEED_NOW - 35 * DAY,
  )

  const p4Holders = holders(2n * ETH, 2n * ETH, 1n * ETH + ETH / 2n, ETH)
  const p4: Pool = {
    id: 4,
    state: 'Refunding',
    targetUnits: SINGLE_CHECK_UNITS,
    activatedAt: SEED_NOW - 31 * DAY,
    totalDepositedWei: p4Holders.reduce((a, h) => a + h.depositedWei, 0n),
    holders: p4Holders,
    executedPlan: null,
    ethSpentWei: 0n,
    blkchkMinted: 0n,
    feeUnits: 0n,
    acquiredTokenIds: [],
    finalTokenId: null,
    finalColorIndex: null,
    // Everyone but the connected wallet has collected. Settling a closed pool
    // pays nobody — each depositor withdraws their own — so an uncollected
    // position is the normal resting state, and the dashboard's claim notice
    // needs one to point at.
    claimedBy: p4Holders.map(h => h.address).filter(a => a !== ME),
    // Listings kept getting sniped and the target outran the raise. It closed
    // at 89% of goal — a pool that lost to the market, not one nobody wanted.
    refundReason: 'window-expired',
    closedAt: SEED_NOW - 28 * DAY,
    // Raised 6.5 against a goal that had climbed to 7.3 — but it touched 89%
    // before the market ran away from it.
    goalAtCloseWei: 7_300_000_000_000_000_000n,
    peakFundingBps: 8_900,
  }

  const p5 = distributed(
    5,
    singlePlan(6n * ETH + 940_000_000_000_000_000n, 21),
    6_910_000_000_000_000_000n,
    holders(3n * ETH, 2n * ETH, 2n * ETH, ETH),
    SEED_NOW - 17 * DAY,
  )

  // The most recent settled pool is left uncollected too, so the notice has
  // both halves to report: surplus ETH and $BLKCHK from a pool that swept, and
  // a refund from one that did not.
  const p6 = distributed(
    6,
    ladderPlan(15n * ETH + 900_000_000_000_000_000n, 700, 13),
    15_640_000_000_000_000_000n,
    holders(5n * ETH, 4n * ETH, 4n * ETH, 2n * ETH, 1n * ETH),
    SEED_NOW - 6 * DAY,
    true,
  )

  // Pool 7 is live and part-funded. An empty Inactive pool is the rarest state
  // the product has — it exists for minutes after a close — and opening on it
  // makes the page look like nothing is happening.
  const live: Pool = {
    ...inactivePool(7),
    state: 'Active',
    activatedAt: SEED_NOW - 31 * 3600,
    holders: holders(2n * ETH + ETH / 2n, 1n * ETH + ETH / 2n, ETH, ETH / 2n),
    totalDepositedWei: 5n * ETH + ETH / 2n,
    peakFundingBps: 3_500,
  }

  return [p1, p2, p3, p4, p5, p6, live]
}

/**
 * The resting state. No operator creates this — it exists the moment the
 * previous pool closes, priced by whatever the market says at the time.
 */
export function inactivePool(id: number): Pool {
  return {
    id,
    state: 'Inactive',
    targetUnits: SINGLE_CHECK_UNITS,
    activatedAt: null,
    totalDepositedWei: 0n,
    holders: [],
    executedPlan: null,
    ethSpentWei: 0n,
    blkchkMinted: 0n,
    feeUnits: 0n,
    acquiredTokenIds: [],
    finalTokenId: null,
    finalColorIndex: null,
    claimedBy: [],
    refundReason: null,
    closedAt: null,
    goalAtCloseWei: null,
    peakFundingBps: 0,
  }
}
