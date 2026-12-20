import { describe, expect, it } from 'vitest'
import { summarizePool } from '../packages/shared/src/accelerator/poolSummary'
import { WINDOW_SECONDS } from '../packages/shared/src/accelerator/constants'
import { requiredWei } from '../packages/shared/src/accelerator/math'
import type { AcquisitionPlan, Pool } from '../packages/shared/src/accelerator/types'

const ETH = 10n ** 18n

function pool(over: Partial<Pool>): Pool {
  return {
    id: 1,
    state: 'Inactive',
    targetUnits: 0n,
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
    ...over,
  } as Pool
}

const plan = { route: 'BuySingle', quoteWei: 7n * ETH, bufferBps: 300, items: [], resultingUnits: 0n } as AcquisitionPlan

describe('summarizePool', () => {
  it('idle when there is no pool', () => {
    const s = summarizePool(null, plan, 1000)
    expect(s.phase).toBe('idle')
    expect(s.raisedWei).toBe(0n)
    expect(s.secondsLeft).toBeNull()
  })

  it('idle when the current pool is Inactive', () => {
    expect(summarizePool(pool({}), plan, 1000).phase).toBe('idle')
  })

  it('live with seconds left', () => {
    const s = summarizePool(
      pool({ state: 'Active', activatedAt: 1000, totalDepositedWei: 2n * ETH, holders: [{ address: 'a', ens: null, depositedWei: 2n * ETH }] }),
      plan,
      1000 + 3600,
    )
    expect(s.phase).toBe('live')
    expect(s.endsAt).toBe(1000 + WINDOW_SECONDS)
    expect(s.secondsLeft).toBe(WINDOW_SECONDS - 3600)
    expect(s.raisedWei).toBe(2n * ETH)
    expect(s.holders).toBe(1)
  })

  it('expired window reads as window-closed, never a negative countdown', () => {
    const s = summarizePool(pool({ state: 'Active', activatedAt: 1000 }), plan, 1000 + WINDOW_SECONDS + 5)
    expect(s.phase).toBe('window-closed')
    expect(s.secondsLeft).toBeNull()
  })

  it('needed is requiredWei(plan)', () => {
    expect(summarizePool(pool({ state: 'Active', activatedAt: 1 }), plan, 2).neededWei).toBe(requiredWei(plan))
    expect(summarizePool(pool({}), null, 2).neededWei).toBeNull()
  })

  it('maps Distributed and Refunding through', () => {
    expect(summarizePool(pool({ state: 'Distributed' }), plan, 1).phase).toBe('distributed')
    expect(summarizePool(pool({ state: 'Refunding' }), plan, 1).phase).toBe('refunding')
  })
})

import { liveSummary } from '../packages/shared/src/accelerator/poolSummary'

describe('liveSummary (countdown between polls)', () => {
  const live = { phase: 'live' as const, poolId: 1, raisedWei: 0n, neededWei: null, endsAt: 100, secondsLeft: 50, holders: 0 }
  it('ticks down from when it was loaded on a real clock', () => {
    expect(liveSummary(live, 0, 10_000, true).secondsLeft).toBe(40)
  })
  it('does not tick on a frozen (mock) clock, so it never jumps back on re-poll', () => {
    expect(liveSummary(live, 0, 10_000, false).secondsLeft).toBe(50)
  })
  it('flips to window-closed instead of going negative', () => {
    expect(liveSummary(live, 0, 60_000, true).phase).toBe('window-closed')
  })
})
