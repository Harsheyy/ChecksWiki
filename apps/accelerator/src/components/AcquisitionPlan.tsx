import { formatBps, formatEth, formatUnits } from '../data/format'
import type { Pool } from '../data/types'

/**
 * What the pool is buying. The composite route lists the basket by tier and
 * carries the buffer disclaimer; the single route is one line and carries none,
 * since there is no composition gas to cover.
 *
 * Token IDs are indicative and the copy says so: exchange() lets anyone pull a
 * check back out of the Black Check contract, so no holder ever owns a
 * particular check.
 */
export function AcquisitionPlanPanel({ pool }: { pool: Pool }) {
  const { plan } = pool
  const composite = plan.route === 'CompositeLadder'

  return (
    <section className="panel">
      <div className="panel-head">
        <h2 className="screen-title">
          Acquiring — {composite ? 'composite ladder' : 'single check'}
        </h2>
        <span className="value">{formatUnits(plan.resultingUnits)} ◆ $BLKCHK</span>
      </div>

      <table className="plan-table">
        <tbody>
          {plan.items.map(item => (
            <tr key={item.tier}>
              <td className="plan-tier">
                {item.tokenIds.length} × {item.tier}-check
              </td>
              <td className="plan-ids">
                {item.tokenIds.map(id => `#${id}`).join(' ')}
              </td>
              <td className="plan-cost">{formatEth(item.subtotalWei)} Ξ</td>
            </tr>
          ))}
        </tbody>
      </table>

      {composite && (
        <p className="note note-warn plan-disclaimer">
          ⚠ Composite route. We raise {formatBps(plan.bufferBps)} above the calculated cost to
          cover composition gas and last-minute market moves. Anything unspent is refunded to
          ticket holders after the sweep.
        </p>
      )}

      <p className="note plan-disclaimer">
        Token IDs are indicative. The pool buys checks like these at sweep time; anyone holding
        enough $BLKCHK can exchange it for a check held by the Black Check contract, so no ticket
        gives you a claim on a particular check.
      </p>
    </section>
  )
}
