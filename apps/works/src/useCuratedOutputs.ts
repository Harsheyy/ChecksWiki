// apps/works/src/useCuratedOutputs.ts
import { useState, useCallback } from 'react'
import { supabase } from '@checks-wiki/shared'
import { fromJSON, type CheckStructJSON } from './usePermutationsDB'
import { simulateCompositeJS, generateSVGJS, computeL2, buildL2RenderMap } from './checksArtJS'
import { mapCheckAttributes, type CheckStruct } from './utils'
import type { PermutationResult } from './useAllPermutations'
import type { Filters } from './components/FilterBar'

interface CuratedRow {
  id: number
  keeper_1_id: number
  burner_1_id: number
  keeper_2_id: number
  burner_2_id: number
  abcd_checks: number
  abcd_color_band: string
  abcd_gradient: string
  abcd_speed: string
  abcd_shift: string | null
  k1_struct: CheckStructJSON | null
  b1_struct: CheckStructJSON | null
  k2_struct: CheckStructJSON | null
  b2_struct: CheckStructJSON | null
  like_count: number
  user_liked: boolean
  first_liked_at: string
  // Optional so a frontend that ships ahead of migration 067 degrades to "no
  // attribution" instead of throwing — see the 2026-08-14 deploy-order
  // incident. Migration first, frontend second; this is the safety net.
  first_curator?: string | null
  first_curated_at?: string | null
}

export interface CuratedPermutationResult extends PermutationResult {
  outputId: number
  likeCount: number
  userLiked: boolean
  /** Lowercased wallet of the earliest remaining liker — who found this first. */
  firstCurator?: string
}

function buildCuratedResult(row: CuratedRow): CuratedPermutationResult | null {
  const k1s = row.k1_struct
  const b1s = row.b1_struct
  const k2s = row.k2_struct
  const b2s = row.b2_struct
  if (!k1s || !b1s || !k2s || !b2s) return null

  const id0 = String(row.keeper_1_id)
  const id1 = String(row.burner_1_id)
  const id2 = String(row.keeper_2_id)
  const id3 = String(row.burner_2_id)

  try {
    const k1 = fromJSON(k1s)
    const b1 = fromJSON(b1s)
    const k2 = fromJSON(k2s)
    const b2 = fromJSON(b2s)

    const l1aStruct  = simulateCompositeJS(k1, b1, row.burner_1_id)
    const l1bStruct  = simulateCompositeJS(k2, b2, row.burner_2_id)
    const abcdStruct = computeL2(l1aStruct, l1bStruct)
    const abcdMap    = buildL2RenderMap(l1aStruct, l1bStruct, b1, b2)

    let _k1Svg:   string | undefined
    let _b1Svg:   string | undefined
    let _k2Svg:   string | undefined
    let _b2Svg:   string | undefined
    let _l1aSvg:  string | undefined
    let _l1bSvg:  string | undefined
    let _abcdSvg: string | undefined

    const base: PermutationResult = {
      def: {
        indices:  [0, 1, 2, 3],
        label:    `#${id0}▸#${id1}, #${id2}▸#${id3}`,
        tokenIds: [id0, id1, id2, id3],
      },
      nodeA: {
        name: `Token #${id0}`,
        attributes: mapCheckAttributes(k1),
        loading: false, error: '',
        get svg() {
          if (_k1Svg !== undefined) return _k1Svg
          try { return (_k1Svg = generateSVGJS(k1, new Map())) } catch { return (_k1Svg = '') }
        },
      },
      nodeB: {
        name: `Token #${id1}`,
        attributes: mapCheckAttributes(b1),
        loading: false, error: '',
        get svg() {
          if (_b1Svg !== undefined) return _b1Svg
          try { return (_b1Svg = generateSVGJS(b1, new Map())) } catch { return (_b1Svg = '') }
        },
      },
      nodeC: {
        name: `Token #${id2}`,
        attributes: mapCheckAttributes(k2),
        loading: false, error: '',
        get svg() {
          if (_k2Svg !== undefined) return _k2Svg
          try { return (_k2Svg = generateSVGJS(k2, new Map())) } catch { return (_k2Svg = '') }
        },
      },
      nodeD: {
        name: `Token #${id3}`,
        attributes: mapCheckAttributes(b2),
        loading: false, error: '',
        get svg() {
          if (_b2Svg !== undefined) return _b2Svg
          try { return (_b2Svg = generateSVGJS(b2, new Map())) } catch { return (_b2Svg = '') }
        },
      },
      nodeL1a: {
        name: `#${id0}+#${id1}`,
        attributes: mapCheckAttributes(l1aStruct),
        loading: false, error: '',
        get svg() {
          if (_l1aSvg !== undefined) return _l1aSvg
          return (_l1aSvg = generateSVGJS(l1aStruct, new Map<number, CheckStruct>([[row.burner_1_id, b1]])))
        },
      },
      nodeL1b: {
        name: `#${id2}+#${id3}`,
        attributes: mapCheckAttributes(l1bStruct),
        loading: false, error: '',
        get svg() {
          if (_l1bSvg !== undefined) return _l1bSvg
          return (_l1bSvg = generateSVGJS(l1bStruct, new Map<number, CheckStruct>([[row.burner_2_id, b2]])))
        },
      },
      nodeAbcd: {
        name: 'Final Composite',
        attributes: mapCheckAttributes(abcdStruct),
        loading: false, error: '',
        get svg() {
          if (_abcdSvg !== undefined) return _abcdSvg
          return (_abcdSvg = generateSVGJS(abcdStruct, abcdMap))
        },
      },
    }

    return {
      ...base,
      outputId:     row.id,
      likeCount:    row.like_count,
      userLiked:    row.user_liked,
      firstCurator: row.first_curator?.toLowerCase(),
    }
  } catch {
    return null
  }
}

export interface CuratedState {
  outputs: CuratedPermutationResult[]
  loading: boolean
  error: string
}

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
    if (!supabase) return
    setState({ outputs: [], loading: true, error: '' })

    try {
      const PAGE_SIZE = 200
      const baseParams: Record<string, unknown> = {
        p_wallet:      wallet ?? null,
        p_wallet_only: walletOnly,
        p_limit:       PAGE_SIZE,
      }
      if (filters.checks)    baseParams.p_checks     = parseInt(filters.checks, 10)
      if (filters.colorBand) baseParams.p_color_band = filters.colorBand
      if (filters.gradient)  baseParams.p_gradient   = filters.gradient
      if (filters.speed)     baseParams.p_speed      = filters.speed
      if (filters.shift)     baseParams.p_shift      = filters.shift

      // Curated outputs has no fixed page size in the UI — page through the
      // RPC until a page comes back short, so growth past any one page size
      // never silently truncates the grid.
      const rows: CuratedRow[] = []
      let offset = 0
      for (;;) {
        const { data, error } = await supabase.rpc('get_curated_outputs', {
          ...baseParams,
          p_offset: offset,
        })
        if (error) throw error
        const page = (data ?? []) as CuratedRow[]
        rows.push(...page)
        if (page.length < PAGE_SIZE) break
        offset += PAGE_SIZE
      }

      const outputs = rows
        .map(r => buildCuratedResult(r))
        .filter((r): r is CuratedPermutationResult => r !== null)

      // Determine which outputs are from Token Works (all 4 tokens in all_checks)
      const allIds = [...new Set(outputs.flatMap(o => o.def.tokenIds!.map(Number)))]
      let tokenWorksSet = new Set<number>()
      if (allIds.length > 0) {
        const { data: twData } = await supabase
          .from('all_checks')
          .select('token_id')
          .in('token_id', allIds)
        tokenWorksSet = new Set((twData ?? []).map((r: { token_id: number }) => r.token_id))
      }
      const outputsTagged = outputs.map(o => ({
        ...o,
        fromTokenWorks: o.def.tokenIds!.every(id => tokenWorksSet.has(Number(id))),
        // Curated is the one place recipes can mix sources, so all-market has
        // to be tested separately from "not all Token Works".
        marketMintable: o.def.tokenIds!.every(id => !tokenWorksSet.has(Number(id))),
      }))

      // Every curated_outputs row is a distinct curated pair — show all of
      // them, no dedupe by rendered appearance (some pairs render similarly
      // but are still separate curations someone chose to keep).
      setState({ outputs: outputsTagged, loading: false, error: '' })
    } catch (e) {
      setState({ outputs: [], loading: false, error: String(e) })
    }
  }, [])

  return { state, load }
}
