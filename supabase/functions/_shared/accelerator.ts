/**
 * What both accelerator functions must agree on.
 *
 * `sync-accelerator` records the funding target a pool was chasing;
 * `sweep-accelerator` decides whether a pool has reached it. If these computed
 * the target differently the indexer would show a pool at 103% that the bot
 * refused to sweep, and nothing would say which of them was wrong.
 */
import { parseAbi } from 'https://esm.sh/viem@2.21.55'

export const acceleratorAbi = parseAbi([
  'function currentPoolId() view returns (uint256)',
  'function getPool(uint256 poolId) view returns ((uint8 state, uint64 activatedAt, uint64 closedAt, uint256 totalDepositedWei, uint256 ethSpentWei, uint256 executorRefundWei, uint256 blkchkMinted, uint256 feeUnits, uint256 distributableUnits, uint256 finalTokenId) pool)',
  'function holders(uint256 poolId) view returns (address[])',
  'function depositedWei(uint256 poolId, address who) view returns (uint256)',
  'function claimed(uint256 poolId, address who) view returns (bool)',
  'function windowEndsAt(uint256 poolId) view returns (uint256)',
  'function execute(bytes[] seaportCalls, uint256[] seaportValues, uint256[] tokenWorksIds, uint256[] tokenWorksPrices, uint256[] tokenIds)',
  'function expire()',
  // The custom errors, so a failed simulation says WHY. An unattended bot's
  // logs are the only window into why a funded pool is not being swept, and
  // "0x3f9a3b48" is not an explanation. CallFailed(0) is.
  'error WrongState()',
  'error WindowClosed()',
  'error WindowStillOpen()',
  'error BelowMinimum()',
  'error NothingToClaim()',
  'error AlreadyClaimed()',
  'error NotOwned(uint256 tokenId)',
  'error MintTooSmall(uint256 minted)',
  'error LadderStalled()',
  'error CallFailed(uint256 index)',
  'error BadTarget()',
  'error Overspend(uint256 cost, uint256 raised)',
])

export const tokenStrategyAbi = parseAbi([
  'function nftForSale(uint256 tokenId) view returns (uint256)',
])

export const TOKEN_STRATEGY = '0x2090Dc81F42f6ddD8dEaCE0D3C3339017417b0Dc' as const

/** Index matches the contract's State enum exactly. One vocabulary, no mapping. */
export const STATUS = ['Inactive', 'Active', 'Distributed', 'Refunding'] as const

/** Buffers over the quote, by route. Mirrors apps/accelerator/src/data/constants.ts. */
export const BUFFER_BPS_COMPOSITE = 1000n
export const BUFFER_BPS_SINGLE = 300n

export interface Snapshot {
  cheapest_single_price: number | null
  cheapest_single_token_id: number | null
  optimal_combination_no_editions_cost: number | null
  optimal_combination_no_editions: { items?: Array<{ tokenId: number }> } | null
}

export interface Plan {
  route: 'CompositeLadder' | 'BuySingle'
  quoteWei: bigint
  /** The funding target: the quote plus the route's buffer. */
  goalWei: bigint
  /** Every token the sweep must end up holding. */
  tokenIds: number[]
}

/**
 * ETH to wei, via gwei.
 *
 * Quantises to 1 gwei deliberately, identically to `toWei` in
 * apps/accelerator/src/data/useChecksData.ts. The reason to match is agreement
 * rather than precision: this is the number the page quoted a depositor, and
 * two conversions would target a figure nobody was ever shown.
 */
export function toWei(eth: number | null | undefined): bigint | null {
  if (eth === null || eth === undefined) return null
  return BigInt(Math.round(eth * 1e9)) * 1_000_000_000n
}

/**
 * The plan the app would pick, from the newest snapshot.
 *
 * `cheapestPlan` chooses by comparing the raw quotes and then applies that
 * route's buffer — 10% for a ladder, 3% for a single purchase. One buffer for
 * both would misstate the target every time buying beats building, which over
 * the last five weeks of snapshots was 81% of hours.
 */
export function planFromSnapshot(snap: Snapshot | null): Plan | null {
  if (!snap) return null

  const single = toWei(snap.cheapest_single_price)
  const composite = toWei(snap.optimal_combination_no_editions_cost)
  if (single === null && composite === null) return null

  const buildWins = composite !== null && (single === null || composite < single)

  if (buildWins) {
    const items = snap.optimal_combination_no_editions?.items ?? []
    if (items.length === 0) return null
    return {
      route: 'CompositeLadder',
      quoteWei: composite!,
      goalWei: (composite! * (10_000n + BUFFER_BPS_COMPOSITE)) / 10_000n,
      tokenIds: items.map((i) => i.tokenId),
    }
  }

  if (snap.cheapest_single_token_id === null) return null
  return {
    route: 'BuySingle',
    quoteWei: single!,
    goalWei: (single! * (10_000n + BUFFER_BPS_SINGLE)) / 10_000n,
    tokenIds: [snap.cheapest_single_token_id],
  }
}

/**
 * What a sweep will cost in gas, from the plan alone.
 *
 * Mirrors apps/accelerator/src/data/gas.ts, whose coefficients were measured on
 * a fork by contracts/test/AcceleratorSweepGas.t.sol. Used to decide whether
 * the sweep wallet can afford to send BEFORE asking the node to estimate,
 * because a node asked to estimate for a wallet that cannot cover gas fails in
 * a way that reads like a contract revert rather than an empty wallet.
 */
const BASE_SWEEP_GAS = 747_435n
const FILL_GAS = 170_000n
const COLD_TOUCH_GAS = 11_498n
const MERGE_BASE_GAS = 100_973n
/** Mixed-tier bags run ~7% over the fitted curve; 10% covers it. */
const MIXED_TIER_MARGIN_BPS = 1000n

/**
 * `expire` is a storage write, an event and opening the next pool. Held as a
 * generous constant rather than estimated: it is small either way, and the
 * point of the figure is only to check the wallet can cover it.
 */
export const EXPIRE_GAS = 100_000n

export function estimateSweepGas(tokens: number, fills: number): bigint {
  const merges = tokens > 1 ? BigInt(tokens) * COLD_TOUCH_GAS + BigInt(tokens - 1) * MERGE_BASE_GAS : 0n
  const raw = BASE_SWEEP_GAS + BigInt(fills) * FILL_GAS + merges
  return (raw * (10_000n + MIXED_TIER_MARGIN_BPS)) / 10_000n
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}
