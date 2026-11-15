import { Link, Navigate, useParams } from 'react-router'
import { useAccelerator } from '../data/useAccelerator'
import { composeSteps, mergeCount } from '../data/compose'
import { surplusWei } from '../data/math'
import { formatDate, formatEth, formatUnits } from '../data/format'
import { HolderLedger } from '../components/HolderLedger'
import { PlanArt } from '../components/PlanViews'
import { SettledCheck } from '../components/SettledCheck'

const pct = (bps: number) => `${(bps / 100).toFixed(0)}%`

export function PoolDetail() {
  const { id } = useParams()
  const { poolById, account } = useAccelerator()
  const pool = poolById(Number(id))

  if (!pool) {
    return (
      <section className="panel">
        <h1 className="screen-title">No such pool</h1>
        <p className="note"><Link to="/history">Back to history</Link></p>
      </section>
    )
  }

  // A settlement report: spend, refunds, final ledger. A pool still in flight
  // has none of those, so a hand-typed /history/:id for the live pool belongs
  // on the live screen rather than on a page of zeros.
  if (pool.closedAt === null) return <Navigate to="/" replace />

  const refunded = pool.state === 'Refunding'
  const plan = pool.executedPlan
  const steps = plan && plan.route === 'CompositeLadder' ? composeSteps(plan.items) : []
  // On chain there is no stored plan — the contract never knew one — but the
  // bag it bought is recorded, and a bag of N checks took exactly N-1 merges.
  // Saying "None" because the plan is missing would be a lie about work that
  // demonstrably happened.
  const bought = pool.acquiredTokenIds.length
  const merges = steps.length > 0 ? mergeCount(steps) : Math.max(0, bought - 1)

  return (
    <>
      <header className="pool-head">
        <h1 className="screen-title">Pool #{pool.id} · {pool.state.toUpperCase()}</h1>
        <span className="note">{formatDate(pool.closedAt)}</span>
      </header>

      {/* One card: the check on the left, what it cost on the right. They were
        * two panels, which put a settlement report above the thing it settles
        * and made the reader hold the numbers in their head while scrolling to
        * the picture. A refunded pool bought nothing, so it keeps the stats
        * alone rather than framing an empty space where a check would go. */}
      <section className="panel pool-card">
        <div className="pool-hero">
          {/* Chain mode has no stored plan, but it does have the surviving
            * token — which is the one thing this page is really about. */}
          {!plan && !refunded && pool.finalTokenId !== null && (
            <SettledCheck tokenId={pool.finalTokenId} bought={bought} />
          )}
          {plan && (
            <div>
              <div className="panel-head">
                <h2>The check it sent</h2>
              </div>
              <PlanArt
                plan={plan}
                predicted={
                  pool.finalTokenId === null
                    ? null
                    : {
                        tokenId: pool.finalTokenId,
                        colorIndex: pool.finalColorIndex ?? 0,
                        steps,
                        merges: mergeCount(steps),
                      }
                }
                executed
              />
            </div>
          )}

          <div className="pool-state">
            <div className="panel-head">
              <h2>{refunded ? 'What happened' : 'What it cost'}</h2>
            </div>
            <dl className="rowset">
              <div className="row">
                <dt>Goal at close</dt>
                <dd>{pool.goalAtCloseWei === null ? '—' : `${formatEth(pool.goalAtCloseWei)} ETH`}</dd>
              </div>
              <div className="row"><dt>Raised</dt><dd>{formatEth(pool.totalDepositedWei)} ETH</dd></div>
              <div className="row">
                <dt>Peak funding</dt>
                <dd>{pool.peakFundingBps > 0 ? pct(pool.peakFundingBps) : '—'}</dd>
              </div>

              {refunded ? (
                <>
                  <div className="row"><dt>Outcome</dt><dd>Refunded in full</dd></div>
                  <div className="row">
                    <dt>Reason</dt>
                    <dd>The window closed before the pool could afford its plan</dd>
                  </div>
                  <div className="row"><dt>Fee charged</dt><dd>None</dd></div>
                </>
              ) : (
                <>
                  <div className="row"><dt>Spent</dt><dd>{formatEth(pool.ethSpentWei)} ETH</dd></div>
                  {(pool.executorRefundWei ?? 0n) > 0n && (
                    <div className="row">
                      <dt>Gas repaid to the sweeper</dt>
                      <dd>{formatEth(pool.executorRefundWei ?? 0n, 4)} ETH</dd>
                    </div>
                  )}
                  <div className="row">
                    <dt>Refunded to holders</dt>
                    <dd>{formatEth(surplusWei(pool))} ETH</dd>
                  </div>
                  <div className="row">
                    <dt>$BLKCHK minted</dt>
                    <dd>{formatUnits(pool.blkchkMinted)} $BLKCHK</dd>
                  </div>
                  <div className="row">
                    <dt>Service fee (1%)</dt>
                    <dd>{formatUnits(pool.feeUnits)} $BLKCHK</dd>
                  </div>
                  <div className="row">
                    <dt>Merges</dt>
                    <dd>
                      {steps.length > 0
                        ? `${merges} across ${steps.length} rungs`
                        : merges > 0
                          ? `${merges} from ${bought} checks`
                          : 'None — bought outright'}
                    </dd>
                  </div>
                </>
              )}
            </dl>
          </div>
        </div>
      </section>

      <HolderLedger pool={pool} plan={plan} account={account} />

      <p className="note supply-line"><Link to="/history">← All pools</Link></p>
    </>
  )
}
