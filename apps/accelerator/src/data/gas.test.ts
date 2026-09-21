import { describe, expect, it } from 'vitest'
import {
  breakEvenGasPriceWei,
  fundingTargetWei,
  mergeGas,
  sweepGas,
} from './gas'

const GWEI = 1_000_000_000n

/**
 * Measured by contracts/test/AcceleratorSweepGas.t.sol against real mainnet
 * tokens. These are the numbers this module is fitted to, and the reason this
 * file exists: a divergence between the estimator and the chain is a real
 * finding, the same way math.test.ts catches the contract's arithmetic drifting
 * from its TypeScript mirror.
 */
const MEASURED_MERGE_GAS: Array<[tokens: number, gas: number]> = [
  [8, 798_791],
  [16, 1_697_153],
  [32, 3_528_635],
  [64, 7_097_136],
]

describe('mergeGas', () => {
  it.each(MEASURED_MERGE_GAS)('predicts a measured %i-token bag', (tokens, measured) => {
    const predicted = Number(mergeGas(tokens))
    const error = Math.abs(predicted - measured) / measured

    expect(error).toBeLessThan(0.02)
  })

  it('a bag of one has nothing to merge', () => {
    expect(mergeGas(1)).toBe(0n)
    expect(mergeGas(0)).toBe(0n)
  })

  it('grows with the bag, because every token must be bought and burned', () => {
    expect(mergeGas(64)).toBeGreaterThan(mergeGas(32))
    expect(mergeGas(32)).toBeGreaterThan(mergeGas(8))
  })
})

describe('sweepGas', () => {
  it('matches the full-sweep figure the contract suite reports', () => {
    // 64 fills + 63 merges, the deep-ladder worst case.
    const predicted = Number(sweepGas(64, 64))

    expect(predicted).toBeGreaterThan(17_000_000)
    expect(predicted).toBeLessThan(19_000_000)
  })

  it('fits in a block, which is what keeps execution single-transaction', () => {
    expect(sweepGas(64, 64)).toBeLessThan(30_000_000n)
  })
})

describe('fundingTargetWei', () => {
  const quote = 12_000_000_000_000_000_000n // 12 ETH

  it('adds gas as an amount, so a cheap quote is not under-funded', () => {
    const cheap = 6_000_000_000_000_000_000n
    const target = fundingTargetWei(cheap, 500, 64, 64, 45n * GWEI)

    // The gas allowance does not shrink just because the checks got cheaper.
    const gasPart = target - (cheap * 10_500n) / 10_000n
    const expensive = fundingTargetWei(quote, 500, 64, 64, 45n * GWEI)
    const gasPartExpensive = expensive - (quote * 10_500n) / 10_000n

    expect(gasPart).toBe(gasPartExpensive)
  })

  it('is what the flat buffer is not: bigger when gas is dearer', () => {
    const calm = fundingTargetWei(quote, 500, 64, 64, 20n * GWEI)
    const busy = fundingTargetWei(quote, 500, 64, 64, 120n * GWEI)

    expect(busy).toBeGreaterThan(calm)
  })
})

describe('breakEvenGasPriceWei', () => {
  const quote = 12_000_000_000_000_000_000n

  /**
   * The headline comparison. A flat 10% buffer on a 12 ETH quote leaves 1.2 ETH
   * of unspent to pay an 18M gas sweep, which runs out around 65 gwei — the
   * same number the Foundry solvency suite brackets between 60 and 80.
   */
  it('shows the flat buffer running out around 65 gwei', () => {
    const raise = (quote * 11_000n) / 10_000n
    const breakEven = breakEvenGasPriceWei(raise, quote, 64, 64, 1500)

    expect(Number(breakEven / GWEI)).toBeGreaterThan(55)
    expect(Number(breakEven / GWEI)).toBeLessThan(75)
  })

  it('shows a budgeted target covering the price it budgeted for', () => {
    const assumed = 90n * GWEI
    const raise = fundingTargetWei(quote, 500, 64, 64, assumed)
    const breakEven = breakEvenGasPriceWei(raise, quote, 64, 64, 1500)

    expect(breakEven).toBeGreaterThanOrEqual(assumed)
  })

  /**
   * And where it stops. A gas budget is absolute, so as gas rises it becomes an
   * ever larger share of the raise — while MAX_REFUND_BPS is a share of the
   * raise. The two cross, and no percentage ceiling can buy an unbounded one.
   * At 900 bps this fails; 1500 is why the constant was raised.
   */
  it('shows the refund ceiling, not the budget, binding at the top', () => {
    const assumed = 200n * GWEI
    const raise = fundingTargetWei(quote, 500, 64, 64, assumed)

    expect(breakEvenGasPriceWei(raise, quote, 64, 64, 1500)).toBeLessThan(assumed)
    expect(breakEvenGasPriceWei(raise, quote, 64, 64, 900))
      .toBeLessThan(breakEvenGasPriceWei(raise, quote, 64, 64, 1500))
  })

  it('a pool that raised only its quote can pay nobody', () => {
    expect(breakEvenGasPriceWei(quote, quote, 64, 64, 1500)).toBe(0n)
  })
})
