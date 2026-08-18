import { formatBps, formatEth } from '../data/format'
import type { AcquisitionPlan, FundingStatus, Pool } from '../data/types'

interface ProgressBarProps {
  pool: Pool
  plan: AcquisitionPlan
  requiredWei: bigint
  status: FundingStatus
}

/**
 * Raised against a target that moves.
 *
 * The old bar filled toward a ceiling fixed at pool creation. Nothing is fixed
 * now: the quote floats with the market and the target floats with it, so this
 * bar's denominator changes under it and progress can go *down* without anyone
 * withdrawing. That is the honest picture, and the caption says so rather than
 * letting a shrinking bar read as a bug.
 */
export function ProgressBar({ pool, plan, requiredWei, status }: ProgressBarProps) {
  const raised = pool.totalDepositedWei
  const pct = requiredWei === 0n ? 0 : Number((raised * 10_000n) / requiredWei) / 100
  const clamped = Math.min(pct, 100)
  const overshoot = pct > 100

  return (
    <div className="progress">
      <div className="progress-head">
        <span className="label">Raised</span>
        <span className="value">{formatEth(raised)} Ξ</span>
        <span className="progress-spacer" />
        <span className="label">Target</span>
        <span className="value">{formatEth(requiredWei)} Ξ</span>
      </div>

      <div className="progress-track">
        <div
          className={`progress-fill${overshoot ? ' progress-fill--over' : ''}`}
          style={{ width: `${clamped}%` }}
        />
      </div>

      <div className="progress-foot">
        <span className="note">
          {pct.toFixed(1)}% of a target that moves with the market
        </span>
        <span className="note">
          {formatEth(plan.quoteWei)} Ξ quote + {formatBps(plan.bufferBps)} for gas and drift
        </span>
      </div>

      {status === 'blocked' && (
        <p className="note note-warn">
          Funded, but a listing in the plan was taken or repriced before the sweep ran. The
          plan has been re-quoted and the sweep will retry — the window is not burned.
        </p>
      )}
      {overshoot && (
        <p className="note">
          Overfunded. Nothing is turned away: the surplus refunds pro-rata after the sweep.
        </p>
      )}
    </div>
  )
}
