// apps/works/src/useGlobalTraitSearch.ts
import { useState, useCallback } from 'react'
import { supabase } from '@checks-wiki/shared'
import { lockedResult, type LockedRow } from './recipes'
import type { PermutationResult } from './useAllPermutations'
import type { SearchFilters } from './searchFilters'

export const GLOBAL_TRAIT_LIMIT = 500

// Global search covers BOTH composite sources — Token Works (tokenstr_count =
// 4) and listed market rows (0). Searching only the former, as this hook did
// through 2026-08-16, made every color band below Twenty and every check count
// other than 20 return zero results, because the Token Works feed holds none.
//
// It is a PAID read, so it runs server-side: the `trait-search` edge function
// charges `search_query` and queries in one call. Until 2026-11 the charge was
// client-side and this hook queried the anon-readable searchable_permutations
// view directly, which let anyone with the public key search for free.

// Each match arrives as a sealed handle with its traits and cost, not as token
// ids: the search charge buys the list of what matches, and opening one is its
// own charge, made by the server that holds the recipe (see recipes.ts).
//
// tokenstrCount rides along on every row so each result can be tagged with
// where it came from — see toResult below.
interface SearchRow extends LockedRow {
  tokenstrCount: number
}

export interface TraitSearchAuth {
  walletAddress: string
  sessionToken: string
  // Same key + same filters = the server replays the charge and returns a
  // fresh random window (a free shuffle). New filters are always charged.
  idempotencyKey: string
}

export interface TraitSearchOutcome {
  ok: boolean
  message: string   // 'ok' | 'insufficient_balance' | 'invalid_session' | …
  newBalance: number | null
}

interface EdgeResponse {
  success: boolean
  newBalance: number | null
  message: string
  charged?: boolean
  total?: number
  freeShufflesLeft?: number
  rows?: SearchRow[]
}

const SERVE_RETRIES = 2

export interface GlobalTraitSearchState {
  permutations: PermutationResult[]
  totalMatches: number      // 0 until the count query resolves
  capped: boolean           // true iff totalMatches > GLOBAL_TRAIT_LIMIT
  /** Shuffles of this search left before the next one is charged; null if unknown. */
  freeShufflesLeft: number | null
  loading: boolean
  error: string
}

// fromTokenWorks is what TreePanel checks (`!== false`) before offering Buy
// All 4 and Mint Recipe, both of which call sellTargetNFT on the TokenStrategy
// contract. A market composite left untagged would advertise a purchase that
// cannot execute for tokens the contract does not hold — so the tag is derived
// per row rather than defaulted.
function toResult(row: SearchRow): PermutationResult {
  return lockedResult(row, {
    fromTokenWorks: row.tokenstrCount === 4,
    // The searchable view holds only fully-Token-Works (4) and fully-market (0)
    // rows, so 0 is a safe all-OpenSea signal here.
    marketMintable: row.tokenstrCount === 0,
  })
}

export function useGlobalTraitSearch() {
  const [state, setState] = useState<GlobalTraitSearchState>({
    permutations: [], totalMatches: 0, capped: false, freeShufflesLeft: null, loading: false, error: '',
  })

  const run = useCallback(async (filters: SearchFilters, auth: TraitSearchAuth): Promise<TraitSearchOutcome> => {
    if (!supabase) return { ok: false, message: 'no_supabase', newBalance: null }
    setState(prev => ({ ...prev, loading: true, error: '' }))

    try {
      let res: EdgeResponse | null = null
      for (let attempt = 0; attempt <= SERVE_RETRIES; attempt++) {
        const { data, error } = await supabase.functions.invoke<EdgeResponse>('trait-search', {
          body: { ...auth, walletAddress: auth.walletAddress.toLowerCase(), filters, v: 2 },
        })
        // Non-2xx arrives as `error` with the JSON body on error.context.
        res = data ?? await readErrorBody(error)
        if (res?.success || !res?.charged) break
      }
      if (!res?.success) {
        const message = res?.message ?? 'search_failed'
        setState(prev => ({ ...prev, loading: false,
          // A declined charge leaves the previous results in place; the
          // caller shows the funding prompt or the reason instead.
          error: message === 'insufficient_balance' ? '' : `Search failed (${message}).` }))
        return { ok: false, message, newBalance: res?.newBalance ?? null }
      }

      const total = res.total ?? 0
      setState({
        permutations: (res.rows ?? []).map(toResult),
        totalMatches: total,
        capped: total > GLOBAL_TRAIT_LIMIT,
        freeShufflesLeft: res.freeShufflesLeft ?? null,
        loading: false,
        error: '',
      })
      return { ok: true, message: 'ok', newBalance: res.newBalance }
    } catch (e) {
      const msg = (e as { message?: string })?.message ?? String(e)
      setState({ permutations: [], totalMatches: 0, capped: false, freeShufflesLeft: null, loading: false, error: msg })
      return { ok: false, message: msg, newBalance: null }
    }
  }, [])

  const reset = useCallback(() => {
    setState({ permutations: [], totalMatches: 0, capped: false, freeShufflesLeft: null, loading: false, error: '' })
  }, [])

  return { ...state, run, reset }
}

async function readErrorBody(error: unknown): Promise<EdgeResponse | null> {
  const ctx = (error as { context?: Response } | null)?.context
  if (!ctx || typeof ctx.json !== 'function') return null
  try { return await ctx.json() as EdgeResponse } catch { return null }
}
