const MAX_TILT = 12
const DEGREES_PER_GAP = 30

/**
 * Tilt of the verdict balance, in degrees. Negative lowers the buy side
 * (left), positive the compose side (right): the cheaper route sinks, so the
 * beam points down at the better deal. Proportional to the gap relative to
 * the dearer route, clamped so a freak listing can't tip the drawing over.
 */
export function beamTilt(buy: number | null, build: number | null): number {
  if (buy === null || build === null || buy === build) return 0
  const raw = ((buy - build) / Math.max(buy, build)) * DEGREES_PER_GAP
  return Math.max(-MAX_TILT, Math.min(MAX_TILT, raw))
}

/** Cost of the cheapest n prices, and how many there actually were. */
export function sweepCost(prices: number[], n: number): { cost: number | null; count: number } {
  const chosen = [...prices].sort((a, b) => a - b).slice(0, n)
  return { cost: chosen.length ? chosen.reduce((s, p) => s + p, 0) : null, count: chosen.length }
}
