export type PoolState = 'Inactive' | 'Active' | 'Distributed' | 'Refunding'

export type AcquisitionRoute = 'BuySingle' | 'CompositeLadder'

/**
 * Live, derived, never stored. A pool's funding is a comparison against a
 * quote that keeps moving, so it can go 'funded' and then back to 'short'
 * without the pool changing state.
 *
 * 'blocked' means funded, but the last execution attempt found a listing gone
 * or repriced. The pool stays Active and re-quotes.
 */
export type FundingStatus = 'short' | 'funded' | 'blocked'

/** Only one way out of Active other than execution now: the window running out. */
export type RefundReason = 'window-expired' | null

/** Checks Originals tier, expressed as the number of checks in the token. */
export type Tier = 80 | 40 | 20 | 10 | 5 | 4 | 1

/** One rung of the shopping list: every token bought at a given tier. */
export interface AcquisitionItem {
  tier: Tier
  tokenIds: number[]
  subtotalWei: bigint
}

export interface AcquisitionPlan {
  /**
   * Derived, not chosen: 'BuySingle' when the cheapest answer is one tier-1
   * token, 'CompositeLadder' otherwise. It selects the buffer and labels the
   * UI; nothing sets it.
   */
  route: AcquisitionRoute
  /** The calculated cost before any buffer. */
  quoteWei: bigint
  /** 1000 = 10%. Applied to quoteWei to reach the funding target. */
  bufferBps: number
  items: AcquisitionItem[]
  /** $BLKCHK this plan is expected to mint. */
  resultingUnits: bigint
}

export interface Holder {
  address: string
  /** Resolved ENS name, or null to render a truncated address. */
  ens: string | null
  depositedWei: bigint
}

export interface Pool {
  id: number
  state: PoolState
  /** Minimum $BLKCHK the sweep must produce. */
  targetUnits: bigint
  /** Unix seconds of the first deposit. null while Inactive. */
  activatedAt: number | null
  totalDepositedWei: bigint
  holders: Holder[]
  /**
   * Snapshotted at execution. null until then — while Inactive or Active the
   * plan is derived live from the market and must not be read from here.
   */
  executedPlan: AcquisitionPlan | null
  ethSpentWei: bigint
  /**
   * What the pool repaid whoever sent the sweep, for gas. Comes out of the
   * unspent ETH before it is shared, exactly as `claim` computes it. Absent in
   * the mock, where nobody pays gas.
   */
  executorRefundWei?: bigint
  blkchkMinted: bigint
  /** 1% of blkchkMinted, plus pro-rata truncation dust. */
  feeUnits: bigint
  acquiredTokenIds: number[]
  /** The surviving token after the ladder. Known before execution. */
  finalTokenId: number | null
  /** Colour of the produced check, 0..79. Recorded at execution. */
  finalColorIndex: number | null
  /** Addresses that have already claimed. */
  claimedBy: string[]
  refundReason: RefundReason
  /** Unix seconds the pool reached Distributed or Refunding. */
  closedAt: number | null

  /**
   * The funding target when the pool closed, and the highest raised/target
   * ratio it ever reached, in basis points (8900 = 89%).
   *
   * Neither can be reconstructed after the fact: the target floats hour by
   * hour, so a closed pool's goal history is gone unless it was sampled while
   * the pool was live. In production these are indexer state, not chain state
   * — the contract never knows a target (see spec 3). The mock maintains them
   * so the history UI can be built against real shapes.
   *
   * They exist to keep two failures apart: a pool that expired at 89% of its
   * goal lost to a moving market, and must not read like one nobody wanted.
   */
  goalAtCloseWei: bigint | null
  peakFundingBps: number
}

/** One wallet's stake in one pool, as the UI needs it. */
export interface Position {
  poolId: number
  depositedWei: bigint
  /** Expected while Active, actual once Distributed, zero if Refunding. */
  unitsWei: bigint
  /** Still withdrawable. Zero once claimed, exactly as the contract reports. */
  claimableEthWei: bigint
  /** What this position already withdrew. Zero until claimed. */
  claimedEthWei: bigint
  claimed: boolean
  claimable: boolean
}
