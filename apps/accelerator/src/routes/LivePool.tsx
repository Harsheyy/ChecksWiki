import { useAccelerator } from '../data/useAccelerator'
import { useLiveMarketSync } from '../data/useChecksData'
import { BlackCheckStatus } from '../components/BlackCheckStatus'
import { PoolCard } from '../components/PoolCard'
import { HolderLedger } from '../components/HolderLedger'
import { Explainer } from '../components/Explainer'
import { MockBar } from '../mock/MockBar'
import { ClaimNotice } from '../components/ClaimNotice'

/**
 * The dashboard.
 *
 * Read top to bottom it answers, in order: what is this for (the Black Check),
 * what is happening right now (the pool), what is it buying (the checks), how
 * do I join (deposit), who else is in (the ledger), and how does any of it
 * work (the rules).
 */
export function LivePool() {
  const { currentPool, plan, account, poolsRemaining } = useAccelerator()
  useLiveMarketSync()

  if (!currentPool) {
    return (
      <>
        <BlackCheckStatus />
        <ClaimNotice />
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

  return (
    <>
      <BlackCheckStatus />
      <ClaimNotice />
      <MockBar />
      <PoolCard pool={currentPool} />
      <HolderLedger pool={currentPool} plan={plan} account={account} />
      <Explainer />
    </>
  )
}
