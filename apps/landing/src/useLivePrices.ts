import { useEffect, useState } from 'react'
import { fromJSON, resolveCheckColors, type CheckStructJSON } from '@checks-wiki/shared/checksArt'
import { fetchSnapshot } from './fetchSnapshot'

/**
 * The two figures the calculator exists to compare, read from the same hourly
 * snapshot checks.wiki/calc renders.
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
 *
 * `buyColor` is the real colour of the specific token the snapshot says is the
 * cheapest single right now — the figure paints its Buy pan with it, so the
 * pan shows the actual piece you would be buying rather than a stand-in. It
 * costs one extra 416-byte request and is the last thing to arrive, so the
 * figure has to read without it.
 */
export interface LivePrices {
  buy: number | null
  build: number | null
  verdict: 'buy' | 'build' | null
  buyColor: string | null
}

const EMPTY: LivePrices = { buy: null, build: null, verdict: null, buyColor: null }

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

/* cheapest_single_token_id rides along on the query that was already being
 * made — it adds 32 bytes. The full optimal_combination is deliberately NOT
 * selected: it is 3.9KB of token list, and the only thing this page would do
 * with it is count the entries. */
const QUERY =
  'checkmath_snapshots?select=cheapest_single_price,optimal_combination_cost,cheapest_single_token_id' +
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

        /* Prices first, colour second. The verdict is what the row is for, and
         * making it wait on a second request would hold the whole sentence back
         * for the sake of one pan's fill. */
        setPrices({
          buy,
          build,
          verdict: buy !== null && build !== null ? (build < buy ? 'build' : 'buy') : null,
          buyColor: null,
        })

        const color = await fetchBuyColor(row.cheapest_single_token_id, controller.signal)
        if (color) setPrices(prev => ({ ...prev, buyColor: color }))
      } catch {
        /* Offline, aborted, or malformed — the figure stays unnumbered. */
      }
    })()

    return () => controller.abort()
  }, [])

  return prices
}

/**
 * The real colour of the cheapest single, resolved through the same branches
 * the renderer uses — an unrevealed token is grey and the Black Check is black,
 * and both are answers the figure should show rather than guess around.
 *
 * A single check's whole artwork is one mark in one colour, so the pan paints
 * the glyph it already has rather than embedding a 680-unit canvas to show
 * roughly 9% of it. Any failure leaves the pan its default grey.
 */
async function fetchBuyColor(tokenId: unknown, signal: AbortSignal): Promise<string | null> {
  if (typeof tokenId !== 'number' || !SUPABASE_URL || !SUPABASE_KEY) return null

  const res = await fetchSnapshot(
    `${SUPABASE_URL}/rest/v1/all_checks?select=check_struct&token_id=eq.${tokenId}`,
    { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` } },
    signal,
  )
  if (!res) return null

  try {
    const [row] = (await res.json()) as Array<{ check_struct: CheckStructJSON | null }>
    if (!row?.check_struct) return null
    return `#${resolveCheckColors(fromJSON(row.check_struct), new Map()).checkColors[0]}`
  } catch {
    return null
  }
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
