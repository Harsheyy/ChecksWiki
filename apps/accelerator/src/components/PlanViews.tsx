import { useState } from 'react'
import { useCheckSvgs } from '../data/useChecksData'
import { usePredictedCheck } from '../data/usePredictedCheck'
import { useAccelerator, type PredictedOutput } from '../data/useAccelerator'
import { CheckCard } from './CheckCard'
import { Tooltip } from './Tooltip'
import { formatEth } from '../data/format'
import { isChainMode } from '../data/chain'
import type { AcquisitionPlan } from '../data/types'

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


/**
 * Switch between the two real routes from the same checkmath row.
 *
 * Rendered by the mock bar above the card rather than inside it. It is a
 * control over what the card is showing, not part of what the card says, and
 * putting it in the caption made it read as something the pool itself decides.
 */
export function RouteToggle({ activeRoute }: { activeRoute: AcquisitionPlan['route'] }) {
  const { routeOptions, setRouteView, currentPool } = useAccelerator()

  // On chain the plan a funding pool is showing is the plan people deposited
  // against, so it is not a view setting. In the mock it is exactly that —
  // the whole point is to look at both — so it stays available.
  const lockedByFunding = isChainMode() && currentPool?.state === 'Active'
  const canToggle =
    !lockedByFunding && routeOptions.single !== null && routeOptions.ladder !== null
  if (!canToggle) return null

  const cheaper =
    routeOptions.single!.quoteWei <= routeOptions.ladder!.quoteWei ? 'BuySingle' : 'CompositeLadder'

  return (
    <div className="route-toggle" role="group" aria-label="Acquisition route">
      {(['BuySingle', 'CompositeLadder'] as const).map(route => {
        const option = route === 'BuySingle' ? routeOptions.single : routeOptions.ladder
        return (
          <button
            key={route}
            type="button"
            className="route-option"
            aria-pressed={activeRoute === route}
            onClick={() => setRouteView(route)}
          >
            {route === 'BuySingle' ? 'Buy one' : 'Compose one'}
            <span className="route-option-cost">{formatEth(option!.quoteWei, 2)} ETH</span>
            {cheaper === route && <span className="route-option-flag">cheaper</span>}
          </button>
        )
      })}
    </div>
  )
}

/** The produced check, at size. */
export function PlanArt({ plan, predicted, executed = false }: PlanProps) {
  const single = plan.route === 'BuySingle'
  const boughtId = plan.items[0]?.tokenIds[0]
  const outputId = single ? boughtId : predicted?.tokenId ?? null

  /**
   * Where the artwork comes from depends on whether this already happened.
   *
   * For a live plan the ladder is simulated: the surviving token is a 40-check
   * today and renders as one, but the pool will turn it into a single.
   *
   * For a settled pool it is read from the chain instead. The merges are done,
   * so that token IS the single now — and simulating would be worse than
   * redundant, because half the bag was burned and its structs may no longer
   * be there to simulate from.
   */
  const stored = single || executed
  const svgs = useCheckSvgs(stored && outputId !== null ? [outputId] : [])
  const composed = usePredictedCheck(stored ? [] : predicted?.steps ?? [], stored ? null : outputId)
  const art = stored ? (outputId === null ? undefined : svgs.get(outputId)) : composed.svg ?? undefined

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
          {/* Settled pools say how it was acquired rather than listing what it
            * was made from: half of those tokens no longer exist. */}
          {executed && (single ? ' · bought outright' : ` · composed from ${tokens} checks`)}
          {!executed && !single && ` · ${predicted?.merges ?? 0} merges from ${tokens} checks`}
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
            The final check is composed from what the market lists right now — a new listing,
            or one taken before the sweep, produces a different check.
          </span>
        )}
        {composed.unavailable && !stored && (
          <span className="note note-warn">
            Can't render the result — a token in this bag has no stored artwork, and a partial
            simulation would show a check the pool will not produce.
          </span>
        )}
      </figcaption>
    </figure>
  )
}

/**
 * Everything being bought, as a dense strip under the hero.
 *
 * Renders nothing at all for a single purchase: the hero above is that check
 * at full size, and a section header over one thumbnail of the same token is
 * noise.
 */
export function PlanBag({ plan, executed = false }: PlanProps) {
  const { priceByTokenId, sourceByTokenId } = useAccelerator()
  const [expanded, setExpanded] = useState(false)

  const tokenIds = plan.items.flatMap(i => i.tokenIds)
  const svgs = useCheckSvgs(tokenIds)

  // Cheapest first, matching how the optimiser reads its own basket. Sorting
  // by id would order the list by nothing anyone is deciding on.
  const sorted = [...tokenIds].sort(
    (a, b) => Number((priceByTokenId.get(a) ?? 0n) - (priceByTokenId.get(b) ?? 0n)),
  )
  const PREVIEW = 18
  const shown = expanded ? sorted : sorted.slice(0, PREVIEW)

  if (plan.route === 'BuySingle') return null

  return (
    <div className="plan-bag">
      <div className="plan-bag-head">
        <h3 className="plan-bag-title">{executed ? 'Checks bought' : 'Checks to buy'}</h3>
        <span className="plan-bag-total">
          {tokenIds.length} checks · {formatEth(plan.quoteWei)} ETH
        </span>
      </div>

      <ul className="check-grid check-grid--strip">
        {shown.map(tokenId => (
          <li key={tokenId}>
            <CheckCard
              tokenId={tokenId}
              svg={svgs.get(tokenId)}
              priceWei={priceByTokenId.get(tokenId)}
              source={sourceByTokenId.get(tokenId)}
            />
          </li>
        ))}
      </ul>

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
