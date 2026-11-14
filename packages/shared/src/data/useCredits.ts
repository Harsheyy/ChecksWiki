import { useEffect, useState } from 'react'
import { hasRest, restRpc } from '../rest'

/** Read-only credit balance for an address via the public credit_balance_of RPC. No signature needed. */
export function useCredits(address: string | null | undefined): { credits: number | null; loading: boolean } {
  const [state, setState] = useState<{ key: string | null; credits: number | null }>({ key: null, credits: null })

  useEffect(() => {
    if (!address || !hasRest()) return
    let cancelled = false
    restRpc<number | string>('credit_balance_of', { p_wallet: address })
      .then(v => { if (!cancelled) setState({ key: address, credits: Number(v) }) })
      .catch(() => { if (!cancelled) setState({ key: address, credits: null }) })
    return () => { cancelled = true }
  }, [address])

  if (!address) return { credits: null, loading: false }
  return { credits: state.key === address ? state.credits : null, loading: state.key !== address }
}
