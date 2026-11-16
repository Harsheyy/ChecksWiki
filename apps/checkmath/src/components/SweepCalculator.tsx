import { useEffect, useId, useMemo, useRef, useState, type PointerEvent } from 'react'
import { useListings } from '@checks-wiki/shared/data/useWalletPath'
import { hasRest, restSelect } from '@checks-wiki/shared/rest'

interface SweepCalculatorProps {
  checksSweepCost: number | null
  checksSweepCount: number
  editionsSweepCost: number | null
  editionsSweepCount: number
  tokenworksSweepCost: number | null
  tokenworksSweepCount: number
  /** Cheapest single outright, drawn as a reference line. */
  singlePrice: number | null
}

const MAX = 64
type Mode = 'count' | 'budget'

interface Book {
  key: 'vv' | 'ed' | 'tw'
  name: string
  /** Running total after buying the cheapest 1, 2, … listings. */
  cum: number[]
  /** Snapshot fallback while live listings load. */
  snapCost: number | null
  snapCount: number
}

function useEditionsPrices(): number[] | null {
  const [prices, setPrices] = useState<number[] | null>(null)
  useEffect(() => {
    if (!hasRest()) return
    let cancelled = false
    restSelect<{ eth_price: number }>('editions_checks', `select=eth_price&is_listed=eq.true&eth_price=not.is.null&order=eth_price.asc&limit=${MAX}`)
      .then(r => { if (!cancelled) setPrices(r.map(x => Number(x.eth_price))) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])
  return prices
}

function cumulative(prices: number[] | null | undefined): number[] {
  if (!prices) return []
  const sorted = [...prices].sort((a, b) => a - b).slice(0, MAX)
  let t = 0
  return sorted.map(p => (t += p))
}

/** How many of a book's cheapest listings a budget covers. */
function affordable(cum: number[], budget: number): number {
  let n = 0
  while (n < cum.length && cum[n] <= budget + 1e-9) n++
  return n
}

const W = 760
const H = 260
const L = 44
const R = 92
const T = 14
const B = 30
const PW = W - L - R
const PH = H - T - B

/**
 * Sweeping the cheapest listings, as a cost curve per collection: how the
 * total climbs with every token taken. Two ways to read it — pick a basket
 * size and see each collection's total, or pick a budget and see how many
 * tokens each one buys.
 */
export function SweepCalculator(props: SweepCalculatorProps) {
  const {
    checksSweepCost, checksSweepCount, editionsSweepCost, editionsSweepCount,
    tokenworksSweepCost, tokenworksSweepCount,
  } = props
  const [mode, setMode] = useState<Mode>('count')
  const [n, setN] = useState(MAX)
  const [budget, setBudget] = useState<number | null>(null)
  const sliderId = useId()
  const svgRef = useRef<SVGSVGElement>(null)
  const { listings } = useListings()
  const editions = useEditionsPrices()

  const books: Book[] = useMemo(
    () => [
      { key: 'vv', name: 'Checks VV', cum: cumulative(listings?.filter(l => !l.tokenWorks).map(l => l.ethPrice)), snapCost: checksSweepCost, snapCount: checksSweepCount },
      { key: 'ed', name: 'Checks Editions', cum: cumulative(editions), snapCost: editionsSweepCost, snapCount: editionsSweepCount },
      { key: 'tw', name: 'Token Works', cum: cumulative(listings?.filter(l => l.tokenWorks).map(l => l.ethPrice)), snapCost: tokenworksSweepCost, snapCount: tokenworksSweepCount },
    ],
    [listings, editions, checksSweepCost, checksSweepCount, editionsSweepCost, editionsSweepCount, tokenworksSweepCost, tokenworksSweepCount],
  )
  const live = books.some(b => b.cum.length > 0)
  const yMax = useMemo(() => {
    const m = Math.max(1, ...books.map(b => b.cum[b.cum.length - 1] ?? b.snapCost ?? 0))
    const step = m > 20 ? 5 : 2
    return Math.ceil(m / step) * step
  }, [books])
  const b = budget ?? Math.min(yMax, props.singlePrice ?? yMax / 2)

  const x = (i: number) => L + ((i - 1) / (MAX - 1)) * PW
  const y = (v: number) => T + PH - (v / yMax) * PH

  function onPointer(e: PointerEvent<SVGSVGElement>) {
    if (e.type === 'pointermove' && e.buttons === 0 && e.pointerType !== 'mouse') return
    const r = svgRef.current?.getBoundingClientRect()
    if (!r) return
    if (mode === 'count') {
      const vx = ((e.clientX - r.left) / r.width) * W
      setN(Math.max(1, Math.min(MAX, Math.round(((vx - L) / PW) * (MAX - 1)) + 1)))
    } else {
      const vy = ((e.clientY - r.top) / r.height) * H
      setBudget(Math.max(0.1, Math.min(yMax, Math.round(((T + PH - vy) / PH) * yMax * 10) / 10)))
    }
  }

  const ticks = [0, yMax / 2, yMax]

  return (
    <section className="cm-panel sw">
      <header className="hp-head">
        <div>
          <h2>Sweep the floor</h2>
          <p className="hp-verdict">
            What the cheapest listings in each collection cost, token by token. Steep stretches are where the floor runs thin.
          </p>
        </div>
        <div className="hp-range" role="group" aria-label="Read the curve by">
          <button type="button" aria-pressed={mode === 'count'} onClick={() => setMode('count')}>By count</button>
          <button type="button" aria-pressed={mode === 'budget'} onClick={() => setMode('budget')}>By budget</button>
        </div>
      </header>

      <div className="cm-sweep-control">
        {mode === 'count' ? (
          <>
            <label htmlFor={sliderId}>
              Sweep the cheapest <output className="cm-sweep-n">{n}</output> {n === 1 ? 'token' : 'tokens'}
            </label>
            <input id={sliderId} type="range" min={1} max={MAX} value={n} onChange={e => setN(Number(e.target.value))} />
          </>
        ) : (
          <>
            <label htmlFor={sliderId}>
              Spend up to <output className="cm-sweep-n">{b.toFixed(1)}</output> ETH
              {props.singlePrice !== null && (
                <button type="button" className="sw-chip" onClick={() => setBudget(Math.round(props.singlePrice! * 10) / 10)}>
                  = one single ({props.singlePrice.toFixed(2)})
                </button>
              )}
            </label>
            <input id={sliderId} type="range" min={0.1} max={yMax} step={0.1} value={b} onChange={e => setBudget(Number(e.target.value))} />
          </>
        )}
      </div>

      {live && (
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          className="gc-svg sw-svg"
          role="img"
          aria-label="Cumulative cost of sweeping each collection's cheapest listings"
          onPointerDown={onPointer}
          onPointerMove={e => { if (e.buttons || e.pointerType === 'mouse') onPointer(e) }}
        >
          {ticks.map(t => (
            <g key={t}>
              <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className="gc-grid" />
              <text x={L - 8} y={y(t) + 3} textAnchor="end" className="gc-tick">{t.toFixed(0)}</text>
            </g>
          ))}
          {[1, 16, 32, 48, 64].map(i => (
            <text key={i} x={x(i)} y={H - 8} textAnchor="middle" className="gc-tick">{i}</text>
          ))}
          {props.singlePrice !== null && props.singlePrice <= yMax && (
            <g className="sw-ref">
              <line x1={L} x2={W - R} y1={y(props.singlePrice)} y2={y(props.singlePrice)} />
              <text x={L + 6} y={y(props.singlePrice) - 6}>one single outright · {props.singlePrice.toFixed(2)}</text>
            </g>
          )}
          {books.map(bk =>
            bk.cum.length ? (
              <g key={bk.key}>
                <path className={`sw-line sw-line--${bk.key}`} d={bk.cum.map((v, i) => `${i ? 'L' : 'M'}${x(i + 1).toFixed(1)},${y(v).toFixed(1)}`).join('')} />
                <text x={x(bk.cum.length) + 8} y={y(bk.cum[bk.cum.length - 1]) + 4} className={`sw-end sw-end--${bk.key}`}>
                  {bk.name}{bk.cum.length < MAX ? ` · ${bk.cum.length}` : ''}
                </text>
              </g>
            ) : null,
          )}
          {mode === 'count' ? (
            <g>
              <line x1={x(n)} x2={x(n)} y1={T} y2={T + PH} className="sw-marker" />
              {books.map(bk => (bk.cum[n - 1] !== undefined ? <circle key={bk.key} cx={x(n)} cy={y(bk.cum[n - 1])} r={4} className={`sw-dot sw-dot--${bk.key}`} /> : null))}
            </g>
          ) : (
            <g>
              <line x1={L} x2={W - R} y1={y(b)} y2={y(b)} className="sw-marker" />
              {books.map(bk => {
                const k = affordable(bk.cum, b)
                return k ? <circle key={bk.key} cx={x(k)} cy={y(bk.cum[k - 1])} r={4} className={`sw-dot sw-dot--${bk.key}`} /> : null
              })}
            </g>
          )}
        </svg>
      )}

      <ul className="sw-tiles">
        {books.map(bk => {
          let big: string
          let small: string
          let partial = false
          if (mode === 'count') {
            const count = bk.cum.length ? Math.min(n, bk.cum.length) : n === MAX ? bk.snapCount : 0
            const cost = bk.cum.length ? bk.cum[count - 1] ?? null : n === MAX ? bk.snapCost : null
            partial = count < n
            big = cost !== null ? `${cost.toFixed(2)} ETH` : '—'
            small = cost !== null && count ? `${(cost / count).toFixed(3)} / token${partial ? ` · only ${count} listed` : ''}` : 'Nothing listed'
          } else {
            const k = affordable(bk.cum, b)
            big = `${k} ${k === 1 ? 'token' : 'tokens'}`
            small = k ? `${bk.cum[k - 1].toFixed(2)} ETH spent · avg ${(bk.cum[k - 1] / k).toFixed(3)}` : 'Budget is under the floor'
            partial = k === bk.cum.length && k < MAX && bk.cum.length > 0
            if (partial) small += ' · whole book'
          }
          return (
            <li key={bk.key} className="sw-tile">
              <span className="sw-name"><i className={`sw-key sw-key--${bk.key}`} />{bk.name}</span>
              <span className="sw-big">{big}</span>
              <span className={`sw-small${partial ? ' cm-sweep-partial' : ''}`}>{small}</span>
            </li>
          )
        })}
      </ul>

      <p className="cm-caveat">
        Estimate only. Checks VV and Editions come from OpenSea listings alone, and Token Works from the
        TokenStrategy contract — listings elsewhere, private sales, and offers aren't counted, and prices move
        between hourly syncs. Treat these as a floor, not a quote.
      </p>
    </section>
  )
}
