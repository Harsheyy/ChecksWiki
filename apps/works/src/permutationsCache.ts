// apps/works/src/permutationsCache.ts
import type { PermRow } from './usePermutationsDB'
import type { LockedRow } from './recipes'

const KEYS = {
  tokenWorks: 'checks-wiki-perms-v3',
  // v3: rows are sealed handles. A v2 entry held token ids and structs.
  opensea:    'checks-wiki-perms-opensea-v3',
} as const

const TTL_MS = 10 * 60 * 1000 // 10 minutes

interface CacheEntry<T> {
  rows:      T[]
  expiresAt: number
}

function read<T>(key: string): T[] | null {
  try {
    const raw = sessionStorage.getItem(key)
    if (!raw) return null
    const entry = JSON.parse(raw) as CacheEntry<T>
    if (Date.now() > entry.expiresAt) {
      sessionStorage.removeItem(key)
      return null
    }
    return entry.rows
  } catch {
    return null
  }
}

function write<T>(key: string, rows: T[]): void {
  try {
    const entry: CacheEntry<T> = { rows, expiresAt: Date.now() + TTL_MS }
    sessionStorage.setItem(key, JSON.stringify(entry))
  } catch {
    // QuotaExceededError or private-browsing restriction — silently ignore
  }
}

export const readCache       = () => read<PermRow>(KEYS.tokenWorks)
export const writeCache      = (rows: PermRow[]) => write(KEYS.tokenWorks, rows)
export const readOpenSeaCache  = () => read<LockedRow>(KEYS.opensea)
export const writeOpenSeaCache = (rows: LockedRow[]) => write(KEYS.opensea, rows)
