import { useEffect, useState } from 'react'
import { supabase, hasSupabase } from '@checks-wiki/shared'

export type Collection = 'checks-vv' | 'editions'

export interface CombinationItem {
  tokenId: number
  checksCount: number
  ethPrice: number
  collection: Collection
  /**
   * TokenStrategy-held. Still a Checks VV token that merges normally, but it
   * has no OpenSea listing — see marketUrl in tiers.ts. Absent, not false,
   * on everything else.
   */
  tokenWorks?: boolean
}

/**
 * One of the two combination variants. `withEditions` pools Checks Editions
 * into the weight-1 tier as an economic equivalent of an 80-check — a price
 * signal that isn't executable, since an Edition has to be minted into a
 * Checks Original first. `noEditions` is Checks VV only: the bag can be
 * bought and merged exactly as listed.
 *
 * A null totalCost means "no number for this variant" and never zero. It has
 * two causes that the row cannot tell apart: inventory too thin to reach 64
 * weight-units, or a snapshot written before 2026-08-17, when the
 * Editions-free variant did not exist and which cannot be backfilled. Only
 * the newest row is read here, so the second cause is possible for at most
 * one hour after deploy — until the next :30 sync — and the empty state is
 * phrased to be true either way.
 */
export interface CombinationVariant {
  totalCost: number | null
  items: CombinationItem[]
}

export interface CheckmathSnapshot {
  computedAt: string
  cheapestSinglePrice: number | null
  cheapestSingleTokenId: number | null
  /** The cheapest single is a Token Works token, so it isn't on OpenSea. */
  cheapestSingleIsTokenWorks: boolean
  /**
   * The with-Editions variant, kept flat because the history chart consumes
   * it directly and plots that series and only that one. Same numbers as
   * `combinationWithEditions`; the card reads the variant pair instead.
   */
  optimalCombinationCost: number | null
  optimalCombinationItems: CombinationItem[]
  combinationWithEditions: CombinationVariant
  combinationNoEditions: CombinationVariant
  checksSweepCost: number | null
  checksSweepCount: number
  editionsSweepCost: number | null
  editionsSweepCount: number
  tokenworksSweepCost: number | null
  tokenworksSweepCount: number
}

interface SnapshotRow {
  computed_at: string
  cheapest_single_price: number | null
  cheapest_single_token_id: number | null
  cheapest_single_is_tokenworks: boolean | null
  optimal_combination_cost: number | null
  optimal_combination: { items: CombinationItem[] } | null
  optimal_combination_no_editions_cost: number | null
  optimal_combination_no_editions: { items: CombinationItem[] } | null
  checks_sweep_cost: number | null
  checks_sweep_count: number | null
  editions_sweep_cost: number | null
  editions_sweep_count: number | null
  tokenworks_sweep_cost: number | null
  tokenworks_sweep_count: number | null
}

export function useCheckmathSnapshot() {
  const [snapshot, setSnapshot] = useState<CheckmathSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false

    async function load() {
      if (!hasSupabase() || !supabase) {
        if (!cancelled) {
          setError('Supabase not configured')
          setLoading(false)
        }
        return
      }

      const { data, error: fetchError } = await supabase
        .from('checkmath_snapshots')
        // Written out by hand: a column added to SnapshotRow but not to this
        // string is `undefined` at runtime with no type error. Keep the two
        // in step.
        .select('computed_at, cheapest_single_price, cheapest_single_token_id, cheapest_single_is_tokenworks, optimal_combination_cost, optimal_combination, optimal_combination_no_editions_cost, optimal_combination_no_editions, checks_sweep_cost, checks_sweep_count, editions_sweep_cost, editions_sweep_count, tokenworks_sweep_cost, tokenworks_sweep_count')
        .order('computed_at', { ascending: false })
        .limit(1)
        .maybeSingle<SnapshotRow>()

      if (cancelled) return

      if (fetchError) {
        setError(fetchError.message)
      } else if (data) {
        setSnapshot({
          computedAt: data.computed_at,
          cheapestSinglePrice: data.cheapest_single_price,
          cheapestSingleTokenId: data.cheapest_single_token_id,
          cheapestSingleIsTokenWorks: data.cheapest_single_is_tokenworks === true,
          optimalCombinationCost: data.optimal_combination_cost,
          optimalCombinationItems: data.optimal_combination?.items ?? [],
          combinationWithEditions: {
            totalCost: data.optimal_combination_cost,
            items: data.optimal_combination?.items ?? [],
          },
          combinationNoEditions: {
            totalCost: data.optimal_combination_no_editions_cost ?? null,
            items: data.optimal_combination_no_editions?.items ?? [],
          },
          checksSweepCost: data.checks_sweep_cost,
          checksSweepCount: data.checks_sweep_count ?? 0,
          editionsSweepCost: data.editions_sweep_cost,
          editionsSweepCount: data.editions_sweep_count ?? 0,
          tokenworksSweepCost: data.tokenworks_sweep_cost,
          tokenworksSweepCount: data.tokenworks_sweep_count ?? 0,
        })
      } else {
        setError('No snapshot data yet')
      }
      setLoading(false)
    }

    load()
    return () => { cancelled = true }
  }, [])

  return { snapshot, loading, error }
}
