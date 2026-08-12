import { describe, it, expect } from 'vitest'
import { SINGLE_CHECK_UNITS, BLKCHK_MAX_SUPPLY } from './constants'
import type { Pool } from './types'
import {
  ticketPriceWei, raisedWei, ticketsRemaining, expectedUnits, claimableUnits,
  surplusWei, refundPerTicketWei, claimableEthWei, bufferWei, ledgerTotals,
  maxCostFromQuote, poolsRemainingEver,
} from './math'

const ETH = 1_000_000_000_000_000_000n

function pool(over: Partial<Pool> = {}): Pool {
  return {
    id: 7,
    state: 'Open',
    maxCostWei: 7n * ETH + 680_000_000_000_000_000n, // 7.68 ETH
    targetUnits: SINGLE_CHECK_UNITS,
    serviceFeeBps: 250,
    saleDeadline: 2_000_000_000,
    executeDeadline: 2_000_600_000,
    ticketsSold: 69,
    holders: [
      { address: '0xaaa1', ens: 'vv.eth', tickets: 20 },
      { address: '0xbbb2', ens: null, tickets: 14 },
      { address: '0xccc3', ens: 'harsh.eth', tickets: 9 },
      { address: '0xddd4', ens: null, tickets: 26 },
    ],
    plan: {
      route: 'CompositeLadder',
      quoteWei: 6n * ETH + 980_000_000_000_000_000n, // 6.98 ETH
      bufferBps: 1000,
      items: [],
      resultingUnits: SINGLE_CHECK_UNITS,
    },
    ethSpentWei: 0n,
    feePaidWei: 0n,
    blkchkMinted: 0n,
    acquiredTokenIds: [],
    claimedBy: [],
    refundReason: null,
    closedAt: null,
    ...over,
  }
}

describe('ticketPriceWei', () => {
  it('is one hundredth of the ceiling', () => {
    expect(ticketPriceWei(pool())).toBe(76_800_000_000_000_000n) // 0.0768 ETH
  })
})

describe('raisedWei', () => {
  it('is ticket price times tickets sold', () => {
    expect(raisedWei(pool())).toBe(76_800_000_000_000_000n * 69n)
  })
})

describe('ticketsRemaining', () => {
  it('counts down from one hundred', () => {
    expect(ticketsRemaining(pool())).toBe(31)
    expect(ticketsRemaining(pool({ ticketsSold: 100 }))).toBe(0)
  })
})

describe('expectedUnits', () => {
  it('is the pro rata share of the target', () => {
    expect(expectedUnits(pool(), 20)).toBe(3_125_000_000_000_000n) // 0.003125
    expect(expectedUnits(pool(), 9)).toBe(1_406_250_000_000_000n)  // 0.00140625
  })

  it('sums across a full pool to at most the target', () => {
    const p = pool()
    const total = p.holders.reduce((a, h) => a + expectedUnits(p, h.tickets), 0n)
    expect(total).toBeLessThanOrEqual(p.targetUnits)
  })
})

describe('claimableUnits', () => {
  it('divides what was actually minted, not the target', () => {
    const p = pool({ state: 'Distributed', blkchkMinted: SINGLE_CHECK_UNITS })
    expect(claimableUnits(p, 20)).toBe(3_125_000_000_000_000n)
  })

  it('is zero before distribution', () => {
    expect(claimableUnits(pool(), 20)).toBe(0n)
  })
})

describe('surplusWei and refunds', () => {
  const distributed = pool({
    state: 'Distributed',
    ticketsSold: 100,
    ethSpentWei: 6n * ETH + 500_000_000_000_000_000n, // 6.5 spent
    feePaidWei: 162_500_000_000_000_000n,             // 2.5% of 6.5
    blkchkMinted: SINGLE_CHECK_UNITS,
  })

  it('surplus is ceiling minus spend minus fee', () => {
    expect(surplusWei(distributed)).toBe(1_017_500_000_000_000_000n) // 1.0175 ETH
  })

  it('refund per ticket is the surplus split one hundred ways', () => {
    expect(refundPerTicketWei(distributed)).toBe(10_175_000_000_000_000n)
  })

  it('a distributed pool refunds the surplus share', () => {
    expect(claimableEthWei(distributed, 20)).toBe(203_500_000_000_000_000n)
  })

  it('a refunding pool returns the full ticket price', () => {
    const refunding = pool({ state: 'Refunding', refundReason: 'sale-deadline' })
    expect(claimableEthWei(refunding, 20)).toBe(76_800_000_000_000_000n * 20n)
  })

  it('an open pool has nothing claimable', () => {
    expect(claimableEthWei(pool(), 20)).toBe(0n)
  })
})

describe('bufferWei', () => {
  it('is the gap between the quote and the ceiling', () => {
    expect(bufferWei(pool())).toBe(700_000_000_000_000_000n) // 7.68 − 6.98
  })
})

describe('maxCostFromQuote', () => {
  it('applies the composite buffer and stays divisible by TICKETS', () => {
    const max = maxCostFromQuote(6n * ETH + 980_000_000_000_000_000n, 1000)
    expect(max).toBe(7_678_000_000_000_000_000n)
    expect(max % 100n).toBe(0n)
  })

  it('applies the thinner single-check buffer', () => {
    const max = maxCostFromQuote(6n * ETH + 980_000_000_000_000_000n, 300)
    expect(max).toBe(7_189_400_000_000_000_000n)
    expect(max % 100n).toBe(0n)
  })

  it('rounds up to a multiple of TICKETS when the buffer leaves dust', () => {
    const max = maxCostFromQuote(999n, 300)
    expect(max % 100n).toBe(0n)
    expect(max).toBeGreaterThanOrEqual(999n)
  })
})

describe('ledgerTotals', () => {
  it('sums tickets, units and eth across holders (Open: expected units)', () => {
    const t = ledgerTotals(pool())
    expect(t).toEqual({
      tickets: 69,
      units: 10_781_250_000_000_000n, // 0.01078125 — pro rata of targetUnits
      ethIn: 76_800_000_000_000_000n * 69n,
    })
  })

  it('uses actual minted units, not the target, once Distributed', () => {
    // blkchkMinted deliberately differs from targetUnits (SINGLE_CHECK_UNITS) so
    // this fails if the code falls back to expectedUnits instead of actual.
    const t = ledgerTotals(pool({ state: 'Distributed', blkchkMinted: 20_000_000_000_000_000n }))
    expect(t).toEqual({
      tickets: 69,
      units: 13_800_000_000_000_000n, // sum of (20e15/100)*[20,14,9,26]
      ethIn: 76_800_000_000_000_000n * 69n,
    })
  })

  it('zeroes the units total for a Refunding pool, which minted nothing', () => {
    // blkchkMinted is 0n by default — nothing was ever swept for this pool.
    const t = ledgerTotals(pool({ state: 'Refunding', refundReason: 'sale-deadline' }))
    expect(t).toEqual({
      tickets: 69,
      units: 0n,
      ethIn: 76_800_000_000_000_000n * 69n,
    })
  })
})

describe('poolsRemainingEver', () => {
  it('is headroom divided by the per-pool target', () => {
    const headroom = BLKCHK_MAX_SUPPLY - 46_386_718_750_000_000n
    expect(poolsRemainingEver(headroom, SINGLE_CHECK_UNITS)).toBe(61)
  })

  it('is zero when headroom cannot cover one pool', () => {
    expect(poolsRemainingEver(1n, SINGLE_CHECK_UNITS)).toBe(0)
  })
})
