import { useEffect, useState } from 'react'
import { fetchSnapshot } from './fetchSnapshot'
import { contentViewBox, svgFromArt, withViewBox, type CheckArt } from '@checks-wiki/shared/checksArt'

/**
 * The outputs people actually kept, rendered by the same code the contract
 * runs. The list comes ordered by like count (then by when the pair was first
 * liked), so the top of it is the most-liked composite on the site and the
 * landing page can take it as it comes.
 *
 * The art arrives already worked out. A curated recipe is paid content, and
 * composing one in the browser means holding its four tokens, so the `recipes`
 * edge function does the composing and sends only what to draw.
 *
 * A plain fetch rather than the SDK, the same trade as useLivePrices: this is
 * one call, and the SDK costs more than the whole page.
 *
 * Everything degrades to an empty array. The row falls back to its abstract
 * figure rather than to a broken tile.
 */
export interface CuratedRender {
  /** The recipe's sealed handle. Stable per recipe, so it serves as a key. */
  id: string
  likeCount: number
  checks: number | null
  colorBand: string | null
  /** Earliest remaining liker, derived live (migration 067). */
  curator: string | null
  /** ~4ms and ~8.5KB each, so it's generated on first display and kept. */
  svg: () => string
}

/* The cap is on what the page will cycle through, not on what's curated. Fifteen
 * is already ~26KB of structs on a page whose whole JS budget is 65KB, and a
 * cycle longer than this stops reading as "here are the good ones" anyway. */
const LIMIT = 15

interface CuratedRow {
  handle: string
  art: CheckArt | null
  checks: number | null
  colorBand: string | null
  likeCount: number
  firstCurator: string | null
}

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
// Set to a locally running copy of the `recipes` function to work on it
// without deploying. Unset everywhere else.
const LOCAL_RECIPES_URL = import.meta.env.VITE_RECIPES_FN_URL as string | undefined

export interface CuratedState {
  renders: CuratedRender[]
  /**
   * True only while the one RPC is in flight. The row shows a skeleton for this
   * window rather than the abstract fallback, so a slow fetch doesn't flash a
   * figure that means "no curated data" and then replace it a second later.
   * With no env vars there is nothing in flight, so it never starts true.
   */
  loading: boolean
}

export function useCuratedRenders(): CuratedState {
  const [renders, setRenders] = useState<CuratedRender[]>([])
  const [loading, setLoading] = useState(Boolean(SUPABASE_URL && SUPABASE_KEY))

  useEffect(() => {
    if (!SUPABASE_URL || !SUPABASE_KEY) return

    const controller = new AbortController()

    void (async () => {
      try {
        const res = await fetchSnapshot(
          LOCAL_RECIPES_URL ?? `${SUPABASE_URL}/functions/v1/recipes`,
          {
            method: 'POST',
            headers: {
              apikey: SUPABASE_KEY,
              Authorization: `Bearer ${SUPABASE_KEY}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ action: 'curated', limit: LIMIT, withArt: true }),
          },
          controller.signal,
        )
        if (!res) return

        const { rows } = (await res.json()) as { rows?: CuratedRow[] }
        if (!Array.isArray(rows)) return

        setRenders(rows.map(toRender).filter((r): r is CuratedRender => r !== null))
      } catch {
        /* Offline, aborted, or malformed — the row keeps its abstract figure. */
      } finally {
        /* Not on abort. StrictMode mounts the effect twice and aborts the first
         * run, so clearing here unconditionally reports "settled, nothing
         * curated" while the second request is still in flight — which flashed
         * the abstract fallback for a frame before the composites landed. An
         * aborted run has a successor (or no component left) to settle it. */
        if (!controller.signal.aborted) setLoading(false)
      }
    })()

    return () => controller.abort()
  }, [])

  return { renders, loading }
}

/** One curated row → one drawable composite, or null if the server could not draw it. */
function toRender(row: CuratedRow): CuratedRender | null {
  const art = row.art
  if (!art) return null

  let cached: string | undefined
  return {
    id: row.handle,
    likeCount: row.likeCount,
    checks: row.checks,
    colorBand: row.colorBand,
    curator: row.firstCurator ?? null,
    svg: () => {
      if (cached !== undefined) return cached
      try {
        /* Cropped to the marks. The contract draws into a fixed 680-unit
         * canvas that is mostly empty black for small counts, and at 54px
         * that padding was most of the tile — the composites read as faint
         * speckle until it comes off. */
        return (cached = withViewBox(svgFromArt(art), contentViewBox({ stored: { divisorIndex: art.divisorIndex } })))
      } catch {
        return (cached = '')
      }
    },
  }
}
