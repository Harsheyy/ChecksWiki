// supabase/functions/mcp/format.ts
//
// Pure formatting for the MCP server's tool results — no Supabase, no SDK —
// so it can be unit-tested and reused by the paid tools later.
//
// House rules for every result (agreed 2026-11-13):
//   - Text first. Every tool answers in a short readable block Claude can
//     relay as-is, plus the same facts as structuredContent for chaining.
//   - At most ONE link per result, and only when it is the next step (a top-up
//     or "see it on the site"). Never a list of per-token URLs.
//   - Checkmath is text-only: no charts, no ASCII sparklines.

import { HUE_FAMILIES, type HueFamily } from '../_shared/patternHues.mts'

export const GRID_COLS = 4
export const GRID_ROWS = 5
export const GRID_CELLS = GRID_COLS * GRID_ROWS

export const TOKEN_WORKS_URL =
  'https://www.nftstrategy.fun/strategies/0x2090dc81f42f6ddd8deace0d3c3339017417b0dc'

export const eth = (n: number | null | undefined, dp = 3) =>
  n === null || n === undefined ? '—' : `${n.toFixed(dp)} ETH`

/** cells (0–19, row-major, 4 wide) → mask, bit i = cell i. */
export function cellsToMask(cells: number[]): number {
  return cells.reduce((m, c) => m | (1 << c), 0)
}

/**
 * The 4×5 composite grid as text: ■ = minority (the shape), · = majority
 * (the background). Rendered in a code block by the caller so it stays
 * monospace.
 */
export function gridArt(cells: number[]): string {
  const on = new Set(cells)
  const rows: string[] = []
  for (let r = 0; r < GRID_ROWS; r++) {
    const row: string[] = []
    for (let c = 0; c < GRID_COLS; c++) row.push(on.has(r * GRID_COLS + c) ? '■' : '·')
    rows.push(row.join(' '))
  }
  return rows.join('\n')
}

export interface HuePair { majority: HueFamily; minority: HueFamily }

/** Decodes pattern_layouts.hue_pairs (signed 64-bit, as decimal text). */
export function decodeHuePairs(maskText: string): HuePair[] {
  const mask = BigInt.asUintN(64, BigInt(maskText))
  const out: HuePair[] = []
  for (let maj = 0; maj < HUE_FAMILIES.length; maj++)
    for (let min = 0; min < HUE_FAMILIES.length; min++)
      if ((mask >> BigInt(maj * 8 + min)) & 1n)
        out.push({ majority: HUE_FAMILIES[maj], minority: HUE_FAMILIES[min] })
  return out
}

export const pairLabel = (p: HuePair) => `${p.minority} on ${p.majority}`

/** Pairs the caller asked for first, then the rest; both in family order. */
export function orderPairs(pairs: HuePair[], majority?: HueFamily[], minority?: HueFamily[]): HuePair[] {
  const wanted = (p: HuePair) =>
    (!majority?.length || majority.includes(p.majority)) &&
    (!minority?.length || minority.includes(p.minority))
  return [...pairs.filter(wanted), ...pairs.filter(p => !wanted(p))]
}
