/** Cost of the cheapest n prices, and how many there actually were. */
export function sweepCost(prices: number[], n: number): { cost: number | null; count: number } {
  const chosen = [...prices].sort((a, b) => a - b).slice(0, n)
  return { cost: chosen.length ? chosen.reduce((s, p) => s + p, 0) : null, count: chosen.length }
}
