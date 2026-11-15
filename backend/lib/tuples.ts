/**
 * Which four-token orderings a feed is built from.
 *
 * Both nightly generators used to walk P(n,4) with four nested loops and stop
 * at their row cap. With ~700 eligible tokens that is 2.4e11 orderings against
 * a cap of 100,000, and a nested walk spends the whole cap before its outer
 * loops ever advance: every row came out with the same first token, the same
 * second token, and a third drawn from the first ~140. The feed looked like one
 * check recombined, because it was.
 *
 * So the orderings are drawn across the whole space instead of read off its
 * first corner.
 */

export type Tuple4 = [number, number, number, number]

export function perm4(n: number): number {
  return n < 4 ? 0 : n * (n - 1) * (n - 2) * (n - 3)
}

/**
 * Yields distinct orderings of four distinct indices into `weights`, in an
 * order that does not favour any slot.
 *
 * `limit` is how many the caller expects to use. It is a sizing hint, not a
 * cap: the caller stops when it has enough, and may take a few more than
 * `limit` to replace orderings it had to skip.
 *
 * Small spaces (at most twice the limit) are listed in full and shuffled, so
 * every ordering is offered exactly once. Larger ones are sampled, each index
 * drawn in proportion to its weight, which is what lets rare tokens show up
 * more often without showing up in every row.
 */
export function* pickTuples(
  weights: readonly number[],
  limit: number,
  random: () => number = Math.random,
): Generator<Tuple4> {
  const n = weights.length
  const total = perm4(n)
  if (total === 0 || limit <= 0) return

  if (total <= limit * 2) {
    const all: Tuple4[] = []
    for (let a = 0; a < n; a++) {
      for (let b = 0; b < n; b++) {
        if (b === a) continue
        for (let c = 0; c < n; c++) {
          if (c === a || c === b) continue
          for (let d = 0; d < n; d++) {
            if (d === a || d === b || d === c) continue
            all.push([a, b, c, d])
          }
        }
      }
    }
    for (let i = all.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1))
      ;[all[i], all[j]] = [all[j], all[i]]
    }
    yield* all
    return
  }

  // Running totals, so one draw is a binary search rather than a scan.
  const cumulative: number[] = []
  let sum = 0
  for (const w of weights) {
    sum += w > 0 ? w : 0
    cumulative.push(sum)
  }
  if (sum <= 0) return

  const draw = (): number => {
    const target = random() * sum
    let lo = 0
    let hi = n - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (cumulative[mid] > target) hi = mid
      else lo = mid + 1
    }
    return lo
  }

  // The space is more than twice the limit, so repeats are rare and this ends
  // long before the attempt ceiling. The ceiling is for the degenerate case of
  // a few tokens holding nearly all the weight.
  const seen = new Set<string>()
  const maxAttempts = limit * 50
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const a = draw()
    const b = draw()
    const c = draw()
    const d = draw()
    if (a === b || a === c || a === d || b === c || b === d || c === d) continue
    const key = `${a},${b},${c},${d}`
    if (seen.has(key)) continue
    seen.add(key)
    yield [a, b, c, d]
  }
}
