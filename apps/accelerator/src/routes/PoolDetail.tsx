import { Link, Navigate, useParams } from 'react-router'
import { useAccelerator } from '../data/useAccelerator'
import { refundPerTicketWei, surplusWei, ticketPriceWei } from '../data/math'
import { formatBps, formatDate, formatEth, formatUnits } from '../data/format'
import { HolderLedger } from '../components/HolderLedger'
import { AcquisitionPlanPanel } from '../components/AcquisitionPlan'

export function PoolDetail() {
  const { id } = useParams()
  const { poolById } = useAccelerator()
  const pool = poolById(Number(id))

  if (!pool) {
    return (
      <section className="panel">
        <h1 className="screen-title">No such pool</h1>
        <p className="note"><Link to="/history">Back to history</Link></p>
      </section>
    )
  }

  // This screen is a settlement report: spend, fee, refunds, final ledger. A
  // pool still in flight has none of those, so a hand-typed /history/:id for the
  // live pool belongs on the live screen rather than on a page of zeros.
  if (pool.closedAt === null) return <Navigate to="/" replace />

  const refunded = pool.state === 'Refunding'

  return (
    <>
      <header className="pool-head">
        <h1 className="screen-title">Pool #{pool.id} · {pool.state.toUpperCase()}</h1>
        <span className="note">{pool.closedAt ? formatDate(pool.closedAt) : 'in flight'}</span>
      </header>

      <section className="panel">
        <dl className="rowset">
          <div className="row"><dt>Ceiling</dt><dd>{formatEth(pool.maxCostWei)} Ξ</dd></div>
          <div className="row"><dt>Estimated cost</dt><dd>{formatEth(pool.plan.quoteWei)} Ξ</dd></div>
          {refunded ? (
            <>
              <div className="row"><dt>Outcome</dt><dd>Refunded in full</dd></div>
              <div className="row">
                <dt>Reason</dt>
                <dd>
                  {pool.refundReason === 'sale-deadline'
                    ? 'The sale did not fill before its deadline'
                    : 'The sweep was not executed before its deadline'}
                </dd>
              </div>
              <div className="row"><dt>Fee charged</dt><dd>None</dd></div>
              <div className="row">
                <dt>Returned per ticket</dt>
                <dd>{formatEth(ticketPriceWei(pool), 4)} Ξ</dd>
              </div>
            </>
          ) : (
            <>
              <div className="row"><dt>Actually spent</dt><dd>{formatEth(pool.ethSpentWei)} Ξ</dd></div>
              <div className="row">
                <dt>Service fee ({formatBps(pool.serviceFeeBps)})</dt>
                <dd>{formatEth(pool.feePaidWei, 4)} Ξ</dd>
              </div>
              <div className="row"><dt>Refunded to holders</dt><dd>{formatEth(surplusWei(pool))} Ξ</dd></div>
              <div className="row">
                <dt>Refund per ticket</dt>
                <dd>{formatEth(refundPerTicketWei(pool), 4)} Ξ</dd>
              </div>
              <div className="row"><dt>$BLKCHK minted</dt><dd>{formatUnits(pool.blkchkMinted)} ◆</dd></div>
              <div className="row">
                <dt>Checks acquired</dt>
                <dd>{pool.acquiredTokenIds.map(t => `#${t}`).join(' ') || '—'}</dd>
              </div>
            </>
          )}
        </dl>
      </section>

      {!refunded && <AcquisitionPlanPanel pool={pool} />}
      <HolderLedger pool={pool} />

      <p className="note supply-line"><Link to="/history">← All pools</Link></p>
    </>
  )
}
