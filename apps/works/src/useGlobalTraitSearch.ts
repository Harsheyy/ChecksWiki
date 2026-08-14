// apps/works/src/useGlobalTraitSearch.ts
import { useState, useCallback } from 'react'
import { supabase } from '@checks-wiki/shared'
import {
  attachChecks,
  rowToPermutationResult,
  type PermRowBasic,
} from './usePermutationsDB'
import type { PermutationResult } from './useAllPermutations'
import type { SearchFilters } from './searchFilters'

export const GLOBAL_TRAIT_LIMIT = 500

export interface GlobalTraitSearchState {
  permutations: PermutationResult[]
  totalMatches: number      // 0 until the count query resolves
  capped: boolean           // true iff totalMatches > GLOBAL_TRAIT_LIMIT
  loading: boolean
  error: string
}

function applyTraitFilters(query: any, filters: SearchFilters): any {
  let q = query
  if (filters.checks.length > 0) {
    // abcd_checks is numeric in the DB; cast string options to int
    q = q.in('abcd_checks', filters.checks.map(s => parseInt(s, 10)))
  }
  if (filters.colorBand.length > 0) q = q.in('abcd_color_band', filters.colorBand)
  if (filters.gradient.length > 0)  q = q.in('abcd_gradient', filters.gradient)
  if (filters.speed.length > 0)     q = q.in('abcd_speed', filters.speed)
  if (filters.shift.length > 0)     q = q.in('abcd_shift', filters.shift)
  if (filters.priceMin)             q = q.gte('total_cost', parseFloat(filters.priceMin))
  if (filters.priceMax)             q = q.lte('total_cost', parseFloat(filters.priceMax))
  return q
}

export function useGlobalTraitSearch() {
  const [state, setState] = useState<GlobalTraitSearchState>({
    permutations: [], totalMatches: 0, capped: false, loading: false, error: '',
  })

  const run = useCallback(async (filters: SearchFilters) => {
    if (!supabase) return
    setState(prev => ({ ...prev, loading: true, error: '' }))

    try {
      // Count first — needed for the cap notice and to pick a random offset for shuffle
      const { count, error: countErr } = await applyTraitFilters(
        supabase.from('tokenworks_permutations').select('*', { count: 'exact', head: true }),
        filters
      )
      if (countErr) throw countErr
      const total = count ?? 0

      // Random offset so repeated calls (shuffle) return different pages
      const offset = total > GLOBAL_TRAIT_LIMIT ? Math.floor(Math.random() * (total - GLOBAL_TRAIT_LIMIT)) : 0

      const { data, error } = await applyTraitFilters(
        supabase.from('tokenworks_permutations').select(
          'keeper_1_id, burner_1_id, keeper_2_id, burner_2_id, abcd_checks, abcd_color_band, abcd_gradient, abcd_speed, abcd_shift, total_cost'
        ),
        filters
      ).order('rand_key').range(offset, offset + GLOBAL_TRAIT_LIMIT - 1)

      if (error) throw error

      const basicRows = (data ?? []) as unknown as PermRowBasic[]
      const rows      = await attachChecks(basicRows)

      setState({
        permutations: rows.map(rowToPermutationResult),
        totalMatches: total,
        capped: total > GLOBAL_TRAIT_LIMIT,
        loading: false,
        error: '',
      })
    } catch (e) {
      const msg = (e as { message?: string })?.message ?? String(e)
      setState({ permutations: [], totalMatches: 0, capped: false, loading: false, error: msg })
    }
  }, [])

  const reset = useCallback(() => {
    setState({ permutations: [], totalMatches: 0, capped: false, loading: false, error: '' })
  }, [])

  return { ...state, run, reset }
}
