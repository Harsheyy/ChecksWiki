import {
  SINGLE_CHECK_UNITS, BUFFER_BPS_COMPOSITE, BUFFER_BPS_SINGLE, TICKETS,
} from '../data/constants'
import { maxCostFromQuote } from '../data/math'
import type {
  AcquisitionItem, AcquisitionPlan, AcquisitionRoute, Holder, Pool,
} from '../data/types'

const ETH = 1_000_000_000_000_000_000n
const DAY = 86_400

/** Fixed clock so the mock is reproducible: 2026-08-12T12:00:00Z. */
export const SEED_NOW = 1_786_017_600

/** BlackCheck.totalSupply() as read on mainnet 2026-08-11: 0.04638671875. */
export const SEED_TOTAL_SUPPLY = 46_386_718_750_000_000n

/** Wallets that recur across pools, so /history and /me have continuity. */
const CAST: Holder[] = [
  { address: '0xc6f5d0f2d5cb4b1a1f0c0b8e6c2b9d3a4e5f6071', ens: 'vv.eth', tickets: 0 },
  { address: '0x5efdb6d8c798c2c2bea5b1961982a5944f92a5c1', ens: null, tickets: 0 },
  { address: '0x0ad9c3f57e4c0297040def86acb22ba9a2da38a1', ens: 'harsh.eth', tickets: 0 },
  { address: '0x9b2f1c7a3d4e5f60718293a4b5c6d7e8f9012345', ens: 'jalil.eth', tickets: 0 },
  { address: '0x1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d', ens: null, tickets: 0 },
  { address: '0xfeedfacecafebeef0123456789abcdef01234567', ens: 'punk6529.eth', tickets: 0 },
]

function holders(...counts: number[]): Holder[] {
  return counts
    .map((tickets, i) => ({ ...CAST[i], tickets }))
    .filter(h => h.tickets > 0)
}

function singlePlan(quoteWei: bigint, tokenId: number): AcquisitionPlan {
  return {
    route: 'BuySingle',
    quoteWei,
    bufferBps: BUFFER_BPS_SINGLE,
    items: [{ tier: 1, tokenIds: [tokenId], subtotalWei: quoteWei }],
    resultingUnits: SINGLE_CHECK_UNITS,
  }
}

/**
 * The shape of a composite ladder: which tiers get bought and in what
 * proportion. Only the ratios matter — `compositeItems` rescales the subtotals
 * to whatever a pool's quote is.
 */
const LADDER_TEMPLATE: AcquisitionItem[] = [
  { tier: 80, tokenIds: [323, 428, 458, 536], subtotalWei: 2_004_000_000_000_000_000n },
  { tier: 40, tokenIds: [1102, 887], subtotalWei: 1_930_000_000_000_000_000n },
  { tier: 20, tokenIds: [66], subtotalWei: 1_740_000_000_000_000_000n },
  { tier: 10, tokenIds: [2044], subtotalWei: 1_306_000_000_000_000_000n },
]

/**
 * Scale the ladder to a target spend. The last rung absorbs the division
 * remainder, so the subtotals sum to exactly `quoteWei` — that is what lets
 * `compositePlan` derive the quote from the items rather than be handed one
 * that can disagree with them.
 */
export function compositeItems(quoteWei: bigint): AcquisitionItem[] {
  const templateTotal = LADDER_TEMPLATE.reduce((a, i) => a + i.subtotalWei, 0n)
  let assigned = 0n
  return LADDER_TEMPLATE.map((item, i) => {
    const subtotalWei = i === LADDER_TEMPLATE.length - 1
      ? quoteWei - assigned
      : (quoteWei * item.subtotalWei) / templateTotal
    assigned += subtotalWei
    return { ...item, subtotalWei }
  })
}

/** The quote *is* the sum of the shopping list, so the two cannot disagree. */
function compositePlan(items: AcquisitionItem[]): AcquisitionPlan {
  return {
    route: 'CompositeLadder',
    quoteWei: items.reduce((a, i) => a + i.subtotalWei, 0n),
    bufferBps: BUFFER_BPS_COMPOSITE,
    items,
    resultingUnits: SINGLE_CHECK_UNITS,
  }
}

/** Build the plan a route implies for a given spend. */
export function planForQuote(
  route: AcquisitionRoute, quoteWei: bigint, tokenId: number,
): AcquisitionPlan {
  return route === 'CompositeLadder'
    ? compositePlan(compositeItems(quoteWei))
    : singlePlan(quoteWei, tokenId)
}

/** A pool that already settled. Spend and fee are recorded; the surplus refunds. */
function settled(
  id: number, plan: AcquisitionPlan, spentWei: bigint, hs: Holder[], closedAt: number,
): Pool {
  const maxCostWei = maxCostFromQuote(plan.quoteWei, plan.bufferBps)
  const serviceFeeBps = 250
  const feePaidWei = (spentWei * BigInt(serviceFeeBps)) / 10_000n
  return {
    id,
    state: 'Distributed',
    maxCostWei,
    targetUnits: SINGLE_CHECK_UNITS,
    serviceFeeBps,
    saleDeadline: closedAt - 2 * DAY,
    executeDeadline: closedAt,
    ticketsSold: Number(TICKETS),
    holders: hs,
    plan,
    ethSpentWei: spentWei,
    feePaidWei,
    blkchkMinted: SINGLE_CHECK_UNITS,
    acquiredTokenIds: plan.items.flatMap(i => i.tokenIds),
    claimedBy: hs.slice(0, Math.max(1, hs.length - 1)).map(h => h.address),
    refundReason: null,
    closedAt,
  }
}

/**
 * Six settled pools and one live. Pool #4 refunded — every history view needs a
 * failed pool in it or the refund copy never gets looked at.
 */
export function seedPools(): Pool[] {
  const p1 = settled(1, singlePlan(7n * ETH + 210_000_000_000_000_000n, 4079),
    7_180_000_000_000_000_000n, holders(30, 25, 20, 15, 10), SEED_NOW - 62 * DAY)

  const p2 = settled(2, singlePlan(7n * ETH + 40_000_000_000_000_000n, 3311),
    6_990_000_000_000_000_000n, holders(40, 20, 15, 15, 10), SEED_NOW - 48 * DAY)

  const p3 = settled(3, compositePlan(compositeItems(17n * ETH + 900_000_000_000_000_000n)),
    17_640_000_000_000_000_000n, holders(22, 22, 18, 18, 12, 8), SEED_NOW - 35 * DAY)

  const p4Plan = singlePlan(6n * ETH + 800_000_000_000_000_000n, 5501)
  const p4: Pool = {
    id: 4,
    state: 'Refunding',
    maxCostWei: maxCostFromQuote(p4Plan.quoteWei, p4Plan.bufferBps),
    targetUnits: SINGLE_CHECK_UNITS,
    serviceFeeBps: 250,
    saleDeadline: SEED_NOW - 28 * DAY,
    executeDeadline: SEED_NOW - 26 * DAY,
    ticketsSold: Number(TICKETS),
    holders: holders(35, 25, 20, 12, 8),
    plan: p4Plan,
    ethSpentWei: 0n,
    feePaidWei: 0n,
    blkchkMinted: 0n,
    acquiredTokenIds: [],
    claimedBy: [CAST[0].address, CAST[1].address],
    // The single check listed at the quote sold before the sweep and the floor
    // rose above the ceiling, so the pool refunded rather than overpaying.
    refundReason: 'execute-deadline',
    closedAt: SEED_NOW - 26 * DAY,
  }

  const p5 = settled(5, singlePlan(6n * ETH + 940_000_000_000_000_000n, 2870),
    6_910_000_000_000_000_000n, holders(28, 24, 20, 16, 12), SEED_NOW - 17 * DAY)

  const p6 = settled(6, singlePlan(6n * ETH + 810_000_000_000_000_000n, 1204),
    6_760_000_000_000_000_000n, holders(26, 22, 19, 15, 10, 8), SEED_NOW - 6 * DAY)

  const livePlan = compositePlan(compositeItems(6n * ETH + 980_000_000_000_000_000n))
  const live: Pool = {
    id: 7,
    state: 'Open',
    maxCostWei: maxCostFromQuote(livePlan.quoteWei, livePlan.bufferBps),
    targetUnits: SINGLE_CHECK_UNITS,
    serviceFeeBps: 250,
    saleDeadline: SEED_NOW + 2 * DAY + 15_060,
    executeDeadline: SEED_NOW + 9 * DAY,
    ticketsSold: 69,
    holders: holders(20, 14, 9, 26),
    plan: livePlan,
    ethSpentWei: 0n,
    feePaidWei: 0n,
    blkchkMinted: 0n,
    acquiredTokenIds: [],
    claimedBy: [],
    refundReason: null,
    closedAt: null,
  }

  return [p1, p2, p3, p4, p5, p6, live]
}

/** Quote a pool opens at when nothing chose one for it (the post-sweep cadence). */
export const DEFAULT_QUOTE_WEI = 6n * ETH + 950_000_000_000_000_000n

/**
 * Template for each newly opened pool, so the cadence continues past #7. The
 * quote and route are passed in so that a pool created from the operator screen
 * is the pool that screen quoted.
 */
export function nextPool(
  id: number,
  nowSeconds: number,
  quoteWei: bigint = DEFAULT_QUOTE_WEI,
  route: AcquisitionRoute = 'BuySingle',
): Pool {
  const plan = planForQuote(route, quoteWei, 4400 + id)
  return {
    id,
    state: 'Open',
    maxCostWei: maxCostFromQuote(plan.quoteWei, plan.bufferBps),
    targetUnits: SINGLE_CHECK_UNITS,
    serviceFeeBps: 250,
    saleDeadline: nowSeconds + 7 * DAY,
    executeDeadline: nowSeconds + 14 * DAY,
    ticketsSold: 0,
    holders: [],
    plan,
    ethSpentWei: 0n,
    feePaidWei: 0n,
    blkchkMinted: 0n,
    acquiredTokenIds: [],
    claimedBy: [],
    refundReason: null,
    closedAt: null,
  }
}
