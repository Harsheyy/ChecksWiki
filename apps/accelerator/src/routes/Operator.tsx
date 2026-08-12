import { useState } from 'react'
import { useAccelerator } from '../data/useAccelerator'
import { bufferWei, maxCostFromQuote, ticketPriceWei } from '../data/math'
import { formatBps, formatEth, formatUnits } from '../data/format'
import {
  BUFFER_BPS_COMPOSITE, BUFFER_BPS_SINGLE, SINGLE_CHECK_UNITS,
} from '../data/constants'

const ETH = 1_000_000_000_000_000_000n

/**
 * Mock quote. Real numbers come from checkmath's cheapest_single_price and the
 * composite basket cost; Editions are excluded from both, which is why the two
 * routes here are the whole route space.
 */
const QUOTE = {
  single: { costWei: 6n * ETH + 980_000_000_000_000_000n, bufferBps: BUFFER_BPS_SINGLE },
  composite: { costWei: 18n * ETH + 140_000_000_000_000_000n, bufferBps: BUFFER_BPS_COMPOSITE },
}

export function Operator() {
  const { isOperator, livePool, createPool, execute, headroomWei, poolsRemaining, now } =
    useAccelerator()
  const [error, setError] = useState<string | null>(null)

  if (!isOperator) {
    return (
      <section className="panel">
        <h1 className="screen-title">Operator</h1>
        <p className="note">
          This screen is for the pool operator. Enable operator mode in the mock control
          strip to view it.
        </p>
      </section>
    )
  }

  // Cost per unit of $BLKCHK is the only number that decides the route.
  const perUnit = (costWei: bigint) => (costWei * ETH) / SINGLE_CHECK_UNITS
  const cheaper = QUOTE.single.costWei <= QUOTE.composite.costWei ? 'single' : 'composite'

  function act(fn: () => void) {
    setError(null)
    try { fn() } catch (e) {
      setError(e instanceof Error ? e.message : 'Action failed')
    }
  }

  return (
    <>
      <h1 className="screen-title">Operator</h1>

      <section className="panel">
        <h2 className="screen-title">Quote</h2>
        <div className="table-scroll">
          <table className="ledger">
            <thead>
              <tr>
                <th scope="col">Route</th>
                <th scope="col" className="num">Cost</th>
                <th scope="col" className="num">ETH per $BLKCHK</th>
                <th scope="col" className="num">Buffer</th>
                <th scope="col" className="num">Ceiling</th>
                <th scope="col" className="num">Ticket</th>
              </tr>
            </thead>
            <tbody>
              {(['single', 'composite'] as const).map(key => {
                const q = QUOTE[key]
                const ceiling = maxCostFromQuote(q.costWei, q.bufferBps)
                return (
                  <tr key={key} className={key === cheaper ? 'is-you' : undefined}>
                    <th scope="row">
                      {key === 'single' ? 'Buy single' : 'Composite ladder'}
                      {key === cheaper && <span className="you-tag">cheaper</span>}
                    </th>
                    <td className="num">{formatEth(q.costWei)} Ξ</td>
                    <td className="num">{formatEth(perUnit(q.costWei))} Ξ</td>
                    <td className="num">{formatBps(q.bufferBps)}</td>
                    <td className="num">{formatEth(ceiling)} Ξ</td>
                    <td className="num">{formatEth(ceiling / 100n, 4)} Ξ</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <p className="note">
          Originals only — Editions are excluded from the route calculation. Every pool targets{' '}
          {formatUnits(SINGLE_CHECK_UNITS)} $BLKCHK.
        </p>
      </section>

      <section className="panel">
        <h2 className="screen-title">Open a pool</h2>
        {livePool ? (
          <p className="note">
            Pool #{livePool.id} is {livePool.state.toLowerCase()}. Pools run one at a time —
            the next can only open once this one has settled.
          </p>
        ) : poolsRemaining === 0 ? (
          <p className="note note-warn">
            No supply headroom remains ({formatUnits(headroomWei)} $BLKCHK). No further pool can
            ever be opened.
          </p>
        ) : (
          <>
            <p className="note">
              Opens at the cheaper route above, {poolsRemaining} pools still possible.
            </p>
            <button className="btn btn-primary" onClick={() => act(createPool)}>
              Create pool
            </button>
          </>
        )}
      </section>

      <section className="panel">
        <h2 className="screen-title">Execute</h2>
        {!livePool || livePool.state !== 'Filled' ? (
          <p className="note">
            {livePool
              ? `Pool #${livePool.id} is ${livePool.ticketsSold}/100. Execute unlocks when it fills.`
              : 'No pool is waiting on a sweep.'}
          </p>
        ) : (
          <>
            <dl className="rowset">
              <div className="row">
                <dt>Ceiling</dt><dd>{formatEth(livePool.maxCostWei)} Ξ</dd>
              </div>
              <div className="row">
                <dt>Estimated cost</dt><dd>{formatEth(livePool.plan.quoteWei)} Ξ</dd>
              </div>
              <div className="row">
                <dt>Buffer</dt>
                <dd>
                  {formatEth(bufferWei(livePool))} Ξ ({formatBps(livePool.plan.bufferBps)})
                </dd>
              </div>
              <div className="row">
                <dt>Ticket price</dt><dd>{formatEth(ticketPriceWei(livePool), 4)} Ξ</dd>
              </div>
              <div className="row">
                <dt>Required output</dt>
                <dd>≥ {formatUnits(livePool.targetUnits)} ◆</dd>
              </div>
              <div className="row">
                <dt>Deadline</dt>
                <dd>{now > livePool.executeDeadline ? 'passed' : 'not reached'}</dd>
              </div>
            </dl>
            <p className="note">
              The sweep reverts unless it mints at least the required output and spends, with
              the fee, no more than the ceiling. Past the deadline the pool belongs to anyone
              who calls expire.
            </p>
            <button
              className="btn btn-primary"
              disabled={now > livePool.executeDeadline}
              onClick={() => act(() => execute(livePool.id))}
            >
              Execute sweep
            </button>
          </>
        )}
      </section>

      {error && <p className="note note-warn">{error}</p>}
    </>
  )
}
