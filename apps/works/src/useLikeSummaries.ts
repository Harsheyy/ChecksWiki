// apps/works/src/useLikeSummaries.ts
import { useState, useEffect, useCallback } from 'react'
import { supabase } from '@checks-wiki/shared'
import { likedKey } from './useMyLikedKeys'

interface LikeSummaryRow {
  keeper_1_id: number
  burner_1_id: number
  keeper_2_id: number
  burner_2_id: number
  like_count: number
  first_curator: string | null
}

export interface LikeSummary {
  likeCount: number
  /** Lowercased wallet of the earliest remaining liker. */
  firstCurator?: string
}

/**
 * Every liked recipe's count + first curator, as one map keyed by likedKey().
 *
 * The Explore / Search / Patterns feeds are generated client-side and have no
 * like data of their own, so without this a card can't know that three other
 * people already found it. One fetch covers all of them: curated_outputs only
 * holds recipes somebody liked, which is a few dozen rows, not a few million.
 */
export function useLikeSummaries(enabled: boolean) {
  const [summaries, setSummaries] = useState<Map<string, LikeSummary>>(new Map())

  /**
   * Re-reads the whole map. Called after a like settles: optimistic updates
   * can't know who inherits attribution when the first curator unlikes a
   * recipe others have also liked, and re-reading 42 rows is cheaper than
   * tracking that locally.
   */
  const refresh = useCallback(async () => {
    if (!supabase) return
    const { data, error } = await supabase.rpc('get_like_summaries')
    if (error || !data) return
    const next = new Map<string, LikeSummary>()
    for (const r of data as LikeSummaryRow[]) {
      next.set(likedKey(r.keeper_1_id, r.burner_1_id, r.keeper_2_id, r.burner_2_id), {
        likeCount:    r.like_count,
        firstCurator: r.first_curator?.toLowerCase(),
      })
    }
    setSummaries(next)
  }, [])

  useEffect(() => {
    if (!enabled) return
    refresh()  // eslint-disable-line react-hooks/set-state-in-effect
  }, [enabled, refresh])

  return { summaries, setSummaries, refresh }
}
