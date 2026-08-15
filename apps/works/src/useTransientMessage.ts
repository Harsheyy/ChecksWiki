import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * A banner message that clears itself after `ms`.
 *
 * Drop-in for `useState<string>('')` at call sites that only ever set a literal
 * (no functional updater), which is all of them today.
 *
 * The gate banners this backs — "Connect a wallet…", "Sign the wallet prompt…",
 * a failed charge — describe a moment, not a state: once the user connects or
 * signs, the sentence is no longer true. But nothing re-rendered them away,
 * because the only reset was the next charge attempt clearing the string. So
 * "Connect a wallet to view this recipe." stayed on screen after the wallet was
 * connected, reading as a stuck error until the user clicked another card.
 *
 * Setting a new message restarts the countdown rather than letting the previous
 * timer cut the new one short, and clearing to '' cancels it outright — so a
 * successful attempt hides the banner immediately instead of leaving a stale
 * timer to fire against whatever is shown five seconds later.
 */
export function useTransientMessage(ms = 5000) {
  const [message, setMessageState] = useState<string>('')
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearTimer = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }

  const setMessage = useCallback((next: string) => {
    clearTimer()
    setMessageState(next)
    if (next) {
      timerRef.current = setTimeout(() => {
        timerRef.current = null
        setMessageState('')
      }, ms)
    }
  }, [ms])

  // A pending timer firing after unmount would set state on a dead component.
  useEffect(() => clearTimer, [])

  return [message, setMessage] as const
}
