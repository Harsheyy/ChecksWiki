import { useEffect, useState } from 'react'
import { fetchSnapshot } from './fetchSnapshot'

/**
 * The two figures the calculator exists to compare, read from the same hourly
 * snapshot calc.checks.wiki renders.
 *
 * This talks to PostgREST directly instead of using @supabase/supabase-js. The
 * SDK doubled the landing bundle (200KB → 418KB) to fetch two numbers, which is
 * a poor trade on the page that has to paint fastest. The anon key is public by
 * design and the table is read-only through RLS, exactly as it is in the app
 * that already ships it.
 *
 * Everything degrades to `null`, and the art draws no numbers at all when it
 * gets them. A landing page is the wrong place to guess at a price: a stale
 * cron, a missing env var, or an empty table must show nothing rather than a
 * number someone might act on. `verdict` is derived from the pair rather than
 * assumed, so the balance can never tip toward the side that costs more.
 */
export interface LivePrices {
  buy: number | null
  build: number | null
  verdict: 'buy' | 'build' | null
}

const EMPTY: LivePrices = { buy: null, build: null, verdict: null }

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

const QUERY =
  'checkmath_snapshots?select=cheapest_single_price,optimal_combination_cost' +
  '&order=computed_at.desc&limit=1'

export function useLivePrices(): LivePrices {
  const [prices, setPrices] = useState<LivePrices>(EMPTY)

  useEffect(() => {
    if (!SUPABASE_URL || !SUPABASE_KEY) return

    const controller = new AbortController()

    void (async () => {
      try {
        const res = await fetchSnapshot(
          `${SUPABASE_URL}/rest/v1/${QUERY}`,
          { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` } },
          controller.signal,
        )
        if (!res) return

        const [row] = (await res.json()) as Array<Record<string, unknown>>
        if (!row) return

        const buy = numeric(row.cheapest_single_price)
        const build = numeric(row.optimal_combination_cost)

        setPrices({
          buy,
          build,
          verdict: buy !== null && build !== null ? (build < buy ? 'build' : 'buy') : null,
        })
      } catch {
        /* Offline, aborted, or malformed — the figure stays unnumbered. */
      }
    })()

    return () => controller.abort()
  }, [])

  return prices
}

/** PostgREST returns numerics as strings; anything unusable becomes null. */
function numeric(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value) : typeof value === 'number' ? value : NaN
  return Number.isFinite(n) && n > 0 ? n : null
}

/**
 * `0.2913` → `Ξ.291`, `17.426946` → `Ξ17.43`.
 *
 * Sub-1 prices drop the leading zero and keep three places; above 1 two places
 * is plenty and keeps the string short enough to sit inside a 36-unit tile at
 * 8px. Real values here run to ~Ξ17, so `toFixed(3)` everywhere would both
 * overflow the tile and imply precision the snapshot doesn't have.
 */
export function formatEth(value: number): string {
  return value < 1
    ? `Ξ${value.toFixed(3).replace(/^0/, '')}`
    : `Ξ${value.toFixed(2)}`
}
