// apps/works/src/useBackgroundPermutations.ts
//
// The scrolling art behind the Search / Patterns landing card. This used to
// pull 20 rows at a random offset from `permutations`, which meant the wall
// was whatever the feed happened to hold — overwhelmingly plain, since 85% of
// the feed has no gradient at all. It now draws from two curated pools:
//
//   • gradient composites from `permutations` (15.3k of 100k rows) — the
//     search page sells composites, so the backdrop should show them
//   • low-band and gradient tokens from `all_checks` — real minted tokens at
//     bands Twenty/Ten/Five/One (715 unburned), which the composite feed
//     cannot supply: every permutation output is a 20-check composite, and
//     bands below Forty only exist further down the burn tree
//
// Both halves feed one wall, interleaved so neither clumps.
import { useState, useEffect } from 'react'
import { supabase } from '@checks-wiki/shared'
import {
  attachChecks, rowToPermutationResult, fetchCheckStructMap, fromJSON,
  type PermRowBasic,
} from './usePermutationsDB'
import { generateSVGJS } from './checksArtJS'
import type { CheckStruct } from './checksArtJS'

// Five rows, each needing its own set of panels — SearchBackground deals
// these round-robin so no two rows show the same art. 20 per row is what the
// translateX(-50%) loop needs to stay seamless: panels are 110px on a 14px
// gap, so a row's unique half spans ~2,480px before it repeats.
const BG_COUNT   = 100
const CHUNK      = 4   // SVGs computed per frame before yielding to the browser
const COMPOSITES = 50  // of BG_COUNT; the remainder comes from real tokens

// Bands that only exist below the composite feed's 20-check output.
const LOW_BANDS = ['Twenty', 'Ten', 'Five', 'One']

// Densest real token the wall will show — see fetchCuratedTokenIds.
const MAX_TOKEN_CHECKS = 20

// Random-offset window for the gradient slice of `permutations`. The filtered
// set held 15,344 rows when this was written; the window is deliberately well
// under that so a smaller republish of the feed still lands inside it, and a
// short read falls back to offset 0 rather than returning nothing.
const GRADIENT_WINDOW = 14_000

// A single already-rendered panel. Kept as a thunk so the chunked loop below
// can spread the actual SVG generation across frames — that work is the
// expensive part, not the fetching.
type PanelSource = () => string | undefined

function shuffle<T>(arr: T[]): T[] {
  const out = [...arr]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

// Alternates the two pools so the wall never shows a run of one kind. Falls
// through to whichever pool still has entries once the other runs dry.
function interleave<T>(a: T[], b: T[]): T[] {
  const out: T[] = []
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (i < a.length) out.push(a[i])
    if (i < b.length) out.push(b[i])
  }
  return out
}

type Db = NonNullable<typeof supabase>

const PERM_COLUMNS =
  'keeper_1_id, burner_1_id, keeper_2_id, burner_2_id, abcd_checks, abcd_color_band, abcd_gradient, abcd_speed, abcd_shift, total_cost'

// Composites that actually have a gradient. `abcd_gradient` is the word form
// ('Linear', 'Double Linear', 'Double Angled'), so "has one" is neq None.
async function fetchGradientComposites(db: Db, limit: number): Promise<PermRowBasic[]> {
  const read = async (offset: number) => {
    const { data, error } = await db
      .from('tokenworks_permutations')
      .select(PERM_COLUMNS)
      .neq('abcd_gradient', 'None')
      .order('rand_key')
      .range(offset, offset + limit - 1)
    return error || !data ? [] : (data as unknown as PermRowBasic[])
  }

  const rows = await read(Math.floor(Math.random() * GRADIENT_WINDOW))
  return rows.length >= limit ? rows : read(0)
}

// Real tokens carrying what the composite feed can't: a band of Twenty or
// below, or a gradient. Ids are fetched whole (one small column) and sampled
// client-side — a random `.range()` here would return a contiguous token_id
// block, which reads as a clump of near-identical mints rather than a random
// draw.
//
// The checks_count ceiling is a cost decision, not a taste one. 1,318 of the
// 1,523 qualifying tokens are 80-check, and SearchBackground paints each SVG
// ten times (five rows over a doubled array) — an unfiltered draw would take
// the wall from ~4k animated <use> elements to ~10k. Capping at 20 keeps that
// flat, and the sub-20 tokens are the low-band ones anyway, which is what the
// backdrop is here to show off.
async function fetchCuratedTokenIds(db: Db, limit: number): Promise<number[]> {
  const read = async (maxChecks: number | null) => {
    let q = db
      .from('all_checks')
      .select('token_id')
      .eq('is_burned', false)
      .or(`color_band.in.(${LOW_BANDS.join(',')}),gradient.neq.None`)
    if (maxChecks !== null) q = q.lte('checks_count', maxChecks)
    const { data, error } = await q
    return error || !data ? [] : (data as { token_id: number }[]).map(r => r.token_id)
  }

  // Falls back to the whole curated set if the light pool ever empties out
  // (tokens burn, and 128 is a small population to depend on).
  const light = await read(MAX_TOKEN_CHECKS)
  const ids = light.length >= limit ? light : await read(null)
  return shuffle(ids).slice(0, limit)
}

// The original source, kept as the top-up: if either curated pool is short
// (feed mid-swap, network failure), the backdrop fills out with arbitrary
// permutations instead of rendering a half-empty wall.
async function fetchAnyComposites(db: Db, limit: number): Promise<PermRowBasic[]> {
  // Through the view, not the base table: since the merge (064) `permutations`
  // holds both feeds, and the 90k offset below assumes the Token Works half's
  // row count.
  const offset = Math.floor(Math.random() * 90_000)
  const { data, error } = await db
    .from('tokenworks_permutations')
    .select(PERM_COLUMNS)
    .order('rand_key')
    .range(offset, offset + limit - 1)

  if (error || !data) return []
  return data as unknown as PermRowBasic[]
}

export interface BackgroundArt {
  svgs: string[]
  loading: boolean
}

export function useBackgroundPermutations(): BackgroundArt {
  const [svgs, setSvgs] = useState<string[]>([])
  // `supabase` is a module constant, not reactive state — deriving the
  // initial value keeps this out of the effect body, where a synchronous
  // setState would cost an extra render pass.
  const [loading, setLoading] = useState(() => !!supabase)

  useEffect(() => {
    if (!supabase) return
    let cancelled = false

    const db = supabase  // non-null (checked above)
    const run = async () => {
      const [gradientRows, tokenIds] = await Promise.all([
        fetchGradientComposites(db, COMPOSITES),
        fetchCuratedTokenIds(db, BG_COUNT - COMPOSITES),
      ])
      if (cancelled) return

      // Structs for both halves: attachChecks resolves the four parents of
      // each composite, fetchCheckStructMap the single-token panels. Both go
      // through the same module-level struct cache.
      const [composites, structMap] = await Promise.all([
        attachChecks(gradientRows),
        fetchCheckStructMap(tokenIds),
      ])
      if (cancelled) return

      const compositePanels: PanelSource[] =
        composites.map(row => () => rowToPermutationResult(row).nodeAbcd.svg)

      const tokenPanels: PanelSource[] = tokenIds
        .map(id => structMap.get(id))
        .filter((s): s is NonNullable<typeof s> => !!s)
        // Root tokens reference no burned children, so the virtual map is empty.
        .map(struct => () => generateSVGJS(fromJSON(struct), new Map<number, CheckStruct>()))

      let panels = interleave(compositePanels, tokenPanels)

      // A visibly sparse wall reads as a loading failure, so top up rather
      // than render what little the curated pools returned.
      if (panels.length < BG_COUNT) {
        const filler = await fetchAnyComposites(db, BG_COUNT - panels.length)
        if (cancelled) return
        const fillerRows = await attachChecks(filler)
        if (cancelled) return
        panels = [...panels, ...fillerRows.map(row => () => rowToPermutationResult(row).nodeAbcd.svg)]
      }

      const out: string[] = []
      for (let i = 0; i < panels.length; i++) {
        const svg = panels[i]()
        if (svg) out.push(svg)

        // Yield to the browser between chunks so UI interactions stay
        // responsive. This deliberately does NOT publish partial results: at
        // 100 panels, committing every fourth one made the wall assemble
        // itself panel by panel in front of the user. The skeleton covers the
        // wait instead, and the finished set lands in one commit.
        if ((i + 1) % CHUNK === 0) {
          await new Promise<void>(r => setTimeout(r, 0))
          if (cancelled) return
        }
      }

      if (!cancelled) {
        setSvgs(out)
        setLoading(false)
      }
    }

    run().catch(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [])

  return { svgs, loading }
}
