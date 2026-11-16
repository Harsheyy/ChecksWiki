import { FEE_BPS_UNITS, MIN_DEPOSIT_WEI } from './constants'
import type { AcquisitionPlan, FundingStatus, Pool } from './types'

/**
 * Every function here mirrors BlackCheckAccelerator exactly, including integer
 * truncation. If one of these disagrees with the contract, one of them is
 * wrong — that is what math.test.ts exists to catch.
 *
 * Shares are denominated in wei contributed, not tickets. There is no ticket
 * price and no ETH-denominated fee: the service fee is 1% of the $BLKCHK
 * minted, so a Refunding pool returns every deposit whole.
 */

/** ETH the pool must hold to execute: the quote plus its route's buffer. */
export function requiredWei(plan: AcquisitionPlan): bigint {
  return (plan.quoteWei * BigInt(10_000 + plan.bufferBps)) / 10_000n
}

/**
 * The smallest deposit that may *open* a position.
 *
 * A fixed amount, not a share of the target: the contract sets it once at
 * deploy and it is `immutable`, because the target lives off-chain and the
 * contract never learns it. It therefore does not move when the quote moves,
 * and a first deposit sized against an older quote cannot go stale.
 *
 * Top-ups are exempt; see `store.deposit`.
 */
export function minDepositWei(): bigint {
  return MIN_DEPOSIT_WEI
}

/**
 * Funding is a live comparison against a moving target, never a stored flag.
 * It can read 'funded' and then 'short' again when the quote rises — the state
 * machine's least obvious transition, and the one the tests pin down.
 */
export function fundingStatus(pool: Pool, plan: AcquisitionPlan, blocked: boolean): FundingStatus {
  if (blocked) return 'blocked'
  return pool.totalDepositedWei >= requiredWei(plan) ? 'funded' : 'short'
}

/** How far past (or short of) the target the pool is, in basis points. */
export function fundingBps(pool: Pool, plan: AcquisitionPlan): number {
  const required = requiredWei(plan)
  if (required === 0n) return 0
  return Number((pool.totalDepositedWei * 10_000n) / required)
}

/** The service fee: 1% of minted supply. Dust is added on top; see feeUnits. */
export function feeUnitsFor(minted: bigint): bigint {
  return (minted * BigInt(FEE_BPS_UNITS)) / 10_000n
}

/**
 * The pot pro-rata divides: what was minted, less the nominal 1% fee.
 *
 * Deliberately *not* `blkchkMinted - feeUnits`. `feeUnits` is the nominal fee
 * **plus truncation dust** (see feeUnitsWithDust), and dividing a pot that has
 * already been reduced by the dust makes every share slightly too small — the
 * shares and the fee then fail to add back up to what was minted. The pot and
 * the fee must be derived from the same number, and this is that number.
 */
export function distributableUnits(pool: Pool): bigint {
  return pool.blkchkMinted - feeUnitsFor(pool.blkchkMinted)
}

/**
 * Pro-rata share of the distributable pot. Zero before distribution — a
 * Refunding pool never minted anything, so there is nothing to divide.
 */
export function claimableUnits(pool: Pool, depositedWei: bigint): bigint {
  if (pool.state !== 'Distributed') return 0n
  if (pool.totalDepositedWei === 0n) return 0n
  return (distributableUnits(pool) * depositedWei) / pool.totalDepositedWei
}

/** Pro-rata share of the target, for display while a pool is still funding. */
export function expectedUnits(pool: Pool, plan: AcquisitionPlan, depositedWei: bigint): bigint {
  if (pool.totalDepositedWei === 0n) return 0n
  const projected = plan.resultingUnits - feeUnitsFor(plan.resultingUnits)
  return (projected * depositedWei) / pool.totalDepositedWei
}

/**
 * Deposits the sweep did not spend, less the executor's gas refund — the same
 * `totalDepositedWei - ethSpentWei - executorRefundWei` the contract's `claim`
 * divides. Refunded pro-rata after distribution.
 */
export function surplusWei(pool: Pool): bigint {
  if (pool.state !== 'Distributed') return 0n
  return pool.totalDepositedWei - pool.ethSpentWei - (pool.executorRefundWei ?? 0n)
}

/**
 * ETH a holder can withdraw. A distributed pool pays the unspent surplus; a
 * refunding pool returns the deposit whole — no fee is ever charged in ETH.
 */
export function claimableEthWei(pool: Pool, depositedWei: bigint): bigint {
  if (pool.state === 'Distributed') {
    if (pool.totalDepositedWei === 0n) return 0n
    return (surplusWei(pool) * depositedWei) / pool.totalDepositedWei
  }
  if (pool.state === 'Refunding') return depositedWei
  return 0n
}

/**
 * $BLKCHK truncation dust, folded into the fee so minted units reconcile
 * exactly: `Σ claimableUnits + feeUnits === blkchkMinted`, always.
 *
 * ETH surplus dust — at most one wei per holder — is deliberately left in the
 * contract rather than special-cased. Recording it here makes it a known
 * quantity rather than an unexplained residue; recovering it is out of scope.
 */
export function feeUnitsWithDust(pool: Pool, minted: bigint): bigint {
  if (pool.totalDepositedWei === 0n) return minted
  const pot = minted - feeUnitsFor(minted)
  const distributed = pool.holders.reduce(
    (sum, h) => sum + (pot * h.depositedWei) / pool.totalDepositedWei,
    0n,
  )
  return minted - distributed
}

export interface LedgerTotals {
  depositedWei: bigint
  units: bigint
  sharePpm: number
}

/**
 * Column totals for the holder ledger. Sums per-holder values rather than
 * recomputing from totalDepositedWei, so the totals row proves the rows add up.
 */
export function ledgerTotals(pool: Pool, plan: AcquisitionPlan | null): LedgerTotals {
  // Refunding pools never swept, so they belong with Distributed here:
  // claimableUnits is 0n for anything but Distributed, which yields an honest
  // zero instead of a pro-rata "expected" total for units never minted.
  const settled = pool.state === 'Distributed' || pool.state === 'Refunding'
  return pool.holders.reduce<LedgerTotals>(
    (acc, h) => ({
      depositedWei: acc.depositedWei + h.depositedWei,
      units:
        acc.units +
        (settled
          ? claimableUnits(pool, h.depositedWei)
          : plan
            ? expectedUnits(pool, plan, h.depositedWei)
            : 0n),
      sharePpm: acc.sharePpm + sharePpm(pool, h.depositedWei),
    }),
    { depositedWei: 0n, units: 0n, sharePpm: 0 },
  )
}

/** A holder's share of the pool, in parts per million. */
export function sharePpm(pool: Pool, depositedWei: bigint): number {
  if (pool.totalDepositedWei === 0n) return 0
  return Number((depositedWei * 1_000_000n) / pool.totalDepositedWei)
}

/** Unix seconds the funding window closes, or null while Inactive. */
export function windowEndsAt(pool: Pool, windowSeconds: number): number | null {
  return pool.activatedAt === null ? null : pool.activatedAt + windowSeconds
}

/** How many more pools can ever run, given remaining $BLKCHK supply. */
export function poolsRemainingEver(headroomWei: bigint, perPoolUnits: bigint): number {
  if (perPoolUnits === 0n) return 0
  return Number(headroomWei / perPoolUnits)
}
