// apps/works/src/useGlobalTraitSearch.ts
import { useState, useCallback } from 'react'
import { supabase } from '@checks-wiki/shared'
import {
  attachChecks,
  rowToPermutationResult,
  type PermRow,
  type PermRowBasic,
} from './usePermutationsDB'
import type { PermutationResult } from './useAllPermutations'
import type { SearchFilters } from './searchFilters'

export const GLOBAL_TRAIT_LIMIT = 500

// Global search covers BOTH composite sources via the 069 view — Token Works
// (tokenstr_count = 4) and listed market rows (0). Searching only the former,
// as this hook did through 2026-08-16, made every color band below Twenty and
// every check count other than 20 return zero results, because the Token Works
// feed holds none of them.
const SEARCH_VIEW = 'searchable_permutations'

// tokenstr_count rides along on every row so each result can be tagged with
// where it came from — see toResult below.
interface SearchRow extends PermRowBasic {
  tokenstr_count: number
}

const SEARCH_COLUMNS =
  'keeper_1_id, burner_1_id, keeper_2_id, burner_2_id, abcd_checks, abcd_color_band, ' +
  'abcd_gradient, abcd_speed, abcd_shift, total_cost, tokenstr_count'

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

// fromTokenWorks is what TreePanel checks (`!== false`) before offering Buy
// All 4 and Mint Recipe, both of which call sellTargetNFT on the TokenStrategy
// contract. A market composite left untagged would advertise a purchase that
// cannot execute for tokens the contract does not hold — so the tag is derived
// per row rather than defaulted.
function toResult(row: PermRow & { tokenstr_count: number }): PermutationResult {
  return {
    ...rowToPermutationResult(row),
    fromTokenWorks: row.tokenstr_count === 4,
    // The searchable view holds only fully-Token-Works (4) and fully-market (0)
    // rows, so 0 is a safe all-OpenSea signal here.
    marketMintable: row.tokenstr_count === 0,
  }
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
        supabase.from(SEARCH_VIEW).select('*', { count: 'exact', head: true }),
        filters
      )
      if (countErr) throw countErr
      const total = count ?? 0

      // Random offset so repeated calls (shuffle) return different pages
      const offset = total > GLOBAL_TRAIT_LIMIT ? Math.floor(Math.random() * (total - GLOBAL_TRAIT_LIMIT)) : 0

      const { data, error } = await applyTraitFilters(
        supabase.from(SEARCH_VIEW).select(SEARCH_COLUMNS),
        filters
      ).order('rand_key').range(offset, offset + GLOBAL_TRAIT_LIMIT - 1)

      if (error) throw error

      const basicRows = (data ?? []) as unknown as SearchRow[]
      // attachChecks spreads each input row, so tokenstr_count survives the join
      const rows      = await attachChecks(basicRows) as (PermRow & { tokenstr_count: number })[]

      setState({
        permutations: rows.map(toResult),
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
