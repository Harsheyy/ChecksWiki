/**
 * What a sweep will cost, and what a pool must raise to afford it.
 *
 * The funding target is `quote x (1 + buffer)`, and today that buffer is a flat
 * 10% doing two unrelated jobs: absorbing market drift, and paying for the
 * sweep's gas. Drift really is proportional to price. Gas is not — it is driven
 * by the size of the bag, `fills = N` and `merges = N - 1`, and barely moves
 * when checks get cheaper. So a percentage protects in inverse proportion to
 * the risk: on a 6 ETH quote a 10% buffer leaves 0.6 ETH against a sweep that
 * can cost more than that, and the pool funds to 100% and is still unsweepable.
 *
 * This module budgets the two separately.
 *
 * ── Calibration ─────────────────────────────────────────────────────────────
 *
 * The coefficients are measured, not guessed —
 * `contracts/test/AcceleratorSweepGas.t.sol` runs real ladders on real mainnet
 * tokens at four bag sizes and `gas.test.ts` checks this file against those
 * numbers. If the two disagree, one of them is wrong and it is worth knowing
 * which; that is the same relationship `math.ts` has with the contract.
 */

/**
 * A token's first touch. Cold storage, paid once per token in the bag whatever
 * size the bag is — which is the measured fact that lets this extrapolate at
 * all: per-merge cost on the first rung moves only 2.2% between an 8-token bag
 * and a 64-token one.
 */
export const COLD_TOUCH_GAS = 11_498n

/** Every merge, on top of the cold touches it consumes. */
export const MERGE_BASE_GAS = 100_973n

/**
 * One Seaport fill. Deliberately conservative: taken from a basic order, which
 * is the cheapest order type Seaport has, and a real bag will include dearer
 * ones. Vault buys are cheaper and are counted at the same rate rather than
 * modelled separately.
 */
export const FILL_GAS = 170_000n

/**
 * Gas the merges cost for a bag of `tokens`.
 *
 * Fitted as `tokens x COLD_TOUCH + (tokens - 1) x MERGE_BASE` rather than by
 * rung, because a real basket is mixed-tier — the DP picks across 80/40/20/
 * 10/5/4 — and a rung-shaped model assumes every token starts at tier 80.
 *
 * Known limit: the calibration bags were uniform tier-80. A mixed bag reaches
 * the same `tokens - 1` merges by a different shape of ladder, so this is an
 * extrapolation there, corroborated end to end by the 54-token real-bag sweep
 * but not separately measured.
 */
export function mergeGas(tokens: number): bigint {
  if (tokens <= 1) return 0n
  return BigInt(tokens) * COLD_TOUCH_GAS + BigInt(tokens - 1) * MERGE_BASE_GAS
}

/** Gas for the whole sweep: buy every token, then merge them down to one. */
export function sweepGas(tokens: number, fills: number): bigint {
  return BigInt(fills) * FILL_GAS + mergeGas(tokens)
}

/** What that sweep costs in wei at a given gas price. */
export function sweepCostWei(tokens: number, fills: number, gasPriceWei: bigint): bigint {
  return sweepGas(tokens, fills) * gasPriceWei
}

/**
 * What a pool must raise: the quote, a proportional allowance for drift, and
 * an absolute allowance for gas.
 *
 * Drift stays a percentage because market risk genuinely scales with price.
 * Gas is added as an amount because it does not.
 */
export function fundingTargetWei(
  quoteWei: bigint,
  driftBps: number,
  tokens: number,
  fills: number,
  gasPriceWei: bigint,
): bigint {
  const withDrift = (quoteWei * BigInt(10_000 + driftBps)) / 10_000n
  return withDrift + sweepCostWei(tokens, fills, gasPriceWei)
}

/**
 * The gas price at which a target stops being able to pay for its own sweep.
 *
 * The contract reimburses the executor out of what the pool did not spend,
 * capped at `MAX_REFUND_BPS` of the raise. Both caps are checked here, so this
 * answers the only question that matters to whoever has to press the button:
 * above this price, sending the sweep costs them money.
 */
export function breakEvenGasPriceWei(
  raiseWei: bigint,
  quoteWei: bigint,
  tokens: number,
  fills: number,
  maxRefundBps: number,
): bigint {
  const unspent = raiseWei > quoteWei ? raiseWei - quoteWei : 0n
  const byShare = (raiseWei * BigInt(maxRefundBps)) / 10_000n
  const cap = unspent < byShare ? unspent : byShare

  return cap / sweepGas(tokens, fills)
}
