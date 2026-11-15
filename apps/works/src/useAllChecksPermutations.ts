import { useState, useCallback } from 'react'
import { type DBPermutationsState } from './usePermutationsDB'
import { readOpenSeaCache, writeOpenSeaCache } from './permutationsCache'
import { fetchMarketFeed, lockedResult, type LockedRow } from './recipes'
import { shuffled } from './utils'

const PAGE_SIZE = 900

// Every row is a fully-listed market composite, which is what the market
// minter can fill.
const toResult = (row: LockedRow) => lockedResult(row, { fromTokenWorks: false, marketMintable: true })

/**
 * The OpenSea feed. Opening a recipe here costs credits, so the rows arrive as
 * sealed handles with their traits and cost, not as token ids: see recipes.ts.
 */
export function useAllChecksPermutations() {
  const [state, setState] = useState<DBPermutationsState>({
    permutations: [],
    loading: false,
    error: '',
    total: 0,
  })

  const load = useCallback(async (force = false) => {
    if (!force) {
      const cached = readOpenSeaCache()
      if (cached) {
        setState({ permutations: cached.map(toResult), loading: false, error: '', total: cached.length })
        return
      }
    }

    setState(prev => ({ ...prev, loading: true, error: '', permutations: [] }))
    try {
      // A server-chosen random page of fully-listed market composites.
      const rows = shuffled(await fetchMarketFeed(PAGE_SIZE))
      writeOpenSeaCache(rows)
      setState({ permutations: rows.map(toResult), loading: false, error: '', total: rows.length })
    } catch (e) {
      const msg = (e as { message?: string })?.message ?? String(e)
      setState(prev => ({ ...prev, loading: false, error: msg }))
    }
  }, [])

  const shuffle = useCallback(() => load(true), [load])

  return { state, load, shuffle }
}

export type { DBPermutationsState }
