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

/**
 * A composite's own colours as text: one hex code per check, in the rows the
 * art draws them (4 across for 20 checks, 2 for 10, 1 for 5). Rendered in a
 * code block by the caller, and painted as swatches on checks.wiki/mcp.
 */
export function colourGridArt(hexes: string[]): string {
  const perRow = hexes.length >= 20 ? 4 : hexes.length === 10 || hexes.length === 4 ? 2 : 1
  const rows: string[] = []
  for (let i = 0; i < hexes.length; i += perRow) rows.push(hexes.slice(i, i + perRow).join(' '))
  return rows.join('\n')
}

/** "pink ×8, orange ×6, …": the families a composite is made of, most first. */
export function familyMix(hexes: string[], familyOf: (hex: string) => string): string {
  const n = new Map<string, number>()
  for (const h of hexes) n.set(familyOf(h), (n.get(familyOf(h)) ?? 0) + 1)
  return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([f, c]) => `${f} ×${c}`).join(', ')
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

// ── Results ──────────────────────────────────────────────────────────────────

/**
 * A tool result as plain text only. Clients that see structuredContent show
 * it (as JSON) instead of the text, and the text is what reads well — tables,
 * grids, prices — so the structured half is not sent. The one number the
 * usage log needs, what a paid call charged, rides in _meta, which clients
 * don't show the model.
 */
export function textResult(text: string, extra: Record<string, unknown> = {}) {
  const charged = extra.charged
  return {
    content: [{ type: 'text' as const, text }],
    ...(typeof charged === 'number' ? { _meta: { charged } } : {}),
  }
}

/** "5 checks · colour band Eighty, gradient None, speed 0.5x, shift IR"; a single has no band or gradient. */
export function checkTraitsLine(c: {
  checks_count: number; color_band: string | null; gradient: string | null; speed: string | null; shift: string | null
}): string {
  const traits = [
    c.color_band && `colour band ${c.color_band}`,
    c.gradient && `gradient ${c.gradient}`,
    c.speed && `speed ${c.speed}`,
    c.shift && `shift ${c.shift}`,
  ].filter(Boolean).join(', ')
  return `${c.checks_count} ${c.checks_count === 1 ? 'check' : 'checks'}${traits ? ` · ${traits}` : ''}`
}
