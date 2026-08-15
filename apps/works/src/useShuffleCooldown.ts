import { useCallback, useEffect, useState } from 'react'

/** Seconds a shuffle locks out the next one. */
export const SHUFFLE_COOLDOWN = 60

/**
 * The moment the current cooldown expires, as an epoch ms timestamp.
 *
 * Module-level on purpose. The cooldown used to be `useState` inside FilterBar,
 * which meant the shuffle destroyed its own timer: `loadRandom(force)` empties
 * `permutations` while fetching, that flips `showSkeleton` on, `showFilters`
 * off, and FilterBar unmounts. The countdown died with it and remounted at
 * zero, so the 60s limit never actually applied. A deadline that lives outside
 * React survives the remount — and, being one deadline rather than one per
 * component, it also holds across the feed and Search rather than giving each
 * surface its own budget.
 */
let deadline = 0

function remaining(): number {
  return Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
}

/**
 * Shared shuffle rate limit: `cooldown` counts down in seconds, `start()` opens
 * a fresh window.
 *
 * Deriving the count from a deadline rather than decrementing a counter means a
 * backgrounded tab (where timers are throttled) resumes with the correct number
 * instead of a stale one.
 */
export function useShuffleCooldown(seconds = SHUFFLE_COOLDOWN) {
  const [cooldown, setCooldown] = useState(remaining)

  useEffect(() => {
    if (cooldown <= 0) return
    const id = setInterval(() => setCooldown(remaining()), 1000)
    return () => clearInterval(id)
  }, [cooldown])

  const start = useCallback(() => {
    deadline = Date.now() + seconds * 1000
    setCooldown(remaining())
  }, [seconds])

  return { cooldown, start }
}
