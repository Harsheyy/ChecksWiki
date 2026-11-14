import { useEffect, useId, useMemo, useState } from 'react'
import { useListings } from '@checks-wiki/shared/data/useWalletPath'
import { hasRest, restSelect } from '@checks-wiki/shared/rest'
import { sweepCost } from '../calcMath'

interface SweepCalculatorProps {
  checksSweepCost: number | null
  checksSweepCount: number
  editionsSweepCost: number | null
  editionsSweepCount: number
  tokenworksSweepCost: number | null
  tokenworksSweepCount: number
}

const SWEEP_TARGET = 64

interface Row {
  name: string
  cost: number | null
  count: number
}

function useEditionsPrices(): number[] | null {
  const [prices, setPrices] = useState<number[] | null>(null)
  useEffect(() => {
    if (!hasRest()) return
    let cancelled = false
    restSelect<{ eth_price: number }>('editions_checks', 'select=eth_price&is_listed=eq.true&eth_price=not.is.null&order=eth_price.asc&limit=64')
      .then(r => { if (!cancelled) setPrices(r.map(x => Number(x.eth_price))) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])
  return prices
}

/**
 * The cost of sweeping the cheapest N listings in each collection, with N on
 * a slider. At 64 it matches the hourly snapshot; below that it is computed
 * from the live listings, so a reader can ask "what do the first ten cost?".
 * Bars are scaled to the dearest basket at the chosen size.
 */
export function SweepCalculator(props: SweepCalculatorProps) {
  const [n, setN] = useState(SWEEP_TARGET)
  const sliderId = useId()
  const { listings } = useListings()
  const editions = useEditionsPrices()

  const rows: Row[] = useMemo(() => {
    const vv = listings?.filter(l => !l.tokenWorks).map(l => l.ethPrice)
    const tw = listings?.filter(l => l.tokenWorks).map(l => l.ethPrice)
    const live = (prices: number[] | null | undefined, cost: number | null, count: number) =>
      prices ? sweepCost(prices, n) : n === SWEEP_TARGET ? { cost, count } : { cost: null, count: 0 }
    return [
      { name: 'Checks VV', ...live(vv, props.checksSweepCost, props.checksSweepCount) },
      { name: 'Checks Editions', ...live(editions, props.editionsSweepCost, props.editionsSweepCount) },
      { name: 'Token Works', ...live(tw, props.tokenworksSweepCost, props.tokenworksSweepCount) },
    ]
  }, [listings, editions, n, props])

  const maxCost = Math.max(0, ...rows.map(r => r.cost ?? 0))

  return (
    <section className="cm-panel">
      <h2>Sweep Calculator</h2>
      <p className="cm-panel-desc">
        Total cost of buying up the cheapest listings in each collection. Per-token price sits underneath —
        it's the figure to compare across collections when the baskets are different sizes.
      </p>

      <div className="cm-sweep-control">
        <label htmlFor={sliderId}>
          Sweep the cheapest <output className="cm-sweep-n">{n}</output> {n === 1 ? 'token' : 'tokens'}
        </label>
        <input
          id={sliderId}
          type="range"
          min={1}
          max={SWEEP_TARGET}
          value={n}
          onChange={e => setN(Number(e.target.value))}
        />
      </div>

      <ul className="cm-sweeps">
        {rows.map(row => {
          const perToken = row.cost !== null && row.count > 0 ? row.cost / row.count : null
          const partial = row.count < n
          return (
            <li key={row.name} className="cm-sweep">
              <span className="cm-sweep-name">{row.name}</span>
              <span className="cm-sweep-stat">
                {row.cost !== null ? row.cost.toFixed(3) : '—'}
                <span className="cm-sweep-unit"> ETH</span>
              </span>
              <span className="cm-sweep-bar" aria-hidden="true">
                <span style={{ width: `${maxCost > 0 && row.cost !== null ? (row.cost / maxCost) * 100 : 0}%` }} />
              </span>
              <span className="cm-sweep-detail">
                {perToken !== null ? (
                  <>
                    {perToken.toFixed(3)} ETH / token ·{' '}
                    {partial ? (
                      <span className="cm-sweep-partial">only {row.count} of {n} listed</span>
                    ) : (
                      `${row.count} ${row.count === 1 ? 'token' : 'tokens'}`
                    )}
                  </>
                ) : (
                  'Nothing listed'
                )}
              </span>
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
