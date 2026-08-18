import { CHECKS_FOR_BLACK_CHECK, useBlackCheckStatus } from '../data/useChecksData'
import { useAccelerator } from '../data/useAccelerator'
import { formatUnits } from '../data/format'

/**
 * The thing everything else is in service of, at the top of the page.
 *
 * A Black Check exists when 64 single checks have been burned into one. That
 * is the number worth leading with — every pool below moves it by one, and
 * without it the page is a funding widget with no stated purpose.
 *
 * These figures are real: they come from what the Black Check contract
 * actually holds on mainnet, not from the mock.
 */
export function BlackCheckStatus() {
  const { checksHeld, mintedWei, loading } = useBlackCheckStatus()
  const { myPositions, pools } = useAccelerator()

  const pct = (checksHeld / CHECKS_FOR_BLACK_CHECK) * 100
  const depositors = new Set(pools.flatMap(p => p.holders.map(h => h.address))).size

  return (
    <section className="panel dash-hero">
      <div className="panel-head">
        <h2>The Black Check</h2>
        <span className="note">
          {loading ? 'reading the contract…' : `${CHECKS_FOR_BLACK_CHECK - checksHeld} to go`}
        </span>
      </div>

      <div className="dash-stats">
        <div className="stat">
          <span className="stat-value">{loading ? '—' : checksHeld}</span>
          <span className="stat-label">single checks in the contract</span>
        </div>
        <div className="stat">
          <span className="stat-value">{loading ? '—' : formatUnits(mintedWei, 6)}</span>
          <span className="stat-label">◆ $BLKCHK minted</span>
        </div>
        <div className="stat">
          <span className="stat-value">{depositors}</span>
          <span className="stat-label">
            depositors across all pools{myPositions.length > 0 && ' · you'}
          </span>
        </div>
      </div>

      <div className="progress-track dash-track">
        <div className="progress-fill" style={{ width: `${Math.min(pct, 100)}%` }} />
      </div>
      <p className="note">
        {loading
          ? ' '
          : `${checksHeld} of ${CHECKS_FOR_BLACK_CHECK} single checks burned in. When the last one lands, the Black Check is created and $BLKCHK is fully minted — there is no more after that.`}
      </p>
    </section>
  )
}
