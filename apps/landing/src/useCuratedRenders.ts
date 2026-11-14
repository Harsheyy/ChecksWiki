import { useEffect, useState } from 'react'
import { fetchSnapshot } from './fetchSnapshot'
import {
  buildL2RenderMap,
  computeL2,
  contentViewBox,
  fromJSON,
  generateSVGJS,
  simulateCompositeJS,
  withViewBox,
  type CheckStructJSON,
} from '@checks-wiki/shared/checksArt'

/**
 * The outputs people actually kept, rendered by the same code the contract
 * runs. get_curated_outputs already orders by like_count DESC (then by when the
 * pair was first liked), so the top of this list is the most-liked composite on
 * the site and the landing page can take it as it comes.
 *
 * Same PostgREST-over-SDK trade as useLivePrices, for the same reason: this is
 * one RPC call, and the SDK costs more than the whole page. `viem`'s keccak
 * comes in with the art port — about 5KB gzipped, which is what composing a
 * check honestly costs, since every colour index is a hash of the seed.
 *
 * Everything degrades to an empty array. The row falls back to its abstract
 * figure rather than to a broken tile.
 */
export interface CuratedRender {
  id: number
  likeCount: number
  /** keeper 1, burner 1, keeper 2, burner 2 — explore's ?recipe= deep link. */
  recipe: [number, number, number, number]
  checks: number | null
  colorBand: string | null
  /** Earliest remaining liker — derived live in get_curated_outputs (migration 067). */
  curator: string | null
  /** ~4ms and ~8.5KB each, so it's generated on first display and kept. */
  svg: () => string
}

/* The cap is on what the page will cycle through, not on what's curated. Fifteen
 * is already ~26KB of structs on a page whose whole JS budget is 65KB, and a
 * cycle longer than this stops reading as "here are the good ones" anyway. */
const LIMIT = 15

interface CuratedRow {
  id: number
  keeper_1_id: number
  burner_1_id: number
  keeper_2_id: number
  burner_2_id: number
  abcd_checks: number | null
  abcd_color_band: string | null
  like_count: number
  first_curator?: string | null
  k1_struct: CheckStructJSON | null
  b1_struct: CheckStructJSON | null
  k2_struct: CheckStructJSON | null
  b2_struct: CheckStructJSON | null
}

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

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
          `${SUPABASE_URL}/rest/v1/rpc/get_curated_outputs`,
          {
            method: 'POST',
            headers: {
              apikey: SUPABASE_KEY,
              Authorization: `Bearer ${SUPABASE_KEY}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ p_limit: LIMIT }),
          },
          controller.signal,
        )
        if (!res) return

        const rows = (await res.json()) as CuratedRow[]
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

/**
 * One curated pair → one composite. Rows predate the struct columns (they were
 * added by a later migration) can come back with nulls, and a pair is only
 * renderable if all four parents are present — the works app drops those the
 * same way, so the landing page must too rather than rendering three quarters
 * of a composite.
 */
function toRender(row: CuratedRow): CuratedRender | null {
  const { k1_struct, b1_struct, k2_struct, b2_struct } = row
  if (!k1_struct || !b1_struct || !k2_struct || !b2_struct) return null

  try {
    const k1 = fromJSON(k1_struct)
    const b1 = fromJSON(b1_struct)
    const k2 = fromJSON(k2_struct)
    const b2 = fromJSON(b2_struct)

    /* Structs are cheap and are needed to know the row renders at all; the SVG
     * string is neither, so it waits until something puts it on screen. */
    const l1a = simulateCompositeJS(k1, b1, row.burner_1_id)
    const l1b = simulateCompositeJS(k2, b2, row.burner_2_id)
    const abcd = computeL2(l1a, l1b)
    const map = buildL2RenderMap(l1a, l1b, b1, b2)

    let cached: string | undefined
    return {
      id: row.id,
      likeCount: row.like_count,
      recipe: [row.keeper_1_id, row.burner_1_id, row.keeper_2_id, row.burner_2_id],
      checks: row.abcd_checks,
      colorBand: row.abcd_color_band,
      curator: row.first_curator ?? null,
      svg: () => {
        if (cached !== undefined) return cached
        try {
          /* Cropped to the marks. The contract draws into a fixed 680-unit
           * canvas that is mostly empty black for small counts, and at 54px
           * that padding was most of the tile — the composites read as faint
           * speckle until it comes off. */
          return (cached = withViewBox(generateSVGJS(abcd, map), contentViewBox(abcd)))
        } catch {
          return (cached = '')
        }
      },
    }
  } catch {
    return null
  }
}
