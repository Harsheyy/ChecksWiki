import { useSyncExternalStore } from 'react'
import { store } from './store'
import type { PoolState } from '../data/types'

const STATES: PoolState[] = ['Open', 'Filled', 'Distributed', 'Refunding']
const FILLS = [0, 40, 99, 100]

/**
 * Every reviewable state of the app in one click. This bar is the reason the
 * mock exists — it goes away with the mock, so nothing else may depend on it.
 */
export function DevStrip() {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const live = state.pools.find(p => p.state === 'Open' || p.state === 'Filled')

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
            onClick={() => live && store.setPoolState(live.id, s)}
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
            onClick={() => live && store.setFillLevel(live.id, n)}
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
          onClick={() => live && store.setRoute(live.id, 'BuySingle')}
        >
          single
        </button>
        <button
          className="devstrip-btn"
          disabled={!live}
          onClick={() => live && store.setRoute(live.id, 'CompositeLadder')}
        >
          composite
        </button>
      </div>

      <div className="devstrip-group">
        <span className="devstrip-label">clock</span>
        <button
          className="devstrip-btn"
          disabled={!live}
          onClick={() => live && store.advanceClock(live.saleDeadline + 1 - state.nowSeconds)}
        >
          past sale
        </button>
        <button
          className="devstrip-btn"
          disabled={!live}
          onClick={() => live && store.advanceClock(live.executeDeadline + 1 - state.nowSeconds)}
        >
          past exec
        </button>
      </div>

      <div className="devstrip-group">
        <span className="devstrip-label">wallet</span>
        <button
          className="devstrip-btn"
          onClick={() => (state.account ? store.disconnect() : store.connect())}
        >
          {state.account ? 'disconnect' : 'connect'}
        </button>
        <button
          className={state.isOperator ? 'devstrip-btn is-on' : 'devstrip-btn'}
          onClick={() => store.setOperatorMode(!state.isOperator)}
        >
          operator
        </button>
      </div>

      <div className="devstrip-group">
        <button className="devstrip-btn" onClick={() => store.setSupplyExhausted(true)}>
          exhaust supply
        </button>
        <button className="devstrip-btn" onClick={() => store.reset()}>reset</button>
      </div>
    </div>
  )
}
