import { describe, expect, it } from 'vitest'
import {
  claimableEthWei,
  claimableUnits,
  feeUnitsFor,
  feeUnitsWithDust,
  fundingBps,
  fundingStatus,
  minDepositWei,
  distributableUnits,
  requiredWei,
  sharePpm,
  surplusWei,
  windowEndsAt,
} from './math'
import { SINGLE_CHECK_UNITS, WINDOW_SECONDS } from './constants'
import type { AcquisitionPlan, Holder, Pool } from './types'

const ETH = 10n ** 18n

function plan(quoteWei: bigint, bufferBps = 1000): AcquisitionPlan {
  return {
    route: 'CompositeLadder',
    quoteWei,
    bufferBps,
    items: [],
    resultingUnits: SINGLE_CHECK_UNITS,
  }
}

function pool(over: Partial<Pool> = {}): Pool {
  const holders = over.holders ?? []
  return {
    id: 1,
    state: 'Active',
    targetUnits: SINGLE_CHECK_UNITS,
    activatedAt: 1_000,
    totalDepositedWei: holders.reduce((s, h) => s + h.depositedWei, 0n),
    holders,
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
    ...over,
  }
}

const holder = (address: string, depositedWei: bigint): Holder => ({ address, ens: null, depositedWei })

/** Settle a pool the way the store will: mint, then fold dust into the fee. */
function distributed(holders: Holder[], ethSpentWei: bigint, minted = SINGLE_CHECK_UNITS): Pool {
  const base = pool({ holders, state: 'Distributed', ethSpentWei, blkchkMinted: minted })
  return { ...base, feeUnits: feeUnitsWithDust(base, minted) }
}

// ── Funding ──────────────────────────────────────────────────────────────────

describe('funding', () => {
  it('adds the buffer to the quote', () => {
    expect(requiredWei(plan(10n * ETH, 1000))).toBe(11n * ETH)
    expect(requiredWei(plan(10n * ETH, 300))).toBe((103n * ETH) / 10n)
  })

  it('sets the minimum deposit at a fixed amount, not a share of the target', () => {
    // The contract cannot see the target — the quote lives off-chain — so the
    // floor is set once at deploy and is immutable. A target ten times larger
    // does not move it.
    expect(minDepositWei()).toBe(50_000_000_000_000_000n) // 0.05 ETH
    expect(minDepositWei()).toBe(minDepositWei())
  })

  it('reads short below the target and funded at or above it', () => {
    const p = plan(10n * ETH)
    expect(fundingStatus(pool({ holders: [holder('0xa', 10n * ETH)] }), p, false)).toBe('short')
    expect(fundingStatus(pool({ holders: [holder('0xa', 11n * ETH)] }), p, false)).toBe('funded')
    expect(fundingStatus(pool({ holders: [holder('0xa', 12n * ETH)] }), p, false)).toBe('funded')
  })

  it('reports blocked regardless of how well funded it is', () => {
    const p = plan(10n * ETH)
    expect(fundingStatus(pool({ holders: [holder('0xa', 99n * ETH)] }), p, true)).toBe('blocked')
  })

  it('regresses from funded to short when the quote rises', () => {
    // The state machine's least obvious transition: a sniped listing pushes the
    // quote up, and a pool that was funded is short again without changing
    // state. Funding is a live comparison, never a stored flag.
    const funded = pool({ holders: [holder('0xa', 11n * ETH)] })
    expect(fundingStatus(funded, plan(10n * ETH), false)).toBe('funded')
    expect(fundingStatus(funded, plan(12n * ETH), false)).toBe('short')
    expect(funded.state).toBe('Active')
  })

  it('reports progress in basis points, including overshoot', () => {
    const p = plan(10n * ETH) // target 11 ETH
    expect(fundingBps(pool({ holders: [holder('0xa', 11n * ETH / 2n)] }), p)).toBe(5_000)
    expect(fundingBps(pool({ holders: [holder('0xa', 22n * ETH)] }), p)).toBe(20_000)
  })
})

// ── The fee and pro-rata ─────────────────────────────────────────────────────

describe('fee', () => {
  it('is 1% of what was minted', () => {
    expect(feeUnitsFor(SINGLE_CHECK_UNITS)).toBe(SINGLE_CHECK_UNITS / 100n)
  })

  it('leaves a single depositor exactly 99%', () => {
    const p = distributed([holder('0xa', 5n * ETH)], 4n * ETH)
    expect(claimableUnits(p, 5n * ETH)).toBe((SINGLE_CHECK_UNITS * 99n) / 100n)
    expect(p.feeUnits).toBe(SINGLE_CHECK_UNITS / 100n)
  })

  it('never charges a fee in ETH', () => {
    // A Refunding pool returns every deposit whole — there is no ETH-
    // denominated fee anywhere in this model.
    const p = pool({ holders: [holder('0xa', 3n * ETH)], state: 'Refunding' })
    expect(claimableEthWei(p, 3n * ETH)).toBe(3n * ETH)
  })

  it("takes the executor's gas refund out of the surplus, as claim() does", () => {
    // Contract: surplus = totalDepositedWei - ethSpentWei - executorRefundWei.
    const p = { ...distributed([holder('0xa', 5n * ETH)], 4n * ETH), executorRefundWei: ETH / 4n }
    expect(surplusWei(p)).toBe(ETH - ETH / 4n)
    expect(claimableEthWei(p, 5n * ETH)).toBe(ETH - ETH / 4n)
  })
})

describe('pro-rata sums', () => {
  // Deterministic PRNG so a failure is reproducible.
  function rng(seed: number) {
    let s = seed
    return () => {
      s |= 0
      s = (s + 0x6d2b79f5) | 0
      let t = Math.imul(s ^ (s >>> 15), 1 | s)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }

  const sets = Array.from({ length: 100 }, (_, trial) => {
    const rand = rng(0xd15ea5e + trial)
    const n = 1 + Math.floor(rand() * 40)
    return Array.from({ length: n }, (_, i) =>
      // Deliberately awkward amounts: truncation only shows up on ragged sums.
      holder(`0x${i.toString(16)}`, BigInt(Math.floor(rand() * 1e18)) + 1n),
    )
  })

  it('distributes every minted unit — units plus fee reconcile exactly', () => {
    for (const holders of sets) {
      const p = distributed(holders, 0n)
      const distributedUnits = holders.reduce((s, h) => s + claimableUnits(p, h.depositedWei), 0n)
      expect(distributedUnits + p.feeUnits).toBe(p.blkchkMinted)
      // The fee absorbs the dust, so it is never *less* than the nominal 1%.
      expect(p.feeUnits).toBeGreaterThanOrEqual(feeUnitsFor(p.blkchkMinted))
      // The pot pro-rata divides is the nominal net; the fee is that nominal
      // fee plus the dust the truncated shares left behind.
      expect(distributableUnits(p)).toBe(p.blkchkMinted - feeUnitsFor(p.blkchkMinted))
    }
  })

  it('refunds every wei of a refunding pool', () => {
    for (const holders of sets) {
      const p = pool({ holders, state: 'Refunding' })
      const refunded = holders.reduce((s, h) => s + claimableEthWei(p, h.depositedWei), 0n)
      expect(refunded).toBe(p.totalDepositedWei)
    }
  })

  it('leaves at most one wei per holder of ETH surplus dust', () => {
    // Documented, not fixed: surplus truncation dust stays in the contract.
    for (const holders of sets) {
      const total = holders.reduce((s, h) => s + h.depositedWei, 0n)
      const spent = total / 2n
      const p = distributed(holders, spent)
      const paid = holders.reduce((s, h) => s + claimableEthWei(p, h.depositedWei), 0n)
      const dust = surplusWei(p) - paid
      expect(dust).toBeGreaterThanOrEqual(0n)
      expect(dust).toBeLessThanOrEqual(BigInt(holders.length))
    }
  })
})

// ── Shares and window ────────────────────────────────────────────────────────

describe('shares', () => {
  it('reports a share in parts per million', () => {
    const p = pool({ holders: [holder('0xa', 1n * ETH), holder('0xb', 3n * ETH)] })
    expect(sharePpm(p, 1n * ETH)).toBe(250_000)
    expect(sharePpm(p, 3n * ETH)).toBe(750_000)
  })

  it('is zero for an empty pool rather than dividing by zero', () => {
    expect(sharePpm(pool(), 1n * ETH)).toBe(0)
    expect(claimableUnits(pool({ state: 'Distributed' }), 1n * ETH)).toBe(0n)
  })
})

describe('window', () => {
  it('has no end until the first deposit activates it', () => {
    expect(windowEndsAt(pool({ activatedAt: null, state: 'Inactive' }), WINDOW_SECONDS)).toBeNull()
  })

  it('ends 72 hours after activation', () => {
    expect(windowEndsAt(pool({ activatedAt: 1_000 }), WINDOW_SECONDS)).toBe(1_000 + 3 * 86_400)
  })
})
