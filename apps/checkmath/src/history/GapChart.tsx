import { useMemo, useRef, useState, type PointerEvent } from 'react'
import { eth, fmtDay, linePath, robustDomain, wonKind, type Pt } from './series'

const W = 760
const H = 240
const L = 40
const R = 70
const T = 16
const B = 28

interface Props {
  pts: Pt[]
  /** Smaller, no axes — for the sidebar/rail layouts. */
  compact?: boolean
}

/**
 * Buy and compose as two lines with the gap between them shaded. Days where
 * composing came out cheaper get an accent column, so "when did it flip" reads
 * without tracing a crossing. Spikes are pinned to the top edge and labelled
 * with their real price rather than stretching the axis.
 */
export function GapChart({ pts, compact = false }: Props) {
  const [hover, setHover] = useState<number | null>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const h = compact ? 170 : H

  const geo = useMemo(() => {
    const vals = pts.flatMap(p => [p.buy, p.compose]).filter((v): v is number => v !== null)
    const { lo, hi, cap } = robustDomain(vals)
    const pw = W - L - R
    const ph = h - T - B
    const x = (i: number) => L + (pts.length <= 1 ? pw : (i / (pts.length - 1)) * pw)
    const y = (v: number) => T + ph - ((Math.min(v, hi) - lo) / (hi - lo)) * ph
    const buyXY = pts.map((p, i) => (p.buy === null ? null : { x: x(i), y: y(p.buy) }))
    const compXY = pts.map((p, i) => (p.compose === null ? null : { x: x(i), y: y(p.compose) }))
    const band: string[] = []
    // Band polygon over every run where both series exist.
    let run: number[] = []
    const flush = () => {
      if (run.length > 1) {
        const top = run.map(i => `${x(i).toFixed(1)},${y(pts[i].compose!).toFixed(1)}`)
        const bot = [...run].reverse().map(i => `${x(i).toFixed(1)},${y(pts[i].buy!).toFixed(1)}`)
        band.push(`M${top.join('L')}L${bot.join('L')}Z`)
      }
      run = []
    }
    pts.forEach((p, i) => (p.buy !== null && p.compose !== null ? run.push(i) : flush()))
    flush()
    const ticks = [lo, (lo + hi) / 2, hi].map(v => ({ v, y: y(v) }))
    const spikes = pts
      .map((p, i) => ({ i, v: p.buy, prev: pts[i - 1]?.buy ?? null }))
      .filter(s => s.v !== null && s.v > cap && !(s.prev !== null && s.prev === s.v))
    const step = pts.length > 1 ? pw / (pts.length - 1) : pw
    return { x, y, buyXY, compXY, band, ticks, spikes, step, pw, ph, hi, cap }
  }, [pts, h])

  function onMove(e: PointerEvent<SVGSVGElement>) {
    const r = svgRef.current?.getBoundingClientRect()
    if (!r) return
    const vx = ((e.clientX - r.left) / r.width) * W
    const i = Math.round(((vx - L) / geo.pw) * (pts.length - 1))
    setHover(Math.max(0, Math.min(pts.length - 1, i)))
  }

  const last = pts[pts.length - 1]
  const hp = hover !== null ? pts[hover] : null

  return (
    <div className="gc">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${h}`}
        className="gc-svg"
        role="img"
        aria-label="Buy and compose prices by day"
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
      >
        {/* Compose-won columns */}
        {pts.map((p, i) => {
          const w = wonKind(p)
          if (w === 'low') return <rect key={p.day} x={geo.x(i) - geo.step / 2} y={T} width={geo.step} height={geo.ph} className="gc-won" />
          // Briefly cheaper: a marker on the floor only — the lines don't cross, so no full column.
          if (w === 'brief') return <rect key={p.day} x={geo.x(i) - geo.step / 2} y={T + geo.ph - 3} width={geo.step} height={3} className="gc-brief" />
          return null
        })}
        {!compact &&
          geo.ticks.map(t => (
            <g key={t.v}>
              <line x1={L} x2={W - R} y1={t.y} y2={t.y} className="gc-grid" />
              <text x={L - 8} y={t.y + 3} textAnchor="end" className="gc-tick">{t.v.toFixed(0)}</text>
            </g>
          ))}
        {geo.band.map((d, i) => <path key={i} d={d} className="gc-band" />)}
        <path d={linePath(geo.compXY)} className="gc-line gc-line--compose" />
        <path d={linePath(geo.buyXY)} className="gc-line gc-line--buy" />
        {geo.spikes.map(s => (
          <g key={s.i} className="gc-spike">
            <path d={`M${geo.x(s.i) - 4},${T + 6}L${geo.x(s.i)},${T}L${geo.x(s.i) + 4},${T + 6}`} />
            <text x={geo.x(s.i) + 7} y={T + 8}>{s.v!.toFixed(0)} ETH · nothing cheaper listed</text>
          </g>
        ))}
        {/* Sales as ticks on the floor */}
        {pts.map((p, i) => (p.sales > 0 ? <line key={`s${p.day}`} x1={geo.x(i)} x2={geo.x(i)} y1={T + geo.ph + 4} y2={T + geo.ph + 10} className="gc-sale" /> : null))}
        {last && last.buy !== null && (
          <text x={W - R + 8} y={geo.y(last.buy) + 4} className="gc-end gc-end--buy">Buy {eth(last.buy)}</text>
        )}
        {last && last.compose !== null && (
          <text x={W - R + 8} y={geo.y(last.compose) + 4} className="gc-end gc-end--compose">Compose {eth(last.compose)}</text>
        )}
        {!compact && pts.length > 0 && (
          <>
            <text x={L} y={h - 6} className="gc-tick">{fmtDay(pts[0].day)}</text>
            <text x={W - R} y={h - 6} textAnchor="end" className="gc-tick">now</text>
          </>
        )}
        {hover !== null && (
          <g>
            <line x1={geo.x(hover)} x2={geo.x(hover)} y1={T} y2={T + geo.ph} className="gc-cross" />
            {hp?.buy !== null && hp?.buy !== undefined && <circle cx={geo.x(hover)} cy={geo.y(hp.buy)} r={3.5} className="gc-dot gc-dot--buy" />}
            {hp?.compose !== null && hp?.compose !== undefined && <circle cx={geo.x(hover)} cy={geo.y(hp.compose)} r={3.5} className="gc-dot gc-dot--compose" />}
          </g>
        )}
      </svg>
      {hp && hover !== null && (
        <div className="gc-tip" style={{ left: `${(geo.x(hover) / W) * 100}%` }}>
          <b>{hp.live ? 'Now' : fmtDay(hp.day)}</b>
          <span>Buy <i>{eth(hp.buy, 3)}</i></span>
          <span>Compose <i>{eth(hp.compose, 3)}</i></span>
          {(() => {
            const w = wonKind(hp)
            if (w === 'low' && hp.buy !== null && hp.compose !== null)
              return <span className="gc-tip-won">Compose {((1 - hp.compose / hp.buy) * 100).toFixed(0)}% cheaper</span>
            if (w === 'brief' && hp.premium !== null)
              return (
                <span className="gc-tip-note">
                  <em>Compose was briefly {((1 - hp.premium) * 100).toFixed(0)}% cheaper</em>
                  <br />The cheap single wasn’t listed at that moment; the lows shown come from different hours.
                </span>
              )
            if (hp.buy !== null && hp.compose !== null) return <span>Buy {((1 - hp.buy / hp.compose) * 100).toFixed(0)}% cheaper</span>
            return null
          })()}
          {hp.sales > 0 && <span>{hp.sales} sold · low {eth(hp.saleLow)}</span>}
        </div>
      )}
    </div>
  )
}
