import { useState } from 'react'
import { useAccelerator } from '../data/useAccelerator'
import { useLiveMarketSync } from '../data/useChecksData'
import { formatCountdown, formatEth, formatUnits } from '../data/format'
import { BlackCheckStatus } from '../components/BlackCheckStatus'
import { ProgressBar } from '../components/ProgressBar'
import { WhatItBuys } from '../components/WhatItBuys'
import { Deposit } from '../components/Deposit'
import { HolderLedger } from '../components/HolderLedger'
import { Explainer } from '../components/Explainer'

/**
 * The dashboard.
 *
 * Read top to bottom it answers, in order: what is this for (the Black Check),
 * what is happening right now (the pool), what is it buying (the checks), how
 * do I join (deposit), who else is in (the ledger), and how does any of it
 * work (the rules).
 */
export function LivePool() {
  const {
    currentPool, plan, predicted, fundingStatus, requiredWei, windowEndsAt,
    now, account, headroomWei, poolsRemaining, priceByTokenId, sourceByTokenId, expire,
  } = useAccelerator()
  useLiveMarketSync()

  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onExpire(id: number) {
    setError(null)
    setPending(true)
    try {
      await expire(id)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Expire failed')
    } finally {
      setPending(false)
    }
  }

  if (!currentPool) {
    return (
      <>
        <BlackCheckStatus />
        <section className="panel">
          <h1 className="screen-title">No pool is open</h1>
          <p className="note">
            Pools run one at a time. A new one opens the moment the last closes.
            {poolsRemaining === 0 && ' $BLKCHK supply is exhausted — there will be no more pools.'}
          </p>
        </section>
      </>
    )
  }

  const secondsLeft = windowEndsAt === null ? null : windowEndsAt - now
  // Matches the store's expire() guard exactly: it throws unless
  // nowSeconds > windowEndsAt, i.e. strictly past that second.
  const expirable = secondsLeft !== null && secondsLeft < 0
  const isInactive = currentPool.state === 'Inactive'

  return (
    <>
      <BlackCheckStatus />

      <section className="panel dash-pool">
        <div className="dash-pool-head">
          <div>
            <h2 className="dash-pool-id">Pool #{currentPool.id}</h2>
            <span className={`dash-status dash-status--${isInactive ? 'idle' : fundingStatus ?? 'short'}`}>
              {isInactive
                ? 'Waiting for the first deposit'
                : fundingStatus === 'blocked'
                  ? 'Funded · sweep deferred'
                  : fundingStatus === 'funded'
                    ? 'Funded · ready to sweep'
                    : 'Funding'}
            </span>
          </div>
          <div className="dash-clock">
            <span className="dash-clock-value">
              {isInactive ? '—' : expirable ? 'closed' : formatCountdown(secondsLeft ?? 0)}
            </span>
            <span className="stat-label">
              {isInactive ? 'clock starts on first deposit' : 'left in the window'}
            </span>
          </div>
        </div>

        {!isInactive && plan && (
          <ProgressBar
            pool={currentPool}
            plan={plan}
            requiredWei={requiredWei ?? 0n}
            status={fundingStatus ?? 'short'}
          />
        )}

        {isInactive && plan && (
          <p className="note">
            Priced but idle. It costs <strong>{formatEth(plan.quoteWei)} Ξ</strong> to buy the
            pieces right now, and asks <strong>{formatEth(requiredWei ?? 0n)} Ξ</strong> to cover
            gas and market drift. The first deposit starts a 72-hour clock for everyone.
          </p>
        )}
      </section>

      {expirable && (
        <section className="panel">
          <p className="note">
            The window closed without the pool funding. Anyone can settle it now, and every
            deposit is returned in full — no fee is charged on a pool that never swept.
          </p>
          <button
            className="btn"
            disabled={pending}
            onClick={() => { void onExpire(currentPool.id) }}
          >
            {pending ? 'Settling…' : 'Refund the pool'}
          </button>
        </section>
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
        <section className="panel">
          <p className="note note-warn">
            Not enough is listed right now to compose a single check, so there is no quote to
            fund against. The pool waits.
          </p>
        </section>
      )}

      {!expirable && <Deposit pool={currentPool} />}

      <HolderLedger pool={currentPool} plan={plan} account={account} />

      <p className="note supply-line">
        {formatUnits(headroomWei)} ◆ $BLKCHK remains unminted — {poolsRemaining} pools left, ever.
      </p>

      <Explainer />
    </>
  )
}
