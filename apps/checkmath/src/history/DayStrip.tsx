import { useState } from 'react'
import { eth, fmtDay, wonKind, type Pt } from './series'

/**
 * One cell per day: who won, and by how much. Grey cells deepen the more
 * buying beat composing; accent cells are days composing came out cheaper.
 * A dot under a cell marks a day a single actually sold.
 */
export function DayStrip({ pts }: { pts: Pt[] }) {
  const [hover, setHover] = useState<number | null>(null)
  const hp = hover !== null ? pts[hover] : null
  return (
    <div className="ds">
      <div className="ds-cells" style={{ gridTemplateColumns: `repeat(${pts.length}, minmax(0, 1fr))` }} onPointerLeave={() => setHover(null)}>
        {pts.map((p, i) => {
          let cls = 'ds-cell ds-cell--none'
          let level = 0
          const w = wonKind(p)
          if (w === 'low') { cls = 'ds-cell ds-cell--won'; level = Math.min(1, (1 - p.compose! / p.buy!) / 0.5) }
          else if (w === 'brief') { cls = 'ds-cell ds-cell--brief' }
          else if (p.buy !== null && p.compose !== null) { cls = 'ds-cell ds-cell--lost'; level = Math.min(1, (p.compose / p.buy - 1) / 1.5) }
          return (
            <button
              key={p.day}
              type="button"
              className={`${cls}${p.live ? ' ds-cell--live' : ''}${hover === i ? ' is-on' : ''}`}
              style={{ ['--lv' as string]: (0.25 + level * 0.75).toFixed(2) }}
              onPointerEnter={() => setHover(i)}
              onFocus={() => setHover(i)}
              aria-label={`${fmtDay(p.day)}: buy ${eth(p.buy)}, compose ${eth(p.compose)}`}
            >
              {p.sales > 0 && <i className="ds-sale" />}
            </button>
          )
        })}
      </div>
      <div className="ds-foot">
        {hp ? (
          <span className="ds-read">
            <b>{hp.live ? 'Now' : fmtDay(hp.day)}</b> · buy {eth(hp.buy, 3)} · compose {eth(hp.compose, 3)}
            {(() => {
              const w = wonKind(hp)
              if (w === 'low') return ' · compose cheaper'
              if (w === 'brief') return ` · compose ${((1 - hp.premium!) * 100).toFixed(0)}% cheaper at one point only`
              return hp.buy !== null && hp.compose !== null ? ' · buy cheaper' : ''
            })()}
            {hp.sales > 0 && ` · ${hp.sales} sold from ${eth(hp.saleLow)}`}
          </span>
        ) : (
          <span className="ds-legend">
            <span><i className="ds-key ds-key--lost" /> buying cheaper</span>
            <span><i className="ds-key ds-key--won" /> composing cheaper</span>
            <span><i className="ds-key ds-key--brief" /> briefly cheaper</span>
            <span><i className="ds-key ds-key--sale" /> a single sold</span>
          </span>
        )}
        <span className="ds-range">{pts.length ? `${fmtDay(pts[0].day)} → now` : ''}</span>
      </div>
    </div>
  )
}
