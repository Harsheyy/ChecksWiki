import type { AcquisitionPlan, FundingStatus } from '../data/types'

const STEPS = [
  { key: 'buy', label: 'Buying the checks' },
  { key: 'compose', label: 'Composing them into one' },
  { key: 'mint', label: 'Minting $BLKCHK' },
  { key: 'split', label: 'Splitting it between depositors' },
] as const

/**
 * What happens the moment a pool funds.
 *
 * A funded pool used to show nothing at all, so a page that had reached its
 * target looked identical to one still waiting — and if the clock then ran
 * out it offered a refund, which reads as failure for a pool that succeeded.
 * The sweep is four steps in one transaction; naming them is the difference
 * between "nothing is happening" and "this is what is happening".
 */
export function SweepStatus({
  status,
  plan,
  merges,
  activeStep,
}: {
  status: FundingStatus
  plan: AcquisitionPlan
  merges: number
  /** Index into STEPS, or null when the sweep has not started moving yet. */
  activeStep: number | null
}) {
  const blocked = status === 'blocked'
  const tokens = plan.items.reduce((n, i) => n + i.tokenIds.length, 0)

  return (
    <div className={`sweep${blocked ? ' sweep--blocked' : ''}`}>
      <div className="sweep-head">
        <span className="sweep-title">
          {blocked ? 'Sweep deferred — re-quoting' : 'Target reached — sweeping'}
        </span>
        <span className="note">
          {tokens} {tokens === 1 ? 'check' : 'checks'}
          {merges > 0 && ` · ${merges} merges`}
        </span>
      </div>

      <ol className="sweep-steps">
        {STEPS.map((step, i) => {
          const done = activeStep !== null && i < activeStep
          const current = activeStep === i
          return (
            <li
              key={step.key}
              className={`sweep-step${done ? ' sweep-step--done' : ''}${current ? ' sweep-step--current' : ''}`}
              aria-current={current ? 'step' : undefined}
            >
              <span className="sweep-dot" aria-hidden="true" />
              {step.label}
              {done && <span className="sweep-tick" aria-hidden="true">✓</span>}
            </li>
          )
        })}
      </ol>

      <p className="note">
        {blocked
          ? 'A listing in the plan was taken or repriced before the sweep ran, so it was deferred rather than failed. The plan re-quotes against the market as it is now and tries again — the window is not burned and nobody is asked for more.'
          : 'All four run in a single transaction. Whoever sends it is reimbursed for the gas out of the pool, which is what the buffer was raised for.'}
      </p>
    </div>
  )
}
