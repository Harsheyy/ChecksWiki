// apps/works/src/useMyChecks.ts
import { useState, useEffect } from 'react'
import { checksClient, CHECKS_CONTRACT } from './client'
import { CHECKS_ABI } from './checksAbi'
import type { CheckStruct } from './utils'
import { fetchCheckStructMap } from './usePermutationsDB'

// Ten minutes. This cache decides which tokens a wallet is shown as owning,
// and at 48 hours a check sold on Monday was still offered as yours on
// Wednesday. Long enough to survive a refresh, short enough to follow a sale.
export const CACHE_TTL = 10 * 60 * 1000

export interface SerializedCheckStruct {
  stored: {
    composites: number[]
    colorBands: number[]
    gradients: number[]
    divisorIndex: number
    epoch: number
    seed: number
    day: number
  }
  isRevealed: boolean
  seed: string          // bigint serialized as decimal string
  checksCount: number
  hasManyChecks: boolean
  composite: number
  isRoot: boolean
  colorBand: number
  gradient: number
  direction: number
  speed: number
}

interface CacheEntry {
  tokenIds: string[]
  checks: Record<string, SerializedCheckStruct>
  cachedAt: number
}

function cacheKey(address: string): string {
  return `ci:myChecks:${address.toLowerCase()}`
}

export function readMyChecksCache(address: string): CacheEntry | null {
  try {
    const raw = localStorage.getItem(cacheKey(address))
    if (!raw) return null
    const data = JSON.parse(raw) as CacheEntry
    if (Date.now() - data.cachedAt > CACHE_TTL) return null
    return data
  } catch {
    return null
  }
}

export function writeMyChecksCache(address: string, entry: CacheEntry): void {
  try {
    localStorage.setItem(cacheKey(address), JSON.stringify(entry))
  } catch {
    // localStorage full or unavailable — continue without caching
  }
}

function deserialize(s: SerializedCheckStruct): CheckStruct {
  return {
    ...s,
    seed: BigInt(s.seed),
    stored: {
      ...s.stored,
      composites: s.stored.composites as readonly number[],
      colorBands: s.stored.colorBands as readonly number[],
      gradients: s.stored.gradients as readonly number[],
    },
  }
}

async function fetchOwnedTokenIds(address: string, alchemyKey: string): Promise<string[]> {
  const base = `https://eth-mainnet.g.alchemy.com/nft/v3/${alchemyKey}/getNFTsForOwner`
  const params = `owner=${address}&contractAddresses[]=${CHECKS_CONTRACT}&withMetadata=false&pageSize=100`
  const ids: string[] = []
  let pageKey: string | undefined

  do {
    const url = pageKey ? `${base}?${params}&pageKey=${pageKey}` : `${base}?${params}`
    const res = await fetch(url)
    if (!res.ok) throw new Error(`Alchemy API error: ${res.status}`)
    const data = await res.json() as { ownedNfts: { tokenId: string }[]; pageKey?: string }
    for (const nft of data.ownedNfts) {
      ids.push(nft.tokenId)   // v3 returns decimal string directly
    }
    pageKey = data.pageKey
  } while (pageKey)

  return ids
}

export interface MyChecksState {
  tokenIds: string[]
  checks: Record<string, CheckStruct>
  loading: boolean
  error: string
}

type LoadedChecks = Pick<MyChecksState, 'tokenIds' | 'checks'>

/** A wallet's checks: from the local cache when it is fresh, else from chain. */
async function loadMyChecks(address: string): Promise<LoadedChecks> {
  const cached = readMyChecksCache(address)
  if (cached) {
    return {
      tokenIds: cached.tokenIds,
      checks: Object.fromEntries(
        Object.entries(cached.checks).map(([id, s]) => [id, deserialize(s)])
      ),
    }
  }

  const alchemyKey = import.meta.env.VITE_ALCHEMY_API_KEY as string | undefined
  if (!alchemyKey) throw new Error('VITE_ALCHEMY_API_KEY not set')

  const tokenIds = await fetchOwnedTokenIds(address, alchemyKey)
  if (tokenIds.length === 0) return { tokenIds: [], checks: {} }

  // Supabase first: pull check structs in one query
  const idsAsNums = tokenIds.map(id => parseInt(id, 10))
  const dbMap = await fetchCheckStructMap(idsAsNums)

  const checks: Record<string, CheckStruct> = {}
  const serialized: Record<string, SerializedCheckStruct> = {}

  // Hydrate from Supabase
  for (const id of tokenIds) {
    const numId = parseInt(id, 10)
    const json = dbMap.get(numId)
    if (json) {
      const cs = deserialize(json as SerializedCheckStruct)
      checks[id] = cs
      serialized[id] = json as SerializedCheckStruct
    }
  }

  // Fallback on-chain for any IDs that weren't in `all_checks`
  const missing = tokenIds.filter(id => !checks[id])
  if (missing.length > 0) {
    const results = await Promise.allSettled(
      missing.map(id =>
        checksClient.readContract({
          address: CHECKS_CONTRACT,
          abi: CHECKS_ABI,
          functionName: 'getCheck',
          args: [BigInt(id)],
        })
      )
    )
    for (let i = 0; i < missing.length; i++) {
      const r = results[i]
      if (r.status === 'fulfilled') {
        const cs = r.value as CheckStruct
        const id = missing[i]
        checks[id] = cs
        serialized[id] = {
          ...cs,
          seed: cs.seed.toString(),
          stored: {
            ...cs.stored,
            composites: [...cs.stored.composites],
            colorBands: [...cs.stored.colorBands],
            gradients: [...cs.stored.gradients],
          },
        }
      }
      // failures: silently drop (Wallet path policy from spec)
    }
  }

  // Only the tokenIds we actually have data for end up in the result
  const resolvedTokenIds = tokenIds.filter(id => checks[id] !== undefined)
  writeMyChecksCache(address, { tokenIds: resolvedTokenIds, checks: serialized, cachedAt: Date.now() })
  return { tokenIds: resolvedTokenIds, checks }
}

const NO_CHECKS: MyChecksState = { tokenIds: [], checks: {}, loading: false, error: '' }

export function useMyChecks(address: string | undefined, enabled: boolean): MyChecksState {
  // What was loaded, and for which wallet. Anything asked of a different
  // wallet is "still loading" by comparison, so a switch never shows the last
  // wallet's checks under the new address.
  const [loaded, setLoaded] = useState<{ address: string; error: string } & LoadedChecks>(
    { address: '', tokenIds: [], checks: {}, error: '' },
  )

  useEffect(() => {
    if (!enabled || !address) return
    let cancelled = false
    loadMyChecks(address).then(
      result => { if (!cancelled) setLoaded({ address, ...result, error: '' }) },
      err => {
        if (cancelled) return
        const message = err instanceof Error ? err.message : String(err)
        setLoaded({ address, tokenIds: [], checks: {}, error: message })
      },
    )
    return () => { cancelled = true }
  }, [address, enabled])

  if (!enabled || !address) return NO_CHECKS
  if (loaded.address !== address) return { tokenIds: [], checks: {}, loading: true, error: '' }
  return { tokenIds: loaded.tokenIds, checks: loaded.checks, loading: false, error: loaded.error }
}
