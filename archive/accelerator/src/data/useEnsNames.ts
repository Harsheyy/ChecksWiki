import { useEffect, useRef, useState } from 'react'
import { usePublicClient } from 'wagmi'
import { isChainMode } from './chain'

/**
 * Reverse-resolve holder addresses to ENS names.
 *
 * A depositor ledger of truncated hex says nothing about who is in a pool.
 * Most addresses have no reverse record, so this resolves what it can and
 * leaves the rest as they are — `formatAddress` already falls back to the
 * truncated form, and the mock has carried an `ens` field since the beginning.
 *
 * Resolution is deliberately not blocking. The ledger renders addresses
 * immediately and names replace them when they arrive, because a table that
 * waits on a handful of reverse lookups to show anything is worse than one
 * that fills in.
 *
 * Every answer is cached for the life of the page, including the misses. A
 * miss is the common case, and re-asking on every poll would multiply the cost
 * of the thing by the frequency of the thing.
 */
export function useEnsNames(addresses: string[]): Map<string, string> {
  const client = usePublicClient()
  const [names, setNames] = useState<Map<string, string>>(() => new Map())

  // Addresses already answered — hit or miss — so a null result is not retried.
  const settled = useRef(new Set<string>())

  // A stable dependency: the array identity changes on every poll even when
  // its contents do not.
  const key = addresses.join(',')

  useEffect(() => {
    if (!isChainMode() || !client) return

    const todo = addresses.map(a => a.toLowerCase()).filter(a => !settled.current.has(a))
    if (todo.length === 0) return

    let cancelled = false
    todo.forEach(a => settled.current.add(a))

    void (async () => {
      const found = await Promise.all(
        todo.map(async address => {
          try {
            const name = await client.getEnsName({ address: address as `0x${string}` })
            return [address, name] as const
          } catch {
            // A resolver that reverts, a name that does not forward-resolve
            // back, a rate limit. None of these are worth a broken row.
            return [address, null] as const
          }
        }),
      )
      if (cancelled) return

      const hits = found.filter((pair): pair is readonly [string, string] => pair[1] !== null)
      if (hits.length === 0) return

      setNames(prev => {
        const next = new Map(prev)
        for (const [address, name] of hits) next.set(address, name)
        return next
      })
    })()

    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, client])

  return names
}
