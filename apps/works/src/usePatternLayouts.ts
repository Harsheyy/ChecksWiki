// apps/works/src/usePatternLayouts.ts
//
// Access to the pattern library: layouts are searched in Postgres
// (`pattern_layouts`, migration 056) for free; each layout's recipes are paid
// for and fetched through the `pattern-recipes` edge function, which reads
// sharded JSON from a private Storage bucket (capped at 500, best first).
// Recipes were the `pattern_variations` table until 2026-11 — 153 MB of a
// 500 MB free-plan database, for what is only ever an exact-key lookup.
//
// This used to fetch layouts.json — a 38.9 MB blob holding every layout, its
// colour variations and their recipes — and scan it in memory on each keystroke
// of the paint grid. Making that blob downloadable at all meant capping each
// layout at 4 colour variations x 3 recipes at build time, which discarded 68%
// of the variations and 72% of the recipes the hunts found. Both halves now
// live in Postgres, uncapped: cell matching is one `search_pattern_layouts`
// call and a layout's recipes are fetched only when it is opened.
import { useState, useEffect } from 'react'
import { supabase } from '@checks-wiki/shared'
import { attachChecks, rowToPermutationResult, type PermRowBasic } from './usePermutationsDB'
import type { PermutationResult } from './useAllPermutations'

// Debounce on the paint grid: toggling a cell re-queries, and a user painting a
// 6-cell shape would otherwise fire six round-trips for five throwaway states.
const SEARCH_DEBOUNCE_MS = 180

export interface PatternLayout {
  cells: number[]
  cellsKey: string
  minoritySize: number
  variety: number       // distinct colour pairs known for this layout
  totalRecipes: number  // distinct live recipes across all those pairs
  overlap: number       // painted cells this layout covers
  isExact: boolean
}

interface LayoutRow {
  cells_key: string
  cells_mask: number
  minority_size: number
  variety: number
  total_recipes: number
  overlap: number
  is_exact: boolean
}

function cellsToMask(cells: number[]): number {
  return cells.reduce((m, c) => m | (1 << c), 0)
}

function rowToLayout(r: LayoutRow): PatternLayout {
  return {
    cells: r.cells_key.split(',').map(Number),
    cellsKey: r.cells_key,
    minoritySize: r.minority_size,
    variety: r.variety,
    totalRecipes: r.total_recipes,
    overlap: r.overlap,
    isExact: r.is_exact,
  }
}

// `enabled` mirrors the old hook's deferral: no query runs until the selection
// is actually searchable.
export function usePatternLayouts(cells: number[], enabled: boolean) {
  const [layouts, setLayouts] = useState<PatternLayout[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError]     = useState('')

  // Keyed on the mask, not the array: a re-render handing back an equal-but-new
  // array must not re-fire the query.
  const mask = cellsToMask(cells)

  useEffect(() => {
    if (!supabase || !enabled || mask === 0) { setLayouts([]); return }
    let cancelled = false
    setLoading(true)
    setError('')

    const timer = setTimeout(() => {
      supabase!
        .rpc('search_pattern_layouts', { p_mask: mask, p_limit: 60 })
        .then(({ data, error: rpcError }) => {
          if (cancelled) return
          if (rpcError) setError(rpcError.message)
          else setLayouts(((data ?? []) as LayoutRow[]).map(rowToLayout))
          setLoading(false)
        })
    }, SEARCH_DEBOUNCE_MS)

    return () => { cancelled = true; clearTimeout(timer) }
  }, [mask, enabled])

  return { layouts, loading, error }
}

// ── Paid recipe fetch ───────────────────────────────────────────────────────
// Recipes are paid content, so the charge and the read are ONE server-side
// call: the `pattern-recipes` edge function charges `pattern_query` credits
// and only then reads the layout's shard from a private bucket. There is no
// client-reachable path to recipes that skips the charge.

export interface LayoutRecipesResult {
  success: boolean
  newBalance: number | null
  message: string  // 'ok' | 'insufficient_balance' | 'invalid_session' | …
  recipes: PermutationResult[]
}

interface EdgeResponse {
  success: boolean
  newBalance: number | null
  message: string
  charged?: boolean
  recipes?: [number, number, number, number][]
}

// A 'charged but not served' answer is retried with the SAME idempotency key,
// which the server replays instead of charging again.
const SERVE_RETRIES = 2

// Charges for and fetches a layout's recipes, then runs them through the same
// attachChecks/rowToPermutationResult pipeline every other feed uses — so the
// result renders through the existing InfiniteGrid/TreePanel flow (mint
// button, listed-count badge, etc.) with no special-casing.
export async function loadLayoutRecipes(
  layout: PatternLayout,
  auth: { walletAddress: string; sessionToken: string; idempotencyKey: string },
): Promise<LayoutRecipesResult> {
  if (!supabase) return { success: false, newBalance: null, message: 'no_supabase', recipes: [] }

  let res: EdgeResponse | null = null
  for (let attempt = 0; attempt <= SERVE_RETRIES; attempt++) {
    const { data, error } = await supabase.functions.invoke<EdgeResponse>('pattern-recipes', {
      body: { ...auth, walletAddress: auth.walletAddress.toLowerCase(), cellsKey: layout.cellsKey },
    })
    // Non-2xx arrives as `error` with the JSON body on error.context.
    res = data ?? await readErrorBody(error)
    if (res?.success || !res?.charged) break
  }
  if (!res) return { success: false, newBalance: null, message: 'charge_failed', recipes: [] }
  if (!res.success) return { success: false, newBalance: res.newBalance, message: res.message, recipes: [] }

  const rows: PermRowBasic[] = (res.recipes ?? []).map(([k1, b1, k2, b2]) => ({
    keeper_1_id: k1, burner_1_id: b1, keeper_2_id: k2, burner_2_id: b2,
    abcd_checks: 20, abcd_color_band: null, abcd_gradient: null, abcd_speed: null, abcd_shift: null,
    total_cost: null,
  }))
  const attached = await attachChecks(rows)
  return {
    success: true,
    newBalance: res.newBalance,
    message: 'ok',
    recipes: attached.map(row => ({ ...rowToPermutationResult(row), fromTokenWorks: false })),
  }
}

async function readErrorBody(error: unknown): Promise<EdgeResponse | null> {
  const ctx = (error as { context?: Response } | null)?.context
  if (!ctx || typeof ctx.json !== 'function') return null
  try { return await ctx.json() as EdgeResponse } catch { return null }
}
