import { useState, useSyncExternalStore } from 'react'
import { store } from './store'
import { TICKETS } from '../data/constants'
import type { PoolState } from '../data/types'

const STATES: PoolState[] = ['Open', 'Filled', 'Distributed', 'Refunding']
const FILLS = [0, 40, Number(TICKETS) - 1, Number(TICKETS)]

/**
 * Every reviewable state of the app in one click. This bar is the reason the
 * mock exists — it goes away with the mock, so nothing else may depend on it.
 */
export function DevStrip() {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const live = state.pools.find(p => p.state === 'Open' || p.state === 'Filled')
  const [error, setError] = useState<string | null>(null)

  // Store guards throw. Catching here keeps a refused dev jump — "Distributed"
  // with no supply headroom, say — a readable message instead of an uncaught
  // error in the console.
  function run(fn: () => void) {
    setError(null)
    try { fn() } catch (e) {
      setError(e instanceof Error ? e.message : 'Refused')
    }
  }

  return (
    <div className="devstrip">
      <span className="devstrip-tag">MOCK</span>

      <div className="devstrip-group">
        <span className="devstrip-label">state</span>
        {STATES.map(s => (
          <button
            key={s}
            className="devstrip-btn"
            disabled={!live}
            onClick={() => live && run(() => store.setPoolState(live.id, s))}
          >
            {s}
          </button>
        ))}
      </div>

      <div className="devstrip-group">
        <span className="devstrip-label">fill</span>
        {FILLS.map(n => (
          <button
            key={n}
            className="devstrip-btn"
            disabled={!live}
            onClick={() => live && run(() => store.setFillLevel(live.id, n))}
          >
            {n}
          </button>
        ))}
      </div>

      <div className="devstrip-group">
        <span className="devstrip-label">route</span>
        <button
          className="devstrip-btn"
          disabled={!live}
          onClick={() => live && run(() => store.setRoute(live.id, 'BuySingle'))}
        >
          single
        </button>
        <button
          className="devstrip-btn"
          disabled={!live}
          onClick={() => live && run(() => store.setRoute(live.id, 'CompositeLadder'))}
        >
          composite
        </button>
      </div>

      <div className="devstrip-group">
        <span className="devstrip-label">clock</span>
        <button
          className="devstrip-btn"
          disabled={!live}
          onClick={() => live && run(() => store.advanceClock(live.saleDeadline + 1 - state.nowSeconds))}
        >
          past sale
        </button>
        <button
          className="devstrip-btn"
          disabled={!live}
          onClick={() => live && run(() => store.advanceClock(live.executeDeadline + 1 - state.nowSeconds))}
        >
          past exec
        </button>
      </div>

      <div className="devstrip-group">
        <span className="devstrip-label">wallet</span>
        <button
          className="devstrip-btn"
          onClick={() => run(() => (state.account ? store.disconnect() : store.connect()))}
        >
          {state.account ? 'disconnect' : 'connect'}
        </button>
        <button
          className={state.isOperator ? 'devstrip-btn is-on' : 'devstrip-btn'}
          disabled={!state.account}
          title={state.account ? undefined : 'Connect a wallet first'}
          onClick={() => run(() => store.setOperatorMode(!state.isOperator))}
        >
          operator
        </button>
      </div>

      <div className="devstrip-group">
        <button className="devstrip-btn" onClick={() => run(() => store.setSupplyExhausted(true))}>
          exhaust supply
        </button>
        <button className="devstrip-btn" onClick={() => run(() => store.reset())}>reset</button>
      </div>

      {error && <span className="devstrip-label devstrip-error">{error}</span>}
    </div>
  )
}
