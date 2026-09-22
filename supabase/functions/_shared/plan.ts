/**
 * The accelerator's decision logic, with no chain client in it.
 *
 * Deliberately free of viem so it can be imported by a test runner that cannot
 * resolve Deno's URL imports — see apps/accelerator/src/data/shared.test.ts,
 * which is what stops the gas constants here drifting from the ones the
 * frontend estimator uses.
 */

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
