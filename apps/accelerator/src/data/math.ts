import { TICKETS } from './constants'
import type { Pool } from './types'

/**
 * Every function here mirrors BlackCheckAccelerator exactly, including integer
 * truncation. If one of these disagrees with the contract, one of them is wrong —
 * that is what math.test.ts exists to catch.
 */

/** Price of one ticket: 1% of the pool's ceiling. */
export function ticketPriceWei(p: Pool): bigint {
  return p.maxCostWei / TICKETS
}

/** ETH contributed so far. */
export function raisedWei(p: Pool): bigint {
  return ticketPriceWei(p) * BigInt(p.ticketsSold)
}

export function ticketsRemaining(p: Pool): number {
  return Number(TICKETS) - p.ticketsSold
}

/** Pro rata share of the *target*, for display while a pool is still filling. */
export function expectedUnits(p: Pool, tickets: number): bigint {
  return (p.targetUnits * BigInt(tickets)) / TICKETS
}

/** Pro rata share of what was *actually* minted. Zero before distribution. */
export function claimableUnits(p: Pool, tickets: number): bigint {
  if (p.state !== 'Distributed') return 0n
  return (p.blkchkMinted * BigInt(tickets)) / TICKETS
}

/** Ceiling minus what the sweep spent and the fee taken — the refundable remainder. */
export function surplusWei(p: Pool): bigint {
  if (p.state !== 'Distributed') return 0n
  return p.maxCostWei - p.ethSpentWei - p.feePaidWei
}

export function refundPerTicketWei(p: Pool): bigint {
  return surplusWei(p) / TICKETS
}

/**
 * ETH a holder can withdraw. A distributed pool pays the unspent surplus; a
 * refunding pool returns the full ticket price and charges no fee.
 */
export function claimableEthWei(p: Pool, tickets: number): bigint {
  if (p.state === 'Distributed') {
    return (surplusWei(p) * BigInt(tickets)) / TICKETS
  }
  if (p.state === 'Refunding') {
    return ticketPriceWei(p) * BigInt(tickets)
  }
  return 0n
}

/** The disclosed headroom between the quote and the ceiling. */
export function bufferWei(p: Pool): bigint {
  return p.maxCostWei - p.plan.quoteWei
}

/**
 * Ceiling for a given quote and buffer, rounded up to a multiple of TICKETS so
 * the contract's `maxCostWei % TICKETS == 0` requirement holds and ticket price
 * is exact.
 */
export function maxCostFromQuote(quoteWei: bigint, bufferBps: number): bigint {
  const withBuffer = (quoteWei * BigInt(10_000 + bufferBps)) / 10_000n
  const remainder = withBuffer % TICKETS
  return remainder === 0n ? withBuffer : withBuffer + (TICKETS - remainder)
}

export interface LedgerTotals {
  tickets: number
  units: bigint
  ethIn: bigint
}

/** Column totals for the holder ledger. Sums per-holder values rather than
 *  recomputing from ticketsSold, so the totals row proves the rows add up. */
export function ledgerTotals(p: Pool): LedgerTotals {
  const price = ticketPriceWei(p)
  // Refunding pools never swept, so they belong with Distributed here too:
  // claimableUnits is 0n for anything but Distributed, so this yields an
  // honest zero instead of a pro-rata "expected" total for units that will
  // never be minted.
  const settled = p.state === 'Distributed' || p.state === 'Refunding'
  return p.holders.reduce<LedgerTotals>(
    (acc, h) => ({
      tickets: acc.tickets + h.tickets,
      units: acc.units + (settled ? claimableUnits(p, h.tickets) : expectedUnits(p, h.tickets)),
      ethIn: acc.ethIn + price * BigInt(h.tickets),
    }),
    { tickets: 0, units: 0n, ethIn: 0n },
  )
}

/** How many more pools can ever run, given remaining $BLKCHK supply. */
export function poolsRemainingEver(headroomWei: bigint, perPoolUnits: bigint): number {
  if (perPoolUnits === 0n) return 0
  return Number(headroomWei / perPoolUnits)
}
