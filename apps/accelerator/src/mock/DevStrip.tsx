import { useState, useSyncExternalStore } from 'react'
import { store } from './store'
import { isChainMode } from '../data/chain'
import { WINDOW_SECONDS } from '../data/constants'
import { cheapestPlan } from '../data/market'
import { minDepositWei } from '../data/math'
import type { PoolState } from '../data/types'

const STATES: PoolState[] = ['Inactive', 'Active', 'Distributed', 'Refunding']
const FUNDING: [string, number][] = [
  ['0%', 0],
  ['50%', 5_000],
  ['99%', 9_900],
  ['100%', 10_000],
  ['120%', 12_000],
]

/**
 * Every reviewable state of the app in one click. This bar is the reason the
 * mock exists — it goes away with the mock, so nothing else may depend on it.
 */
export function DevStrip() {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)

  const current = state.pools.find(p => p.state === 'Inactive' || p.state === 'Active')
  const [error, setError] = useState<string | null>(null)

  // Store guards throw. Catching here keeps a refused dev jump — "Distributed"
  // with no supply headroom, say — a readable message rather than an uncaught
  // error in the console.
  function run(fn: () => void) {
    setError(null)
    try { fn() } catch (e) {
      setError(e instanceof Error ? e.message : 'Refused')
    }
  }

  /** A deposit just under or just over the live minimum, to see both outcomes. */
  function depositAtMinimum(over: boolean) {
    if (!current) return
    const plan = cheapestPlan(state.market)
    if (!plan) return
    const min = minDepositWei(plan)
    store.deposit(current.id, over ? min : min - 1n)
  }

  // In chain mode these controls address a store nothing is reading. A strip
  // whose buttons silently do nothing is worse than no strip: it makes the
  // page look broken rather than connected. Checked after the hooks, not
  // before — an early return would change the hook order between modes.
  if (isChainMode()) {
    return (
      <div className="devstrip">
        <span className="devstrip-tag">CHAIN</span>
        <span className="devstrip-label">
          reading the accelerator contract on a local mainnet fork — mock controls are off
        </span>
      </div>
    )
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
            disabled={!current}
            onClick={() => current && run(() => store.setPoolState(current.id, s))}
          >
            {s}
          </button>
        ))}
      </div>

      <div className="devstrip-group">
        <span className="devstrip-label">funding</span>
        {FUNDING.map(([label, bps]) => (
          <button
            key={label}
            className="devstrip-btn"
            disabled={!current}
            onClick={() => current && run(() => store.setFundingBps(current.id, bps))}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="devstrip-group">
        <span className="devstrip-label">deposit</span>
        <button
          className="devstrip-btn"
          disabled={!current}
          onClick={() => run(() => depositAtMinimum(false))}
        >
          under min
        </button>
        <button
          className="devstrip-btn"
          disabled={!current}
          onClick={() => run(() => depositAtMinimum(true))}
        >
          at min
        </button>
      </div>

      <div className="devstrip-group">
        <span className="devstrip-label">market</span>
        <button className="devstrip-btn" onClick={() => run(() => store.nudgePrices(10))}>
          prices +10%
        </button>
        <button className="devstrip-btn" onClick={() => run(() => store.nudgePrices(-10))}>
          −10%
        </button>
        {/* The only way to reach `blocked` and the re-quote path. */}
        <button className="devstrip-btn" onClick={() => run(() => store.snipeCheapestListing())}>
          snipe listing
        </button>
        <button className="devstrip-btn" onClick={() => run(() => store.forceRoute('BuySingle'))}>
          force single
        </button>
        <button className="devstrip-btn" onClick={() => run(() => store.forceRoute('CompositeLadder'))}>
          force ladder
        </button>
        <button className="devstrip-btn" onClick={() => run(() => store.restoreMarket())}>
          restore
        </button>
      </div>

      <div className="devstrip-group">
        <span className="devstrip-label">clock</span>
        <button className="devstrip-btn" onClick={() => run(() => store.advanceClock(3600))}>
          +1h
        </button>
        <button
          className="devstrip-btn"
          onClick={() => run(() => store.advanceClock(WINDOW_SECONDS + 1))}
        >
          past window
        </button>
      </div>

      <div className="devstrip-group">
        <span className="devstrip-label">wallet</span>
        <button className="devstrip-btn" onClick={() => run(() => store.connect())}>connect</button>
        <button className="devstrip-btn" onClick={() => run(() => store.disconnect())}>
          disconnect
        </button>
      </div>

      <div className="devstrip-group">
        <span className="devstrip-label">supply</span>
        <button className="devstrip-btn" onClick={() => run(() => store.setSupplyExhausted(true))}>
          exhaust
        </button>
        <button className="devstrip-btn" onClick={() => run(() => store.setSupplyExhausted(false))}>
          restore
        </button>
      </div>

      <div className="devstrip-group">
        <span className="devstrip-label">state store</span>
        <span className="devstrip-tag">{store.isShared() ? 'shared' : 'local'}</span>
        {/* Named for what it does to OTHER people, not what it does to this
          * tab: in shared mode it drops the row everyone is looking at. */}
        <button
          className="devstrip-btn"
          onClick={() => run(() => { void store.resetShared() })}
        >
          {store.isShared() ? 'wipe shared state' : 'reset'}
        </button>
      </div>

      {error && <span className="devstrip-error">{error}</span>}
    </div>
  )
}
