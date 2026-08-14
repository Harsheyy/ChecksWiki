import { useState } from 'react'
import { useAccelerator } from '../data/useAccelerator'
import { formatCountdown, formatUnits } from '../data/format'
import { ProgressBar } from '../components/ProgressBar'
import { AcquisitionPlanPanel } from '../components/AcquisitionPlan'
import { BuyTickets } from '../components/BuyTickets'
import { HolderLedger } from '../components/HolderLedger'
import { Explainer } from '../components/Explainer'

export function LivePool() {
  const { livePool, now, headroomWei, poolsRemaining, expire } = useAccelerator()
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

  if (!livePool) {
    return (
      <section className="panel">
        <h1 className="screen-title">No pool is open</h1>
        <p className="note">
          Pools run one at a time. The next opens once the current sweep has settled.
          {poolsRemaining === 0 && ' $BLKCHK supply is exhausted — there will be no more pools.'}
        </p>
      </section>
    )
  }

  const deadline = livePool.state === 'Open' ? livePool.saleDeadline : livePool.executeDeadline
  const secondsLeft = deadline - now
  // Matches the store's expire() guard exactly: it throws unless
  // nowSeconds > deadline, i.e. strictly past the deadline second.
  const expirable = secondsLeft < 0
  const saleExpired = livePool.state === 'Open' && expirable

  return (
    <>
      <header className="pool-head">
        <h1 className="screen-title">
          Pool #{livePool.id} · {livePool.state.toUpperCase()}
        </h1>
        <span className="note">
          {expirable
            ? (livePool.state === 'Open' ? 'Sale closed' : 'Sweep deadline passed')
            : `${livePool.state === 'Open' ? 'Sale closes in ' : 'Sweep deadline in '}${formatCountdown(secondsLeft)}`}
        </span>
      </header>

      <section className="panel">
        <ProgressBar pool={livePool} />
      </section>

      {livePool.state === 'Filled' && (
        <section className="panel">
          <p className="note">
            The pool is full and waiting on the sweep. If it is not executed before the
            deadline, anyone can move it to refunding and every ticket is returned in full.
          </p>
          {expirable && (
            <button
              className="btn"
              disabled={pending}
              onClick={() => { void onExpire(livePool.id) }}
            >
              {pending ? 'Expiring…' : 'Expire pool and refund'}
            </button>
          )}
        </section>
      )}

      {saleExpired && (
        <section className="panel">
          <p className="note">
            The sale did not fill before its deadline. The pool can now be moved to refunding
            by anyone, and every ticket is returned in full.
          </p>
          <button
            className="btn"
            disabled={pending}
            onClick={() => { void onExpire(livePool.id) }}
          >
            {pending ? 'Expiring…' : 'Expire pool and refund'}
          </button>
        </section>
      )}

      {error && <p className="note note-warn">{error}</p>}

      <AcquisitionPlanPanel pool={livePool} />

      <HolderLedger pool={livePool} />

      {livePool.state === 'Open' && <BuyTickets pool={livePool} />}

      <p className="note supply-line">
        {formatUnits(headroomWei)} ◆ $BLKCHK remains unminted — {poolsRemaining} pools left, ever.
      </p>

      <Explainer />
    </>
  )
}
