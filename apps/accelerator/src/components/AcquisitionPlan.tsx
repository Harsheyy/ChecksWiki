import { formatEth, formatUnits } from '../data/format'
import type { ComposeStep } from '../data/compose'
import type { AcquisitionPlan } from '../data/types'

interface PlanPanelProps {
  plan: AcquisitionPlan
  steps: ComposeStep[]
  merges: number
  finalTokenId: number | null
  /** Heading changes for a plan that already ran. */
  executed?: boolean
}

/**
 * What the pool will buy and how it will merge it.
 *
 * The ladder is shown because it is not a detail: every rung is a real
 * transaction against the Checks contract, and the merge count is what makes a
 * deep plan expensive to execute.
 */
export function AcquisitionPlanPanel({
  plan,
  steps,
  merges,
  finalTokenId,
  executed = false,
}: PlanPanelProps) {
  const tokens = plan.items.reduce((n, i) => n + i.tokenIds.length, 0)

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>{executed ? 'What it bought' : 'What it buys'}</h2>
        <span className="note">
          {plan.route === 'BuySingle' ? 'Buy one outright' : 'Compose from smaller pieces'}
        </span>
      </div>

      <div className="table-scroll">
        <table className="plan-table">
          <thead>
            <tr>
              <th>Tier</th>
              <th>Tokens</th>
              <th>Subtotal</th>
            </tr>
          </thead>
          <tbody>
            {plan.items.map(item => (
              <tr key={item.tier}>
                <td className="plan-tier">{item.tier === 1 ? 'Single' : `${item.tier}-check`}</td>
                <td className="plan-ids">
                  {item.tokenIds.length} × <span className="note">#{item.tokenIds.slice(0, 6).join(', #')}
                  {item.tokenIds.length > 6 ? ` +${item.tokenIds.length - 6} more` : ''}</span>
                </td>
                <td className="plan-cost">{formatEth(item.subtotalWei)} Ξ</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td className="plan-tier">Quote</td>
              <td className="plan-ids">{tokens} tokens</td>
              <td className="plan-cost">{formatEth(plan.quoteWei)} Ξ</td>
            </tr>
          </tfoot>
        </table>
      </div>

      {plan.route === 'CompositeLadder' && steps.length > 0 && (
        <>
          <p className="note">
            {merges} merges across {steps.length} rungs, one batched call each. Every pair joins
            two tokens of the same tier — the contract derives this itself from the tokens it
            holds, so there is nothing to submit and nothing to trust.
          </p>
          <div className="table-scroll">
            <table className="plan-table">
              <thead>
                <tr>
                  <th>Rung</th>
                  <th>Merges</th>
                  <th>Produces</th>
                </tr>
              </thead>
              <tbody>
                {steps.map(step => (
                  <tr key={step.fromTier}>
                    <td className="plan-tier">{step.fromTier}-check</td>
                    <td className="plan-ids">{step.pairs.length}</td>
                    <td className="plan-cost">
                      {step.pairs.length} × {step.toTier === 1 ? 'single' : `${step.toTier}-check`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <p className="plan-disclaimer note">
        Produces {formatUnits(plan.resultingUnits)} ◆ $BLKCHK before the 1% fee
        {finalTokenId !== null && <> · surviving token #{finalTokenId}</>}
      </p>
    </section>
  )
}
