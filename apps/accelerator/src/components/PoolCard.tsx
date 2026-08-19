import { useEffect, useState } from 'react'
import { useAccelerator } from '../data/useAccelerator'
import { WINDOW_SECONDS } from '../data/constants'
import { formatCountdown, formatEth } from '../data/format'
import { Deposit } from './Deposit'
import { useSweep } from '../data/useSweep'
import { SweepStatus } from './SweepStatus'
import { PlanArt, PlanBag } from './PlanViews'
import { Tooltip } from './Tooltip'
import { store } from '../mock/store'
import { isChainMode } from '../data/chain'
import { useWalletReadiness } from '../data/useWallet'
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
    plan, predicted, fundingStatus, requiredWei, windowEndsAt, now, expire, sweepNow,
    onChain, sourceByTokenId, isConnected,
  } = useAccelerator()
  const sweep = useSweep(sourceByTokenId)
  const wallet = useWalletReadiness()

  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** Which sweep step is running, for the four-step readout. */
  const [sweepStep, setSweepStep] = useState<number | null>(null)

  const isInactive = pool.state === 'Inactive'
  const secondsLeft = windowEndsAt === null ? null : windowEndsAt - now
  // Matches the store's expire() guard exactly: it throws unless
  // nowSeconds > windowEndsAt, i.e. strictly past that second.
  const expirable = secondsLeft !== null && secondsLeft < 0

  const raised = pool.totalDepositedWei
  const target = requiredWei ?? 0n
  const funded = target > 0n && raised >= target
  const pct = target === 0n ? 0 : Number((raised * 10_000n) / target) / 100
  const overshoot = pct > 100

  /**
   * A funded pool sweeps itself. Execution is permissionless in the contract
   * precisely so it does not wait for a privileged caller, and the page is as
   * good a caller as any — without this, reaching the target through a dev
   * jump (or a rehydrated pool) leaves it funded and idle forever, which then
   * expires into a refund for a pool that had the money.
   */
  useEffect(() => {
    // Only the mock sweeps itself. On chain, execution is permissionless and
    // costs real gas — firing it from a render because someone opened the page
    // would spend a stranger's money without asking.
    if (onChain) return
    if (pool.state !== 'Active' || !funded || expirable || fundingStatus === 'blocked') return

    // Walked one step at a time rather than settled instantly. On chain these
    // are four phases of a single transaction that takes real seconds; landing
    // straight on the result would tell nobody what the pool just did with
    // their money.
    let cancelled = false
    const STEP_MS = 700

    async function sweep() {
      for (let step = 0; step < 4; step++) {
        if (cancelled) return
        setSweepStep(step)
        await new Promise(resolve => setTimeout(resolve, STEP_MS))
      }
      if (cancelled) return
      await sweepNow(pool.id)
      if (!cancelled) setSweepStep(null)
    }

    void sweep()
    return () => { cancelled = true }
  }, [pool.id, pool.state, funded, expirable, fundingStatus, sweepNow, onChain])

  /**
   * A deferred sweep resolves itself, because that is what the card says it
   * does: the plan re-quotes against the market as it stands and tries again.
   * On chain this is whoever next calls execute(); here it is a few seconds,
   * long enough to read the state before it moves on.
   */
  useEffect(() => {
    if (isChainMode() || fundingStatus !== 'blocked') return
    const id = setTimeout(() => { store.resumeSweep(pool.id) }, 4_000)
    return () => { clearTimeout(id) }
  }, [pool.id, fundingStatus])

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
      <div className="pool-hero">
        {plan ? (
          <PlanArt plan={plan} predicted={predicted} />
        ) : (
          <div className="composite-frame plan-art-frame">
            <span className="check-card-empty" />
          </div>
        )}

        <div className="pool-state">
          <div className="pool-card-head">
            <div>
              <h2 className="dash-pool-id">Pool #{pool.id}</h2>
              <span
                className={`dash-status dash-status--${isInactive ? 'idle' : fundingStatus ?? 'short'}`}
              >
                {isInactive
                  ? 'Awaiting first deposit'
                  : expirable
                    ? 'Window closed'
                    : fundingStatus === 'blocked'
                      ? 'Funded · sweep deferred'
                      : fundingStatus === 'funded'
                        ? 'Funded · ready to sweep'
                        : 'Funding'}
              </span>
            </div>
            {/* The clock reads the same way in both states — a duration and
              * what it means — rather than going blank before the pool starts. */}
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
              {/* The window is 72 hours and the interesting second is the last
                * one. This runs the clock down to T-10s and lets it tick, so
                * the close can be watched rather than jumped to. Mock only:
                * on chain the clock is the chain's. */}
              {!isChainMode() && !isInactive && !expirable && (
                <button
                  type="button"
                  className="btn btn-mock speed-up"
                  disabled={secondsLeft !== null && secondsLeft <= 10}
                  onClick={() => { store.speedUp(pool.id) }}
                >
                  {secondsLeft !== null && secondsLeft <= 10 ? 'Closing…' : 'Speed up'}
                </button>
              )}
            </div>
          </div>

          {/* Always drawn, including at zero: the target is the number people
            * are deciding against, and hiding it until someone else moves
            * first makes the page unreadable for whoever would have gone
            * first. */}
          <div className="progress">
            <div className="progress-head">
              <span className="label">Raised</span>
              <span className="value">{formatEth(raised)} ETH</span>
              <span className="progress-spacer" />
              <span className="label">Target</span>
              <span className="value">{formatEth(target)} ETH</span>
            </div>
            <div className={`progress-track${isInactive ? ' progress-track--idle' : ''}`}>
              <div
                className={`progress-fill${overshoot ? ' progress-fill--over' : ''}`}
                style={{ transform: `scaleX(${Math.min(pct, 100) / 100})` }}
                role="progressbar"
                aria-valuenow={Math.round(pct)}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Funding progress"
              />
            </div>
            <div className="progress-foot">
              <span className="note">
                {isInactive ? 'Nothing raised yet' : `${pct.toFixed(1)}% of target`}
                <Tooltip label="About the target">
                  The target is the quote plus a buffer — {plan ? plan.bufferBps / 100 : 10}% here —
                  which covers the gas of the sweep and any drift in listing prices. It moves with
                  the market, so progress can go down without anyone withdrawing. Anything unspent
                  comes back to depositors pro-rata.
                </Tooltip>
              </span>
              {plan && (
                <span className="note">
                  {formatEth(plan.quoteWei)} ETH quote + {plan.bufferBps / 100}%
                </span>
              )}
            </div>
            {overshoot && (
              <p className="note">Overfunded — the surplus refunds pro-rata after the sweep.</p>
            )}
          </div>

          {expirable ? (
            <div className="pool-card-expired">
              {/* A pool that hit its target and still expired did NOT fail to
                * fund — saying so would be false on the face of the same card
                * showing 100%. */}
              <p className="note">
                {/* Settling and being paid are two acts: expire() only closes
                  * the pool, and every deposit is then withdrawn by the person
                  * who made it. Saying "returned" here promised a push that the
                  * contract deliberately does not make — a push loop over every
                  * holder can be griefed by one reverting recipient. */}
                {funded
                  ? 'The window closed with the pool funded but never swept — its plan could not be filled in time. Anyone can settle it now, and every deposit becomes claimable in full from History.'
                  : 'The window closed before the pool reached its target. Anyone can settle it, and every deposit becomes claimable in full from History — no fee is charged on a pool that never swept.'}
              </p>
              <button className="btn" disabled={pending} onClick={() => { void onExpire() }}>
                {pending ? 'Settling…' : 'Settle the pool'}
              </button>
            </div>
          ) : funded && plan ? (
            <>
              <SweepStatus
                status={fundingStatus ?? 'funded'}
                plan={plan}
                merges={predicted?.merges ?? 0}
                activeStep={sweepStep}
              />
              {/* On chain nothing runs by itself. Anyone may send it — that is
                * the point of a permissionless execute — and whoever does is
                * repaid for the gas out of the pool. */}
              {onChain && (
                <div className="sweep-run">
                  <button
                    className="btn btn-primary"
                    disabled={
                      !isConnected ||
                      wallet.wrongNetwork ||
                      sweep.phase === 'quoting' ||
                      sweep.phase === 'signing'
                    }
                    onClick={() => { void sweep.run(plan) }}
                  >
                    {sweep.phase === 'quoting'
                      ? 'Fetching listings…'
                      : sweep.phase === 'signing'
                        ? 'Confirm in your wallet…'
                        : 'Run the sweep'}
                  </button>
                  <span className="note">
                    {!isConnected
                      ? 'Connect a wallet to send it.'
                      : wallet.wrongNetwork
                        ? `Wrong network — switch to ${wallet.expectedChainName} to send it.`
                        : 'Anyone can send this. The pool repays your gas.'}
                  </span>
                  {sweep.error && <p className="note note-warn">{sweep.error}</p>}
                </div>
              )}
            </>
          ) : (
            <Deposit pool={pool} />
          )}
          {error && <p className="note note-warn">{error}</p>}
        </div>
      </div>

      {plan ? (
        <PlanBag plan={plan} predicted={predicted} />
      ) : (
        <p className="note note-warn">
          Not enough is listed right now to compose a single check, so there is no quote to fund
          against. The pool waits.
        </p>
      )}
    </section>
  )
}
