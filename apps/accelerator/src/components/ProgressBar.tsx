import { bufferWei, raisedWei, ticketsRemaining } from '../data/math'
import { formatBps, formatEth } from '../data/format'
import { TICKETS } from '../data/constants'
import type { Pool } from '../data/types'

/**
 * Three quantities on one track, because their differences are the product:
 * how much is raised, what the sweep is expected to cost, and the ceiling.
 * The span between the quote marker and the end is the refundable buffer.
 */
export function ProgressBar({ pool }: { pool: Pool }) {
  const raised = raisedWei(pool)
  const pct = (v: bigint) => Number((v * 10_000n) / pool.maxCostWei) / 100

  return (
    <div className="progress">
      <div className="progress-head">
        <span className="label">Raised</span>
        <span className="value">{formatEth(raised)} Ξ</span>
        <span className="progress-spacer" />
        <span className="label">Ceiling</span>
        <span className="value">{formatEth(pool.maxCostWei)} Ξ</span>
      </div>

      <div className="progress-track">
        <div className="progress-fill" style={{ width: `${pct(raised)}%` }} />
        <div className="progress-buffer" style={{ left: `${pct(pool.plan.quoteWei)}%` }} />
        <div
          className="progress-marker"
          style={{ left: `${pct(pool.plan.quoteWei)}%` }}
          aria-hidden="true"
        />
      </div>

      <div className="progress-foot">
        <span className="note">
          ▲ {formatEth(pool.plan.quoteWei)} Ξ estimated cost
        </span>
        <span className="note">
          {formatEth(bufferWei(pool))} Ξ buffer ({formatBps(pool.plan.bufferBps)}) — refunded
        </span>
        <span className="note">{ticketsRemaining(pool)} of {Number(TICKETS)} tickets left</span>
      </div>
    </div>
  )
}
