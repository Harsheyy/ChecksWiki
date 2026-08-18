import { useState } from 'react'
import { useAccelerator } from '../data/useAccelerator'
import { formatCountdown, formatEth, formatUnits } from '../data/format'
import { ProgressBar } from '../components/ProgressBar'
import { AcquisitionPlanPanel } from '../components/AcquisitionPlan'
import { PredictedOutput } from '../components/PredictedOutput'
import { Deposit } from '../components/Deposit'
import { HolderLedger } from '../components/HolderLedger'
import { Explainer } from '../components/Explainer'

export function LivePool() {
  const {
    currentPool, plan, predicted, fundingStatus, requiredWei, windowEndsAt,
    now, account, headroomWei, poolsRemaining, expire,
  } = useAccelerator()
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
      <section className="panel">
        <h1 className="screen-title">No pool is open</h1>
        <p className="note">
          Pools run one at a time. A new one opens the moment the last closes.
          {poolsRemaining === 0 && ' $BLKCHK supply is exhausted — there will be no more pools.'}
        </p>
      </section>
    )
  }

  if (!plan) {
    return (
      <section className="panel">
        <h1 className="screen-title">Pool #{currentPool.id}</h1>
        <p className="note note-warn">
          Not enough is listed right now to compose a single check, so there is no quote to
          fund against. The pool waits.
        </p>
      </section>
    )
  }

  const secondsLeft = windowEndsAt === null ? null : windowEndsAt - now
  // Matches the store's expire() guard exactly: it throws unless
  // nowSeconds > windowEndsAt, i.e. strictly past that second.
  const expirable = secondsLeft !== null && secondsLeft < 0
  const isInactive = currentPool.state === 'Inactive'

  return (
    <>
      <header className="pool-head">
        <h1 className="screen-title">
          Pool #{currentPool.id} · {isInactive ? 'WAITING' : 'FUNDING'}
        </h1>
        <span className="note">
          {isInactive
            ? 'No clock yet — the first deposit starts it'
            : expirable
              ? 'Window closed'
              : `Closes in ${formatCountdown(secondsLeft ?? 0)}`}
        </span>
      </header>

      {isInactive ? (
        <section className="panel">
          <p className="note">
            This pool is priced but not running. It costs{' '}
            <strong>{formatEth(plan.quoteWei)} Ξ</strong> to buy the pieces right now, and it
            asks for <strong>{formatEth(requiredWei ?? 0n)} Ξ</strong> to cover gas and market
            drift. Nothing is committed until someone deposits — and whoever does starts a
            72-hour clock for everyone else.
          </p>
        </section>
      ) : (
        <section className="panel">
          <ProgressBar
            pool={currentPool}
            plan={plan}
            requiredWei={requiredWei ?? 0n}
            status={fundingStatus ?? 'short'}
          />
        </section>
      )}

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

      {!expirable && <Deposit pool={currentPool} />}

      <AcquisitionPlanPanel
        plan={plan}
        steps={predicted?.steps ?? []}
        merges={predicted?.merges ?? 0}
        finalTokenId={predicted?.tokenId ?? null}
      />

      {predicted && <PredictedOutput predicted={predicted} />}

      <HolderLedger pool={currentPool} plan={plan} account={account} />

      <p className="note supply-line">
        {formatUnits(headroomWei)} ◆ $BLKCHK remains unminted — {poolsRemaining} pools left, ever.
      </p>

      <Explainer />
    </>
  )
}
