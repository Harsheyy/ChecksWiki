import { useState } from 'react'
import type { Stats } from './api'

type Day = Stats['daily'][number]

// Validated on the #111 surface (dataviz validate_palette, dark): free → blue, paid → green.
const FREE = '#3d8fe0'
const PAID = '#6a9e1f'

/** Every UTC day from the first logged day to today, zero-filled. */
function fillDays(daily: Day[]): Day[] {
  if (daily.length === 0) return []
  const by = new Map(daily.map(d => [d.day, d]))
  const out: Day[] = []
  const end = new Date(new Date().toISOString().slice(0, 10))
  for (let t = new Date(daily[0].day); t <= end; t.setUTCDate(t.getUTCDate() + 1)) {
    const k = t.toISOString().slice(0, 10)
    out.push(by.get(k) ?? { day: k, free: 0, paid: 0, errors: 0, credits: 0 })
  }
  return out
}

function niceMax(v: number) {
  if (v <= 4) return 4
  const p = 10 ** Math.floor(Math.log10(v))
  return [1, 2, 5, 10].map(m => m * p).find(m => m >= v)!
}

export function DailyChart({ daily }: { daily: Stats['daily'] }) {
  const days = fillDays(daily)
  const [hover, setHover] = useState<number | null>(null)
  if (days.length === 0) return <p className="st-empty">No calls in this range.</p>

  const W = 720, H = 200, L = 32, B = 20, T = 8
  const max = niceMax(Math.max(...days.map(d => d.free + d.paid)))
  const slot = (W - L) / days.length
  const bw = Math.max(2, Math.min(28, slot - 4))
  const y = (v: number) => T + (H - T - B) * (1 - v / max)
  const ticks = [0, max / 2, max]
  const labelEvery = Math.ceil(days.length / 8)
  const h = hover !== null ? days[hover] : null

  return (
    <div className="st-chart">
      <div className="st-legend">
        <span><i style={{ background: FREE }} />Free</span>
        <span><i style={{ background: PAID }} />Paid</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Calls per day, free and paid" onMouseLeave={() => setHover(null)}>
        {ticks.map(t => (
          <g key={t}>
            <line x1={L} x2={W} y1={y(t)} y2={y(t)} className="st-grid" />
            <text x={L - 6} y={y(t) + 3} textAnchor="end" className="st-axis">{t}</text>
          </g>
        ))}
        {days.map((d, i) => {
          const x = L + i * slot + (slot - bw) / 2
          const yFree = y(d.free)
          const yTop = y(d.free + d.paid)
          const gap = d.free > 0 && d.paid > 0 ? 2 : 0
          return (
            <g key={d.day} opacity={hover === null || hover === i ? 1 : 0.45}>
              {d.free > 0 && <rect x={x} y={yFree} width={bw} height={y(0) - yFree} fill={FREE} rx={Math.min(2, bw / 2)} />}
              {d.paid > 0 && <rect x={x} y={yTop} width={bw} height={Math.max(1, yFree - yTop - gap)} fill={PAID} rx={Math.min(2, bw / 2)} />}
              {i % labelEvery === 0 && (
                <text x={x + bw / 2} y={H - 4} textAnchor="middle" className="st-axis">{d.day.slice(5)}</text>
              )}
              <rect x={L + i * slot} y={0} width={slot} height={H - B} fill="transparent" onMouseEnter={() => setHover(i)} />
            </g>
          )
        })}
      </svg>
      <div className="st-tip" aria-live="polite">
        {h ? `${h.day} · ${h.free} free · ${h.paid} paid · ${h.credits} credits · ${h.errors} errors` : 'Hover a day for detail'}
      </div>
    </div>
  )
}
