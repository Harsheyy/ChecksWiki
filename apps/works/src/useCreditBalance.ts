import { useEffect, useCallback, useSyncExternalStore } from 'react'
import { supabase } from '@checks-wiki/shared'

// One module-level store for every wallet's balance, read with
// useSyncExternalStore. Navbar, SearchPage and PatternsBrowse each show the
// balance, and when they held their own copies a charge made in one place did
// not reach the Navbar's chip until something unrelated re-rendered it — which
// let the "always visible before a charge can happen" balance sit too high.
// With one store there is one value, and a refresh anywhere updates them all.
const balances = new Map<string, number>()
const inFlight = new Set<string>()
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function notify(): void {
  for (const listener of listeners) listener()
}

function fetchBalance(key: string): void {
  if (!supabase) return
  inFlight.add(key)
  notify()
  supabase
    .rpc('get_wallet_balance', { p_wallet_address: key })
    .then(({ data, error }) => {
      if (!error && data !== null) balances.set(key, Number(data))
      inFlight.delete(key)
      notify()
    })
}

export function useCreditBalance(address: string | undefined) {
  const key = address?.toLowerCase()

  const balance = useSyncExternalStore(subscribe, () => (key ? balances.get(key) ?? null : null))
  const loading = useSyncExternalStore(subscribe, () => (key ? inFlight.has(key) : false))

  const refresh = useCallback(() => { if (key) fetchBalance(key) }, [key])

  useEffect(() => { refresh() }, [refresh])

  return { balance, loading, refresh }
}
