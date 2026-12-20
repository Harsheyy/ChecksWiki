import { describe, expect, it } from 'vitest'
import {
  breakEvenGasPriceWei,
  fundingTargetWei,
  mergeGas,
  sweepGas,
  sweepGasConservative,
} from './gas'

const GWEI = 1_000_000_000n

/**
 * Measured by contracts/test/AcceleratorSweepGas.t.sol against real mainnet
 * tokens, and read from the fixture that test WRITES rather than copied here by
 * hand.
 *
 * That distinction is the point. These numbers used to be literals typed out of
 * a console.log, which meant this file's claim to catch a divergence between
 * estimator and chain was unenforceable: if the measured gas moved — a new fork
 * block, a repricing, different storage warmth — the copies did not move with
 * it and nothing failed. Now a re-run of the Foundry suite rewrites the fixture
 * and these tests fail on the spot.
 */
import calibration from '../../../../contracts/test/fixtures/sweep-calibration.json'

const MEASURED_MERGE_GAS: Array<[tokens: number, gas: number]> =
  calibration.bagSizes.map((n: number, i: number) => [n, calibration.mergeGas[i]])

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

  it('is fitted to the coefficients the fixture reports', () => {
    // If the Foundry suite refits COLD/WARM, this catches the constants in
    // gas.ts going stale against it.
    const predicted64 =
      32 * calibration.coldPerFirstRungMerge + 31 * calibration.warmPerMerge
    const error = Math.abs(predicted64 - Number(mergeGas(64))) / predicted64

    expect(error).toBeLessThan(0.02)
  })

  it('grows with the bag, because every token must be bought and burned', () => {
    expect(mergeGas(64)).toBeGreaterThan(mergeGas(32))
    expect(mergeGas(32)).toBeGreaterThan(mergeGas(8))
  })
})

describe('sweepGas', () => {
  /**
   * A real single-route sweep on a fork used 917,435 gas: one Seaport fill and
   * no merges. Fills-and-merges alone predicted 170,000, which is why
   * BASE_SWEEP_GAS exists. Pinned so the constant term cannot be dropped again.
   */
  it('accounts for what execute costs before it buys anything', () => {
    const MEASURED_SINGLE_ROUTE = 917_435

    expect(Number(sweepGas(1, 1))).toBeCloseTo(MEASURED_SINGLE_ROUTE, -3)
    expect(Number(mergeGas(1))).toBe(0)
  })

  it('matches the full-sweep figure the contract suite reports', () => {
    // 64 fills + 63 merges, the deep-ladder worst case.
    const predicted = Number(sweepGas(64, 64))

    expect(predicted).toBeGreaterThan(17_000_000)
    expect(predicted).toBeLessThan(20_000_000)
  })

  it('fits in a block, which is what keeps execution single-transaction', () => {
    expect(sweepGas(64, 64)).toBeLessThan(30_000_000n)
  })
})

describe('sweepGasConservative', () => {
  /**
   * Measured in contracts/test/AcceleratorSweepGas.t.sol: a 44-token mixed-tier
   * bag of 32/8/4 cost 5,233,973 gas where the fitted curve predicted
   * 4,847,751. The margin exists to cover that, and it must actually cover it.
   */
  it('covers the measured mixed-tier overrun', () => {
    const MEASURED_MIXED_44 = 5_233_973

    expect(Number(mergeGas(44))).toBeLessThan(MEASURED_MIXED_44)
    expect(Number(sweepGasConservative(44, 0))).toBeGreaterThanOrEqual(MEASURED_MIXED_44)
  })

  it('is strictly more cautious than the raw curve', () => {
    expect(sweepGasConservative(64, 64)).toBeGreaterThan(sweepGas(64, 64))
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
