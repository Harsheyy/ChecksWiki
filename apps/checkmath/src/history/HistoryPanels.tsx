import { useMemo, useState } from 'react'
import type { HistoryDay } from '../useCheckmathHistory'
import { DayStrip } from './DayStrip'
import { GapChart } from './GapChart'
import { ago, buildSeries, composeWonDays, eth, pctChange, sliceRange, type Live, type Pt, type Range } from './series'

interface Props {
  days: HistoryDay[]
  current: Live | null
}

function RangeToggle({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  return (
    <div className="hp-range" role="group" aria-label="Range">
      {([30, 90] as Range[]).map(r => (
        <button key={r} type="button" aria-pressed={value === r} onClick={() => onChange(r)}>{r}D</button>
      ))}
    </div>
  )
}

function verdict(pts: Pt[]): string {
  const { low, brief } = composeWonDays(pts)
  const c = pctChange(ago(pts, 'compose', pts.length), pts[pts.length - 1]?.compose ?? null)
  const lead = `Composing has ${c !== null && c < 0 ? `fallen ${Math.abs(c).toFixed(0)}%` : 'held'} over this window`
  if (!low && !brief) return `${lead} but never beat buying.`
  const parts = [low ? `undercut buying on ${low} day${low === 1 ? '' : 's'}` : 'never undercut buying for a whole day']
  if (brief) parts.push(`${low ? 'and ' : 'but '}briefly on ${brief} more`)
  return `${lead}, ${parts.join(' ')}.`
}

function arrow(pct: number | null): string {
  return pct === null ? '' : `${pct < 0 ? '↓' : '↑'}${Math.abs(pct).toFixed(0)}%`
}

/** Overview stats, the buy/compose gap chart, and a day-by-day "who won" strip. */
export function HistoryPanel({ days, current }: Props) {
  const all = useMemo(() => buildSeries(days, current), [days, current])
  const [range, setRange] = useState<Range>(90)
  const pts = sliceRange(all, range)
  const last = pts[pts.length - 1]
  if (pts.length < 3 || !last) return null
  const b = pctChange(ago(pts, 'buy', pts.length), last.buy)
  const c = pctChange(ago(pts, 'compose', pts.length), last.compose)
  const won = composeWonDays(pts)
  return (
    <section className="cm-panel hp">
      <header className="hp-head">
        <div>
          <h2>Price history</h2>
          <p className="hp-verdict">{verdict(pts)}</p>
        </div>
        <RangeToggle value={range} onChange={setRange} />
      </header>
      <dl className="hp-stats">
        <div><dt>Buy now</dt><dd>{eth(last.buy)}<span>{arrow(b)}</span></dd></div>
        <div><dt>Compose now</dt><dd>{eth(last.compose)}<span className={c !== null && c < 0 ? 'is-good' : ''}>{arrow(c)}</span></dd></div>
        <div><dt>Compose won</dt><dd>{won.low}<span>of {pts.length} days{won.brief ? ` · +${won.brief} briefly` : ''}</span></dd></div>
        <div><dt>Sales</dt><dd>{pts.reduce((n, p) => n + p.sales, 0)}<span>singles sold</span></dd></div>
      </dl>
      <GapChart pts={pts} />
      <p className="hp-legend">
        <span><i className="hp-key hp-key--buy" /> buy outright</span>
        <span><i className="hp-key hp-key--compose" /> compose</span>
        <span><i className="hp-key hp-key--band" /> the gap</span>
        <span><i className="hp-key hp-key--won" /> compose was cheaper</span>
        <span><i className="hp-key hp-key--brief" /> briefly cheaper</span>
        <span><i className="hp-key hp-key--sale" /> sale</span>
      </p>
      <div className="hp-strip">
        <p className="hp-sub">Who won, day by day</p>
        <DayStrip pts={pts} />
      </div>
    </section>
  )
}
