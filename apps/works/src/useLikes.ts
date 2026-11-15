// apps/works/src/useLikes.ts
import { useState, useEffect, useCallback } from 'react'
import { fetchLikes, type LikeSummary } from './recipes'

export type { LikeSummary } from './recipes'

/**
 * Every liked recipe's count and first curator, and which of them this wallet
 * liked, keyed by recipe handle.
 *
 * The feeds have no like data of their own, so without this a card can't know
 * that three other people already found it. One fetch covers all of them: only
 * recipes somebody liked are listed, which is a few dozen rows.
 *
 * Keyed by handle and not by token ids because most cards no longer hold
 * their ids. A card built from ids looks its handle up (handleOf in
 * recipes.ts).
 */
export function useLikes(wallet: string | undefined, enabled: boolean) {
  const [summaries, setSummaries] = useState<Map<string, LikeSummary>>(new Map())
  const [likedKeys, setLikedKeys] = useState<Set<string>>(new Set())

  /**
   * Re-reads both. Called after a like settles: optimistic updates can't know
   * who inherits attribution when the first curator unlikes a recipe others
   * have also liked, and re-reading a few dozen rows is cheaper than tracking
   * that locally.
   */
  const refresh = useCallback(async () => {
    const likes = await fetchLikes(wallet)
    if (!likes) return
    setSummaries(likes.summaries)
    setLikedKeys(likes.mine)
  }, [wallet])

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    void fetchLikes(wallet).then(likes => {
      if (cancelled || !likes) return
      setSummaries(likes.summaries)
      setLikedKeys(likes.mine)
    })
    return () => { cancelled = true }
  }, [enabled, wallet])

  return { summaries, setSummaries, likedKeys, setLikedKeys, refresh }
}
