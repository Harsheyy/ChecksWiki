import { useState } from 'react'
import { isChainMode } from '../data/chain'
import { useAccelerator } from '../data/useAccelerator'
import { RouteToggle } from '../components/PlanViews'
import { store } from './store'

/**
 * The controls that drive the mock, above the card they act on.
 *
 * These used to be a strip of thirty buttons pinned to the bottom of the
 * window — every state reachable in one click, and none of them anything a
 * visitor would ever do. Reviewing the product through it meant reading the
 * strip rather than the page.
 *
 * What is left is the two things that are genuinely a view choice rather than
 * an event: which of the two real routes the card is showing, and starting
 * over. Everything else now happens the way it happens for real — you deposit,
 * and the pool does what the money says. The one concession is the speed-up
 * control on the pool's clock, because a 72-hour window has no other way to
 * end while someone is watching.
 */
export function MockBar() {
  const { plan } = useAccelerator()
  const [confirming, setConfirming] = useState(false)

  // Nothing at all in chain mode. This component's whole reason to exist is
  // driving the mock; on Ethereum there is no mock to drive, and a banner
  // announcing which mode you are in is only worth the space when one of the
  // modes is pretend.
  if (isChainMode()) return null

  return (
    <div className="mockbar">
      <span className="mockbar-tag">Mock</span>
      {plan && <RouteToggle activeRoute={plan.route} />}

      <div className="mockbar-end">
        {confirming ? (
          <>
            {/* Named for what it does to other people, not to this tab: with
              * shared state it drops the row everyone is looking at. */}
            <span className="note">
              {store.isShared() ? 'Reset the pool for everyone?' : 'Reset the pool?'}
            </span>
            <button
              type="button"
              className="btn btn-mock"
              onClick={() => { void store.resetShared(); setConfirming(false) }}
            >
              Reset
            </button>
            <button type="button" className="btn btn-mock" onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-mock" onClick={() => setConfirming(true)}>
            Start over
          </button>
        )}
      </div>
    </div>
  )
}
