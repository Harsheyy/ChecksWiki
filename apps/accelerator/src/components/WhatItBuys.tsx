import { useCheckSvgs } from '../data/useChecksData'
import { usePredictedCheck } from '../data/usePredictedCheck'
import { CheckCard } from './CheckCard'
import { formatEth, formatUnits } from '../data/format'
import { useAccelerator, type PredictedOutput } from '../data/useAccelerator'
import type { AcquisitionPlan, Tier } from '../data/types'

interface WhatItBuysProps {
  plan: AcquisitionPlan
  predicted: PredictedOutput | null
  /** Per-token price, so each card can show what it cost. */
  priceByTokenId: Map<number, bigint>
  sourceByTokenId: Map<number, 'opensea' | 'tokenworks'>
  executed?: boolean
}

/**
 * The two shapes a pool can take, told as pictures rather than a table.
 *
 * Buying a single is one check: show it big, with its id and price. A sweep is
 * dozens of checks that become one: show the output on the left — the check
 * the pool will actually hold — and everything being bought on the right, so
 * the trade reads at a glance instead of needing arithmetic.
 */
export function WhatItBuys({
  plan,
  predicted,
  priceByTokenId,
  sourceByTokenId,
  executed = false,
}: WhatItBuysProps) {
  const { routeOptions, setRouteView, currentPool } = useAccelerator()

  /**
   * Both routes come from the same checkmath row, so this switches between two
   * real plans rather than showing an invented one. Production takes whichever
   * is cheaper; this is how the other one gets looked at.
   *
   * Hidden once a pool is funding: the plan people deposited against is not a
   * view setting.
   */
  const canToggle =
    !executed &&
    currentPool?.state !== 'Active' &&
    routeOptions.single !== null &&
    routeOptions.ladder !== null

  const cheaper =
    routeOptions.single && routeOptions.ladder
      ? routeOptions.single.quoteWei <= routeOptions.ladder.quoteWei ? 'BuySingle' : 'CompositeLadder'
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
  const tokenIds = plan.items.flatMap(i => i.tokenIds)
  const outputId = predicted?.tokenId ?? null
  const svgs = useCheckSvgs(outputId === null ? tokenIds : [...tokenIds, outputId])
  // The composed result, simulated through the same gene function the contract
  // uses — NOT the surviving token's art as it stands today, which is a
  // different check entirely.
  const composed = usePredictedCheck(predicted?.steps ?? [], outputId)

  const tierOf = (tokenId: number): Tier =>
    plan.items.find(i => i.tokenIds.includes(tokenId))?.tier ?? 80

  if (plan.route === 'BuySingle') {
    const tokenId = plan.items[0]?.tokenIds[0]
    return (
      <section className="panel">
        <div className="panel-head">
          <h2>{executed ? 'What it bought' : 'What it buys'}</h2>
          {toggle ?? <span className="note">One check, bought outright</span>}
        </div>
        <div className="buys-single">
          <CheckCard
            tokenId={tokenId}
            tier={1}
            svg={svgs.get(tokenId)}
            priceWei={plan.quoteWei}
            source={sourceByTokenId.get(tokenId)}
            size="lg"
          />
          <div className="buys-single-body">
            <p className="note">
              A single check is already what the Black Check contract wants, so there is nothing
              to compose — the pool buys it and deposits it.
            </p>
            <dl className="rowset">
              <div className="row"><dt>Cost</dt><dd>{formatEth(plan.quoteWei)} Ξ</dd></div>
              <div className="row">
                <dt>Mints</dt>
                <dd>{formatUnits(plan.resultingUnits)} ◆ $BLKCHK</dd>
              </div>
            </dl>
          </div>
        </div>
      </section>
    )
  }

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>{executed ? 'What it bought' : 'What it buys'}</h2>
        {toggle ?? (
          <span className="note">
            {tokenIds.length} checks · {predicted?.merges ?? 0} merges · {formatEth(plan.quoteWei)} Ξ
          </span>
        )}
      </div>

      <div className="buys-grid">
        <div className="buys-output">
          <span className="buys-output-label">
            {executed ? 'It produced' : 'It becomes'}
          </span>
          {outputId !== null && (
            <CheckCard
              tokenId={outputId}
              tier={1}
              svg={composed.svg ?? undefined}
              size="lg"
            />
          )}
          {composed.unavailable && (
            <p className="note note-warn">
              Can't render the result: one of the tokens in this bag has no stored artwork, and
              a partial simulation would show a check the pool will not produce.
            </p>
          )}
          <p className="note">
            The lowest id in the bag survives every merge, so the pool knows which check it ends
            up holding before it spends anything.
          </p>
          {!executed && (
            <p className="note">
              Tracks the plan: if a listing is taken, the bag changes and so does this check.
            </p>
          )}
        </div>

        <div className="buys-bag">
          <div className="buys-bag-head">
            <span className="buys-output-label">
              {executed ? 'From these' : 'By buying these'}
            </span>
            <span className="note">{formatEth(plan.quoteWei)} Ξ total</span>
          </div>
          <div className="check-grid">
            {tokenIds.map(tokenId => (
              <CheckCard
                key={tokenId}
                tokenId={tokenId}
                tier={tierOf(tokenId)}
                svg={svgs.get(tokenId)}
                priceWei={priceByTokenId.get(tokenId)}
                source={sourceByTokenId.get(tokenId)}
              />
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}
