import { useState } from 'react'
import { useCheckSvgs } from '../data/useChecksData'
import { usePredictedCheck } from '../data/usePredictedCheck'
import { useAccelerator, type PredictedOutput } from '../data/useAccelerator'
import { CheckCard } from './CheckCard'
import { Tooltip } from './Tooltip'
import { formatEth, formatUnits } from '../data/format'
import type { AcquisitionPlan, Tier } from '../data/types'

interface WhatItBuysProps {
  plan: AcquisitionPlan
  predicted: PredictedOutput | null
  priceByTokenId: Map<number, bigint>
  sourceByTokenId: Map<number, 'opensea' | 'tokenworks'>
  executed?: boolean
}

/**
 * The two shapes a pool can take, told as pictures rather than a table.
 *
 * Buying a single is one check. A sweep is dozens that become one: the final
 * composite on the left, the shopping list on the right, collapsible because
 * sixty cards is a lot of page between the plan and the ledger.
 */
export function WhatItBuys({
  plan,
  predicted,
  priceByTokenId,
  sourceByTokenId,
  executed = false,
}: WhatItBuysProps) {
  const { routeOptions, setRouteView, currentPool } = useAccelerator()
  const [expanded, setExpanded] = useState(false)

  const tokenIds = plan.items.flatMap(i => i.tokenIds)
  const outputId = predicted?.tokenId ?? null
  const svgs = useCheckSvgs(outputId === null ? tokenIds : [...tokenIds, outputId])
  // The composed result, simulated through the same gene function the contract
  // uses — NOT the surviving token's art as it stands today, which is a
  // different check entirely.
  const composed = usePredictedCheck(predicted?.steps ?? [], outputId)

  const tierOf = (tokenId: number): Tier =>
    plan.items.find(i => i.tokenIds.includes(tokenId))?.tier ?? 80

  // Cheapest first, matching how the optimiser reads its own basket. Sorting
  // by id would order the list by nothing anyone is deciding on.
  const sorted = [...tokenIds].sort(
    (a, b) => Number((priceByTokenId.get(a) ?? 0n) - (priceByTokenId.get(b) ?? 0n)),
  )
  const PREVIEW = 12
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

  const toggle = canToggle ? (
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
  ) : null

  if (plan.route === 'BuySingle') {
    const tokenId = plan.items[0]?.tokenIds[0]
    return (
      <div className="buys">
        <div className="buys-head">
          <h3 className="buys-title">
            {executed ? 'Check purchased' : 'Current check to purchase'}
          </h3>
          {toggle}
        </div>
        <div className="buys-single">
          {/* Framed like the composite, and WITHOUT a price on the card: the
            * cost is in the rowset beside it, and printing it twice invites
            * the reader to wonder which one is authoritative. */}
          <div>
            <div className="composite-frame">
              {svgs.get(tokenId)
                ? <span dangerouslySetInnerHTML={{ __html: svgs.get(tokenId)! }} />
                : <span className="check-card-empty" />}
            </div>
            <p className="composite-id">
              #{tokenId} · single
              {sourceByTokenId.get(tokenId) === 'tokenworks' && ' · Token Works'}
            </p>
          </div>
          <dl className="rowset">
            <div className="row"><dt>Cost</dt><dd>{formatEth(plan.quoteWei)} Ξ</dd></div>
            <div className="row">
              <dt>Mints</dt>
              <dd>{formatUnits(plan.resultingUnits)} ◆ $BLKCHK</dd>
            </div>
          </dl>
        </div>
      </div>
    )
  }

  return (
    <div className="buys">
      <div className="buys-head">
        <h3 className="buys-title">{executed ? 'What it bought' : 'What it buys'}</h3>
        {toggle}
      </div>

      <div className="buys-grid">
        <div className="buys-output">
          <span className="buys-output-label">
            Final composite
            <Tooltip label="How the composition works">
              These {tokenIds.length} checks merge in pairs, tier by tier: two 80s make a 40, two
              40s make a 20, and so on until one single check remains. The lower token id survives
              each pair, so #{outputId} is the one the pool ends up holding — and because the
              colours are a hash of both parents, this is exactly what it will look like.
            </Tooltip>
          </span>
          {outputId !== null && (
            <div className="composite-frame">
              {composed.svg ? (
                <span dangerouslySetInnerHTML={{ __html: composed.svg }} />
              ) : (
                <span className="check-card-empty" />
              )}
            </div>
          )}
          <p className="composite-id">
            #{outputId} · single · {predicted?.merges ?? 0} merges
          </p>
          {composed.unavailable && (
            <p className="note note-warn">
              Can't render the result: a token in this bag has no stored artwork, and a partial
              simulation would show a check the pool will not produce.
            </p>
          )}
        </div>

        <div className="buys-bag">
          <div className="buys-bag-head">
            <span className="buys-output-label">Checks to buy</span>
            <span className="note">
              {tokenIds.length} checks · {formatEth(plan.quoteWei)} Ξ
            </span>
          </div>

          <ul className="check-grid">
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

          {sorted.length > PREVIEW && (
            <button
              type="button"
              className="btn buys-expand"
              aria-expanded={expanded}
              onClick={() => setExpanded(e => !e)}
            >
              {expanded
                ? 'Show fewer'
                : `Show all ${sorted.length} checks`}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
