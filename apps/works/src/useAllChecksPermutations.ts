import { useState, useCallback } from 'react'
import { supabase } from '@checks-wiki/shared'
import {
  type PermRowBasic,
  type PermRow,
  attachChecks,
  rowToPermutationResult,
  type DBPermutationsState,
} from './usePermutationsDB'
import { readOpenSeaCache, writeOpenSeaCache } from './permutationsCache'

function fisherYates<T>(arr: T[]): T[] {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

const PAGE_SIZE = 900

export function useAllChecksPermutations() {
  const [state, setState] = useState<DBPermutationsState>({
    permutations: [],
    loading: false,
    error: '',
    total: 0,
  })

  const load = useCallback(async (force = false) => {
    if (!supabase) return

    if (!force) {
      const cached = readOpenSeaCache()
      if (cached) {
        setState({
          permutations: cached.map(r => ({ ...rowToPermutationResult(r), fromTokenWorks: false, marketMintable: true })),
          loading: false,
          error: '',
          total: cached.length,
        })
        return
      }
    }

    setState(prev => ({ ...prev, loading: true, error: '', permutations: [] }))
    try {
      // Server-chosen random page of fully-listed market composites
      // (migration 086; same `tokenstr_count = 0 AND is_all_listed` rule the
      // market_permutations view applies). The view is closed to anon since
      // 087, so the paid trait search can't be run as a filtered read here.
      const { data, error } = await supabase
        .rpc('get_feed_page', { p_source: 'market', p_limit: PAGE_SIZE })

      if (error) throw error

      const basicRows = (data ?? []) as unknown as PermRowBasic[]
      const rows: PermRow[] = fisherYates(await attachChecks(basicRows))

      writeOpenSeaCache(rows)

      setState({
        permutations: rows.map(r => ({ ...rowToPermutationResult(r), fromTokenWorks: false, marketMintable: true })),
        loading: false,
        error: '',
        total: rows.length,
      })
    } catch (e) {
      const raw = (e as { message?: string })?.message ?? String(e)
      const msg = raw.includes('canceling statement due to statement timeout')
        ? 'The database is under heavy load and the request timed out. Please refresh and try again.'
        : raw
      setState(prev => ({ ...prev, loading: false, error: msg }))
    }
  }, [])

  const shuffle = useCallback(() => load(true), [load])

  return { state, load, shuffle }
}

export type { DBPermutationsState }
