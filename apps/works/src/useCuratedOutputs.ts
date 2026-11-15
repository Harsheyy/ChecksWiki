// apps/works/src/useCuratedOutputs.ts
import { useState, useCallback } from 'react'
import { fetchCurated, lockedResult } from './recipes'
import type { PermutationResult } from './useAllPermutations'
import type { Filters } from './filters'

export interface CuratedPermutationResult extends PermutationResult {
  likeCount: number
  userLiked: boolean
  /** Lowercased wallet of the earliest remaining liker — who found this first. */
  firstCurator?: string
}

export interface CuratedState {
  outputs: CuratedPermutationResult[]
  loading: boolean
  error: string
}

/**
 * The curated list. Opening a curated recipe costs credits, so the rows arrive
 * as sealed handles with their traits, likes and where they can be bought, not
 * as token ids: see recipes.ts. Which minter can fill a recipe and what it
 * costs are worked out by the server from each token's listing, since the
 * browser no longer knows which tokens they are.
 */
export function useCuratedOutputs() {
  const [state, setState] = useState<CuratedState>({
    outputs: [],
    loading: false,
    error: '',
  })

  const load = useCallback(async (
    filters: Filters,
    walletOnly: boolean,
    wallet: string | undefined,
  ) => {
    setState({ outputs: [], loading: true, error: '' })
    try {
      const rows = await fetchCurated({
        wallet,
        walletOnly,
        filters: {
          checks: filters.checks, colorBand: filters.colorBand, gradient: filters.gradient,
          speed: filters.speed, shift: filters.shift,
        },
      })
      // Every row is a distinct curated pair — show all of them, no dedupe by
      // rendered appearance (some pairs render similarly but are still
      // separate curations someone chose to keep).
      const outputs = rows.map(row => ({
        ...lockedResult(row, { fromTokenWorks: row.fromTokenWorks, marketMintable: row.marketMintable }),
        likeCount:    row.likeCount,
        userLiked:    row.userLiked,
        firstCurator: row.firstCurator?.toLowerCase(),
      }))
      setState({ outputs, loading: false, error: '' })
    } catch (e) {
      setState({ outputs: [], loading: false, error: (e as { message?: string })?.message ?? String(e) })
    }
  }, [])

  return { state, load }
}
