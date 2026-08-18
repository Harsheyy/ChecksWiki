import { useState } from 'react'
import { useCheckSvgs } from '../data/useChecksData'
import { usePredictedCheck } from '../data/usePredictedCheck'
import { useAccelerator, type PredictedOutput } from '../data/useAccelerator'
import { CheckCard } from './CheckCard'
import { Tooltip } from './Tooltip'
import { formatEth } from '../data/format'
import type { AcquisitionPlan, Tier } from '../data/types'

/**
 * The plan, split into the two halves the composite-led layout needs: the
 * check the pool produces, shown large, and the shopping list underneath.
 *
 * They were one stacked panel. Leading with the artwork says what the pool is
 * FOR before it says what it costs, and it puts the deposit control beside the
 * hero instead of below sixty thumbnails.
 */

interface PlanProps {
  plan: AcquisitionPlan
  predicted: PredictedOutput | null
  executed?: boolean
}

/** The produced check, at size. */
export function PlanArt({ plan, predicted, executed = false }: PlanProps) {
  const single = plan.route === 'BuySingle'
  const boughtId = plan.items[0]?.tokenIds[0]
  const outputId = single ? boughtId : predicted?.tokenId ?? null

  const svgs = useCheckSvgs(single && boughtId !== undefined ? [boughtId] : [])
  // Simulated for a ladder — the surviving token's art today is a different
  // check from the single it becomes. Bought outright, it is already itself.
  const composed = usePredictedCheck(single ? [] : predicted?.steps ?? [], single ? null : outputId)
  const art = single ? svgs.get(boughtId) : composed.svg ?? undefined

  const tokens = plan.items.reduce((n, i) => n + i.tokenIds.length, 0)

  return (
    <figure className="plan-art">
      <div className="composite-frame plan-art-frame">
        {art ? (
          <span dangerouslySetInnerHTML={{ __html: art }} />
        ) : (
          <span className="check-card-empty" />
        )}
      </div>
      <figcaption className="plan-art-caption">
        <span className="plan-art-id">#{outputId ?? '—'}</span>
        <span className="plan-art-meta">
          single
          {!single && ` · ${predicted?.merges ?? 0} merges from ${tokens} checks`}
          {!single && (
            <Tooltip label="How the composition works">
              These {tokens} checks merge in pairs, tier by tier: two 80s make a 40, two 40s make
              a 20, and so on until one single check remains. The lower token id survives each
              pair, so #{outputId} is the one the pool ends up holding — and because the colours
              are a hash of both parents, this is exactly what it will look like.
            </Tooltip>
          )}
        </span>
        {!executed && !single && (
          <span className="note">
            Tracks the plan: if a listing is taken, the bag changes and so does this check.
          </span>
        )}
        {composed.unavailable && !single && (
          <span className="note note-warn">
            Can't render the result — a token in this bag has no stored artwork, and a partial
            simulation would show a check the pool will not produce.
          </span>
        )}
      </figcaption>
    </figure>
  )
}

/** Everything being bought, as a dense strip under the hero. */
export function PlanBag({ plan, executed = false }: PlanProps) {
  const { routeOptions, setRouteView, currentPool, priceByTokenId, sourceByTokenId } =
    useAccelerator()
  const [expanded, setExpanded] = useState(false)

  const tokenIds = plan.items.flatMap(i => i.tokenIds)
  const svgs = useCheckSvgs(tokenIds)
  const tierOf = (id: number): Tier => plan.items.find(i => i.tokenIds.includes(id))?.tier ?? 80

  // Cheapest first, matching how the optimiser reads its own basket. Sorting
  // by id would order the list by nothing anyone is deciding on.
  const sorted = [...tokenIds].sort(
    (a, b) => Number((priceByTokenId.get(a) ?? 0n) - (priceByTokenId.get(b) ?? 0n)),
  )
  const PREVIEW = 18
  const shown = expanded ? sorted : sorted.slice(0, PREVIEW)

  const canToggle =
    !executed &&
    currentPool?.state !== 'Active' &&
    routeOptions.single !== null &&
    routeOptions.ladder !== null

  const cheaper =
    routeOptions.single && routeOptions.ladder
      ? routeOptions.single.quoteWei <= routeOptions.ladder.quoteWei
        ? 'BuySingle'
        : 'CompositeLadder'
      : null

  return (
    <div className="plan-bag">
      <div className="plan-bag-head">
        <h3 className="plan-bag-title">
          {plan.route === 'BuySingle'
            ? executed ? 'Bought outright' : 'Buying outright'
            : executed ? 'Checks bought' : 'Checks to buy'}
        </h3>

        {canToggle && (
          <div className="route-toggle" role="group" aria-label="Acquisition route">
            {(['BuySingle', 'CompositeLadder'] as const).map(route => {
              const option = route === 'BuySingle' ? routeOptions.single : routeOptions.ladder
              return (
                <button
                  key={route}
                  type="button"
                  className="route-option"
                  aria-pressed={plan.route === route}
                  onClick={() => setRouteView(route)}
                >
                  {route === 'BuySingle' ? 'Buy one' : 'Compose one'}
                  <span className="route-option-cost">{formatEth(option!.quoteWei, 2)} Ξ</span>
                  {cheaper === route && <span className="route-option-flag">cheaper</span>}
                </button>
              )
            })}
          </div>
        )}

        <span className="plan-bag-total">
          {tokenIds.length} {tokenIds.length === 1 ? 'check' : 'checks'} ·{' '}
          {formatEth(plan.quoteWei)} Ξ
        </span>
      </div>

      {/* No strip for a single: the hero above IS that check, at size. A
        * lone 68px thumbnail of the same token reads as a mistake. */}
      {plan.route === 'BuySingle' ? null : (
      <ul className="check-grid check-grid--strip">
        {shown.map(tokenId => (
          <li key={tokenId}>
            <CheckCard
              tokenId={tokenId}
              tier={tierOf(tokenId)}
              svg={svgs.get(tokenId)}
              priceWei={priceByTokenId.get(tokenId)}
              source={sourceByTokenId.get(tokenId)}
            />
          </li>
        ))}
      </ul>
      )}

      {sorted.length > PREVIEW && (
        <button
          type="button"
          className="btn buys-expand"
          aria-expanded={expanded}
          onClick={() => setExpanded(e => !e)}
        >
          {expanded ? 'Show fewer' : `Show all ${sorted.length} checks`}
        </button>
      )}
    </div>
  )
}
