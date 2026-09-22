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
 * What `execute` costs before it buys anything.
 *
 * Verifying ownership of every token, minting, measuring the balance delta,
 * the pro-rata loop over holders, settling the pool, reimbursing the caller and
 * opening the next pool. None of it scales with the size of the bag.
 *
 * MEASURED, and measured because the model was wrong without it: a real
 * single-route sweep on a fork — one fill, no merges — used 917,435 gas where
 * fills-and-merges alone predicted 170,000. On a 64-token bag that constant is
 * noise; on a one-token bag it is most of the bill, and omitting it told an
 * executor a sweep was affordable at five times the gas price it really was.
 *
 * Fitted as the residual of that sweep, so it absorbs whatever the single fill
 * cost above FILL_GAS. That makes it conservative for cheap orders and about
 * right for dear ones.
 */
export const BASE_SWEEP_GAS = 747_435n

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
 * The calibration bags were uniform tier-80. A mixed bag reaches the same
 * `tokens - 1` merges by a different shape of ladder and costs about 7% more —
 * measured, see MIXED_TIER_MARGIN_BPS. This function stays the raw fitted
 * curve so it can be checked against the contract's own measurements; use
 * `sweepGasConservative` for anything that informs a decision.
 */
export function mergeGas(tokens: number): bigint {
  if (tokens <= 1) return 0n
  return BigInt(tokens) * COLD_TOUCH_GAS + BigInt(tokens - 1) * MERGE_BASE_GAS
}

/** Gas for the whole sweep: the fixed cost, plus every buy, plus every merge. */
export function sweepGas(tokens: number, fills: number): bigint {
  return BASE_SWEEP_GAS + BigInt(fills) * FILL_GAS + mergeGas(tokens)
}

/**
 * How much dearer a mixed-tier bag runs than the fitted curve.
 *
 * MEASURED, not assumed: a 44-token bag of 32 eighties, 8 forties and 4
 * twenties cost 5,233,973 gas against a prediction of 4,847,751 — 7.4% over.
 * The curve was fitted on uniform tier-80 bags, where every token enters the
 * ladder at the same rung; a real basket spans 80/40/20/10/5/4 and carries
 * survivors up into rungs that already hold tokens, which touches more.
 *
 * It matters which way the error points. Under-predicting gas makes a sweep
 * look affordable when it is not, so anything advising a human uses the
 * conservative figure and the raw curve stays for comparison against the
 * contract's own measurements.
 */
export const MIXED_TIER_MARGIN_BPS = 1000 // 10%, covering the measured 7.4%

/**
 * What to budget for a real basket: the fitted curve plus the mixed-tier
 * margin. Use this anywhere the answer informs a decision.
 */
export function sweepGasConservative(tokens: number, fills: number): bigint {
  return (sweepGas(tokens, fills) * BigInt(10_000 + MIXED_TIER_MARGIN_BPS)) / 10_000n
}

/** What that sweep costs in wei at a given gas price, with the margin applied. */
export function sweepCostWei(tokens: number, fills: number, gasPriceWei: bigint): bigint {
  return sweepGasConservative(tokens, fills) * gasPriceWei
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

  // Conservative on purpose: a break-even quoted too high tells whoever is
  // about to press the button that they will be repaid when they will not.
  return cap / sweepGasConservative(tokens, fills)
}
