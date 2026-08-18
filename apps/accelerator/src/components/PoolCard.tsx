import { useState } from 'react'
import { useAccelerator } from '../data/useAccelerator'
import { WINDOW_SECONDS } from '../data/constants'
import { formatCountdown, formatEth } from '../data/format'
import { Deposit } from './Deposit'
import { WhatItBuys } from './WhatItBuys'
import { Tooltip } from './Tooltip'
import type { Pool } from '../data/types'

/**
 * The pool, its plan and the way in — one card.
 *
 * These were three panels, which pushed the deposit field below a grid of
 * sixty checks. Nobody scrolls past the artwork to find the control they came
 * for, so the order is now: what pool, how far along, put money in, and only
 * then what it is buying.
 */
export function PoolCard({ pool }: { pool: Pool }) {
  const {
    plan, predicted, fundingStatus, requiredWei, windowEndsAt, now,
    priceByTokenId, sourceByTokenId, expire,
  } = useAccelerator()

  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const isInactive = pool.state === 'Inactive'
  const secondsLeft = windowEndsAt === null ? null : windowEndsAt - now
  // Matches the store's expire() guard exactly: it throws unless
  // nowSeconds > windowEndsAt, i.e. strictly past that second.
  const expirable = secondsLeft !== null && secondsLeft < 0

  const raised = pool.totalDepositedWei
  const target = requiredWei ?? 0n
  const pct = target === 0n ? 0 : Number((raised * 10_000n) / target) / 100
  const overshoot = pct > 100

  async function onExpire() {
    setError(null)
    setPending(true)
    try {
      await expire(pool.id)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Expire failed')
    } finally {
      setPending(false)
    }
  }

  return (
    <section className="panel pool-card">
      <div className="pool-card-head">
        <div>
          <h2 className="dash-pool-id">Pool #{pool.id}</h2>
          <span className={`dash-status dash-status--${isInactive ? 'idle' : fundingStatus ?? 'short'}`}>
            {isInactive
              ? 'Waiting for the first deposit'
              : expirable
                ? 'Window closed'
                : fundingStatus === 'blocked'
                  ? 'Funded · sweep deferred'
                  : fundingStatus === 'funded'
                    ? 'Funded · ready to sweep'
                    : 'Funding'}
          </span>
        </div>
        {/* The clock reads the same way in both states — a duration and what it
          * means — rather than going blank before the pool starts. */}
        <div className="dash-clock">
          <span className="dash-clock-value">
            {isInactive
              ? formatCountdown(WINDOW_SECONDS)
              : expirable
                ? 'closed'
                : formatCountdown(secondsLeft ?? 0)}
          </span>
          <span className="stat-label">
            {isInactive ? 'clock starts on first deposit' : 'till pool closes'}
          </span>
        </div>
      </div>

      {/* Always drawn, including at zero: the target is the number people are
        * deciding against, and hiding it until someone else moves first makes
        * the page unreadable for the person who would have gone first. */}
      <div className="progress">
        <div className="progress-head">
          <span className="label">Raised</span>
          <span className="value">{formatEth(raised)} Ξ</span>
          <span className="progress-spacer" />
          <span className="label">Target</span>
          <span className="value">{formatEth(target)} Ξ</span>
        </div>
        <div className={`progress-track${isInactive ? ' progress-track--idle' : ''}`}>
          <div
            className={`progress-fill${overshoot ? ' progress-fill--over' : ''}`}
            style={{ width: `${Math.min(pct, 100)}%` }}
          />
        </div>
        <div className="progress-foot">
          <span className="note">
            {isInactive ? 'Nothing raised yet' : `${pct.toFixed(1)}% of target`}
            <Tooltip label="About the target">
              The target is the quote plus a buffer — {plan ? plan.bufferBps / 100 : 10}% here — which
              covers the gas of the sweep and any drift in listing prices. It moves with the market,
              so progress can go down without anyone withdrawing. Anything unspent comes back to
              depositors pro-rata.
            </Tooltip>
          </span>
          {plan && (
            <span className="note">
              {formatEth(plan.quoteWei)} Ξ quote + {plan.bufferBps / 100}%
            </span>
          )}
        </div>
        {fundingStatus === 'blocked' && (
          <p className="note note-warn">
            Funded, but a listing in the plan was taken or repriced before the sweep ran. The plan
            has been re-quoted and the sweep will retry — the window is not burned.
          </p>
        )}
        {overshoot && (
          <p className="note">Overfunded — the surplus refunds pro-rata after the sweep.</p>
        )}
      </div>

      {expirable ? (
        <div className="pool-card-expired">
          <p className="note">
            The window closed without the pool funding. Anyone can settle it, and every deposit is
            returned in full — no fee is charged on a pool that never swept.
          </p>
          <button className="btn" disabled={pending} onClick={() => { void onExpire() }}>
            {pending ? 'Settling…' : 'Refund the pool'}
          </button>
        </div>
      ) : (
        <Deposit pool={pool} />
      )}
      {error && <p className="note note-warn">{error}</p>}

      {plan ? (
        <WhatItBuys
          plan={plan}
          predicted={predicted}
          priceByTokenId={priceByTokenId}
          sourceByTokenId={sourceByTokenId}
        />
      ) : (
        <p className="note note-warn">
          Not enough is listed right now to compose a single check, so there is no quote to fund
          against. The pool waits.
        </p>
      )}
    </section>
  )
}
