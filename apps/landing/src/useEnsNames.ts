import { useEffect, useState } from 'react'

const ALCHEMY_KEY = import.meta.env.VITE_ALCHEMY_API_KEY as string | undefined

export function shortAddress(a: string): string {
  return `${a.slice(0, 6)}…${a.slice(-4)}`
}

/* Unbounded on purpose: the curator set is a handful of wallets, and an
 * evicted name would flicker back to an address. */
const cache = new Map<string, string | null>()

/**
 * Reverse-resolves addresses to ENS names. viem is imported only once there is
 * something to resolve, so it lands in its own chunk instead of the home
 * page's first load. A failed lookup reads the same as "no name".
 */
export function useEnsNames(addresses: string[]): Map<string, string | null> {
  const key = [...new Set(addresses.map(a => a.toLowerCase()))].sort().join(',')
  const [names, setNames] = useState<Map<string, string | null>>(() => new Map(cache))

  useEffect(() => {
    const todo = key ? key.split(',').filter(a => !cache.has(a)) : []
    if (!todo.length) return
    let cancelled = false
    void (async () => {
      try {
        const [{ createPublicClient, http }, { mainnet }] = await Promise.all([import('viem'), import('viem/chains')])
        const client = createPublicClient({
          chain: mainnet,
          transport: http(ALCHEMY_KEY ? `https://eth-mainnet.g.alchemy.com/v2/${ALCHEMY_KEY}` : undefined),
        })
        await Promise.all(
          todo.map(async a => {
            try {
              cache.set(a, (await client.getEnsName({ address: a as `0x${string}` })) ?? null)
            } catch {
              cache.set(a, null)
            }
          }),
        )
      } catch {
        todo.forEach(a => cache.set(a, null))
      }
      if (!cancelled) setNames(new Map(cache))
    })()
    return () => { cancelled = true }
  }, [key])

  return names
}
