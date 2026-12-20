import { useEffect, useState } from 'react'
import { supabase, hasSupabase } from '@checks-wiki/shared'
import { isChainMode } from './chain'

export interface IndexedPool {
  goalAtCloseWei: bigint | null
  peakFundingBps: number
}

/**
 * The two numbers the contract cannot know.
 *
 * A pool's funding target is `checkmath quote x (1 + buffer)` and the quote
 * moves hourly, so what a pool was chasing when it closed — and the highest
 * ratio of raised to goal it ever reached — exist only because `sync-accelerator`
 * sampled them while the pool was live. Neither can be derived from chain state
 * afterwards, which is why the indexer had to exist before the first deposit.
 *
 * An absent row is not an error. A pool that closed before the indexer ran has
 * no history and the UI shows an em dash, which is the honest answer rather
 * than a number invented to fill the column.
 *
 * Read once rather than polled: these only change when a pool closes, and the
 * pool list around them refreshes on its own.
 */
export function usePoolIndex(): Map<number, IndexedPool> {
  const [rows, setRows] = useState<Map<number, IndexedPool>>(() => new Map())

  useEffect(() => {
    if (!isChainMode() || !hasSupabase() || !supabase) return
    let cancelled = false

    const db = supabase
    void (async () => {
      const { data, error } = await db
        .from('accelerator_pools')
        .select('pool_id, goal_at_close_wei, peak_funding_bps')

      if (cancelled || error || !data) return

      setRows(
        new Map(
          data.map(row => [
            Number(row.pool_id),
            {
              // numeric(78,0) arrives as a string, because it does not fit a
              // JS number. Parse it as a bigint or not at all.
              goalAtCloseWei:
                row.goal_at_close_wei === null ? null : BigInt(row.goal_at_close_wei),
              peakFundingBps: row.peak_funding_bps ?? 0,
            },
          ]),
        ),
      )
    })()

    return () => {
      cancelled = true
    }
  }, [])

  return rows
}
