import { EIGHTY_COLORS } from '@checks-wiki/shared/checksArt'
import type { PredictedOutput as Predicted } from '../data/useAccelerator'

/**
 * The check this pool will actually produce.
 *
 * Nobody votes on this and nobody picks it. The composite ladder is fully
 * determined by the bag — lowest token id survives every pairing — and the
 * gene function is keccak(keeper.seed, burner.seed) with no block data, so the
 * exact output is computable before a single token is bought.
 *
 * It tracks the plan, which is the part worth saying out loud: a sniped
 * listing changes the bag, and a different bag is a different check.
 */
export function PredictedOutput({
  predicted,
  settled = false,
}: {
  predicted: Predicted
  settled?: boolean
}) {
  const color = EIGHTY_COLORS[predicted.colorIndex % EIGHTY_COLORS.length]

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>{settled ? 'What it produced' : 'What it will produce'}</h2>
        <span className="note">#{predicted.tokenId}</span>
      </div>

      <div className="predicted">
        <span
          className="predicted-swatch"
          style={{ background: `#${color}` }}
          aria-hidden="true"
        />
        <div className="predicted-body">
          <p className="predicted-token">Check #{predicted.tokenId}</p>
          <p className="note">
            The lowest token id in the bag survives every merge, so the pool knows which check
            it ends up holding before it spends anything.
          </p>
          {!settled && (
            <p className="note">
              This tracks the current plan. If a listing is taken, the bag changes — and a
              different bag produces a different check.
            </p>
          )}
        </div>
      </div>
    </section>
  )
}
