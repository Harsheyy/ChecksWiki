import type { HistoryDay } from '../useCheckmathHistory'

/** One plotted day. The last one is the live snapshot, not the day's low. */
export interface Pt {
  day: string
  buy: number | null
  compose: number | null
  /** compose ÷ buy, computed per snapshot then MIN'd (migration 053). Below 1 = composing won. */
  premium: number | null
  sales: number
  saleLow: number | null
  live: boolean
}

export interface Live {
  cheapestSinglePrice: number | null
  /** With-Editions cost — the series checkmath_daily aggregates. */
  optimalCombinationCost: number | null
}

/** Daily rows, with today's row (or a new one) replaced by the live prices. */
export function buildSeries(days: HistoryDay[], live: Live | null): Pt[] {
  const pts: Pt[] = days.map(d => ({
    day: d.day,
    buy: d.buyLow,
    compose: d.composeLow,
    premium: d.composePremiumLow,
    sales: d.sales,
    saleLow: d.saleLow,
    live: false,
  }))
  if (!live) return pts
  const today = new Date().toISOString().slice(0, 10)
  const last = pts[pts.length - 1]
  const b = live.cheapestSinglePrice
  const c = live.optimalCombinationCost
  const livePt: Pt = {
    day: today,
    buy: b,
    compose: c,
    premium: b && c ? c / b : null,
    sales: last?.day === today ? last.sales : 0,
    saleLow: last?.day === today ? last.saleLow : null,
    live: true,
  }
  if (last?.day === today) pts[pts.length - 1] = livePt
  else pts.push(livePt)
  return pts
}

export type Range = 30 | 90
export function sliceRange(pts: Pt[], range: Range): Pt[] {
  return pts.slice(-range)
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b)
  return s.length ? s[Math.floor(s.length / 2)] : 0
}

/**
 * A y-domain that ignores lone spikes. A day where the cheapest single listed
 * was 69 ETH (nothing cheaper on the market) would otherwise flatten every
 * other day into one line; those points are drawn pinned to the top edge with
 * their real value written beside them.
 */
export function robustDomain(values: number[]): { lo: number; hi: number; cap: number } {
  if (!values.length) return { lo: 0, hi: 1, cap: Infinity }
  const m = median(values)
  const cap = m * 2.2
  const kept = values.filter(v => v <= cap)
  const max = Math.max(...kept)
  const min = Math.min(...kept)
  const pad = (max - min) * 0.12 || 1
  return { lo: Math.max(0, Math.floor(min - pad)), hi: Math.ceil(max + pad), cap }
}

export const eth = (v: number | null, dp = 2) => (v === null ? '—' : `${v.toFixed(dp)}`)

export function fmtDay(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
}

/** Value n days before the last point (or the earliest available). */
export function ago(pts: Pt[], key: 'buy' | 'compose', n: number): number | null {
  for (let i = Math.max(0, pts.length - 1 - n); i < pts.length; i++) {
    const v = pts[i][key]
    if (v !== null) return v
  }
  return null
}

export function pctChange(from: number | null, to: number | null): number | null {
  if (from === null || to === null || from === 0) return null
  return (to / from - 1) * 100
}

/**
 * Two different "composing was cheaper" days, kept apart so the chart never
 * claims something its lines don't show:
 *  - `low`: the day's compose low sat under the day's buy low — visible as a
 *    crossing of the plotted lines.
 *  - `brief`: at some single hour composing undercut buying (the per-snapshot
 *    ratio dipped below 1), but the day's lows came from different hours, so
 *    the lines don't cross. Usually a cheap single sold or was delisted.
 */
export type Won = 'low' | 'brief' | null
export function wonKind(p: Pt): Won {
  if (p.buy !== null && p.compose !== null && p.compose < p.buy) return 'low'
  if (p.premium !== null && p.premium < 1) return 'brief'
  return null
}

export function composeWonDays(pts: Pt[]): { low: number; brief: number } {
  let low = 0
  let brief = 0
  for (const p of pts) {
    const w = wonKind(p)
    if (w === 'low') low++
    else if (w === 'brief') brief++
  }
  return { low, brief }
}

/** Smooth-enough SVG path through points, breaking at nulls. */
export function linePath(xy: ({ x: number; y: number } | null)[]): string {
  let d = ''
  let pen = false
  for (const p of xy) {
    if (!p) { pen = false; continue }
    d += `${pen ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`
    pen = true
  }
  return d
}
