// apps/works/src/useEnsResolver.ts
import { useState, useCallback, useEffect, useMemo } from 'react'
import { createPublicClient, http } from 'viem'
import { normalize } from 'viem/ens'
import { mainnet } from 'viem/chains'
import { isValidAddress } from './utils'

const alchemyKey = import.meta.env.VITE_ALCHEMY_API_KEY as string | undefined
const ensClient = createPublicClient({
  chain: mainnet,
  transport: http(alchemyKey ? `https://eth-mainnet.g.alchemy.com/v2/${alchemyKey}` : undefined),
})

// 5-entry LRU keyed by lowercased input
const _cache = new Map<string, string>()
function lruGet(key: string): string | undefined {
  const v = _cache.get(key)
  if (v === undefined) return undefined
  _cache.delete(key)
  _cache.set(key, v) // re-insert as most recent
  return v
}
function lruSet(key: string, value: string): void {
  if (_cache.has(key)) _cache.delete(key)
  _cache.set(key, value)
  if (_cache.size > 5) {
    const oldest = _cache.keys().next().value
    if (oldest !== undefined) _cache.delete(oldest)
  }
}

export interface EnsResolveResult {
  address: string
  source: 'address' | 'ens' | 'cache'
}

export function isEnsName(input: string): boolean {
  return /\.eth$/i.test(input.trim())
}

/** Resolves ENS name or returns the input if already an address. Throws on failure. */
export async function resolveAddressOrEns(input: string): Promise<EnsResolveResult> {
  const trimmed = input.trim()
  if (isValidAddress(trimmed)) {
    return { address: trimmed.toLowerCase(), source: 'address' }
  }
  if (!isEnsName(trimmed)) {
    throw new Error(`Not a valid address or ENS name: ${trimmed}`)
  }
  const key = trimmed.toLowerCase()
  const cached = lruGet(key)
  if (cached) return { address: cached, source: 'cache' }

  const resolved = await ensClient.getEnsAddress({ name: normalize(trimmed) })
  if (!resolved) throw new Error(`Couldn't resolve '${trimmed}'.`)
  lruSet(key, resolved.toLowerCase())
  return { address: resolved.toLowerCase(), source: 'ens' }
}

// ── Reverse resolution: address → display name ───────────────────────────────
// Used by curator attribution ("Curated by vv.eth"). Unlike the forward
// resolver above this is unbounded-cache rather than a 5-entry LRU: the set of
// curators is tiny (6 distinct wallets across every like in the table) and an
// entry evicted mid-scroll would mean a re-fetch and a visible label flicker.
const _reverseCache = new Map<string, string>()
const _reverseInFlight = new Map<string, Promise<string>>()

/** `0x1234…cdef` — the fallback label for a wallet with no ENS name. */
export function shortenAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`
}

/**
 * Resolves an address to its ENS name, falling back to the shortened address.
 * Never throws — a failed lookup is indistinguishable from "no name set", and
 * either way the shortened address is the right thing to show.
 */
export async function reverseEnsName(address: string): Promise<string> {
  const key = address.toLowerCase()
  const cached = _reverseCache.get(key)
  if (cached !== undefined) return cached

  const inFlight = _reverseInFlight.get(key)
  if (inFlight) return inFlight

  const p = ensClient
    .getEnsName({ address: key as `0x${string}` })
    .then(name => name ?? shortenAddress(key))
    .catch(() => shortenAddress(key))
    .then(label => {
      _reverseCache.set(key, label)
      _reverseInFlight.delete(key)
      return label
    })

  _reverseInFlight.set(key, p)
  return p
}

/**
 * Display labels for a set of wallets, as a Map keyed by lowercased address.
 *
 * The grid renders hundreds of cards over a handful of distinct curators, so
 * resolution belongs here — once, over the distinct set — rather than in a hook
 * inside each card. Missing keys are simply absent; callers fall back to
 * shortenAddress().
 */
export function useEnsNames(addresses: string[]): Map<string, string> {
  // Sorted join, not the array: a new array identity every render would
  // re-run the effect on each parent render even when the set is unchanged.
  const key = useMemo(
    () => [...new Set(addresses.map(a => a.toLowerCase()))].sort().join(','),
    [addresses]
  )
  const [names, setNames] = useState<Map<string, string>>(new Map())

  useEffect(() => {
    if (!key) return
    const wallets = key.split(',')
    let cancelled = false
    Promise.all(wallets.map(async w => [w, await reverseEnsName(w)] as const))
      .then(pairs => { if (!cancelled) setNames(new Map(pairs)) })
    return () => { cancelled = true }
  }, [key])

  return names
}

export interface EnsResolverState {
  loading: boolean
  error: string
}

export function useEnsResolver() {
  const [state, setState] = useState<EnsResolverState>({ loading: false, error: '' })

  const resolve = useCallback(async (input: string): Promise<string | null> => {
    setState({ loading: true, error: '' })
    try {
      const r = await resolveAddressOrEns(input)
      setState({ loading: false, error: '' })
      return r.address
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setState({ loading: false, error: msg })
      return null
    }
  }, [])

  return { resolve, ...state }
}
