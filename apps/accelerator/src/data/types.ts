export type PoolState = 'Open' | 'Filled' | 'Distributed' | 'Refunding'

export type AcquisitionRoute = 'BuySingle' | 'CompositeLadder'

export type RefundReason = 'sale-deadline' | 'execute-deadline' | null

/** Checks Originals tier, expressed as the number of checks in the token. */
export type Tier = 80 | 40 | 20 | 10 | 5 | 4 | 1

/** One rung of the shopping list: every token bought at a given tier. */
export interface AcquisitionItem {
  tier: Tier
  tokenIds: number[]
  subtotalWei: bigint
}

export interface AcquisitionPlan {
  route: AcquisitionRoute
  /** The calculated cost before any buffer. */
  quoteWei: bigint
  /** 1000 = 10%. Applied to quoteWei to reach maxCostWei. */
  bufferBps: number
  /** Empty for BuySingle when the single is described by items[0]; see seed.ts. */
  items: AcquisitionItem[]
  /** $BLKCHK this plan is expected to mint. */
  resultingUnits: bigint
}

export interface Holder {
  address: string
  /** Resolved ENS name, or null to render a truncated address. */
  ens: string | null
  tickets: number
}

export interface Pool {
  id: number
  state: PoolState
  /** Immutable ETH ceiling. Ticket price is this divided by TICKETS. */
  maxCostWei: bigint
  /** Minimum $BLKCHK the sweep must produce. */
  targetUnits: bigint
  serviceFeeBps: number
  /** Unix seconds. */
  saleDeadline: number
  executeDeadline: number
  ticketsSold: number
  holders: Holder[]
  plan: AcquisitionPlan
  /** Set at execute; zero before. */
  ethSpentWei: bigint
  feePaidWei: bigint
  blkchkMinted: bigint
  /** Checks actually acquired by the sweep. Indicative only — exchange() can remove them. */
  acquiredTokenIds: number[]
  /** Addresses that have already claimed. */
  claimedBy: string[]
  refundReason: RefundReason
  /** Unix seconds the pool reached Distributed or Refunding. */
  closedAt: number | null
}

/** One wallet's stake in one pool, as the UI needs it. */
export interface Position {
  poolId: number
  tickets: number
  ethInWei: bigint
  /** Expected while Open/Filled, actual once Distributed, zero if Refunding (nothing was ever minted). */
  unitsWei: bigint
  /** Still withdrawable. Zero once claimed, exactly as the contract would report. */
  claimableEthWei: bigint
  /** What this position already withdrew. Zero until claimed. */
  claimedEthWei: bigint
  claimed: boolean
  claimable: boolean
}
