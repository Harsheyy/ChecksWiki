import { CHECKS_FOR_BLACK_CHECK, useBlackCheckStatus, useBlkchkStats } from '../data/useChecksData'
import { formatUnits } from '../data/format'
import { Tooltip } from './Tooltip'

/**
 * What the whole product is in service of.
 *
 * A Black Check exists once 64 single checks have been burned into one. That
 * is the number worth leading with — every pool below moves it by one, and
 * without it the page is a funding widget with no stated purpose.
 *
 * These figures are mainnet, not mock.
 */
export function BlackCheckStatus() {
  const { checksHeld, mintedWei, loading } = useBlackCheckStatus()
  const stats = useBlkchkStats()
  const pct = (checksHeld / CHECKS_FOR_BLACK_CHECK) * 100

  return (
    <section className="panel dash-hero">
      <header className="hero-head">
        <img src="/checks-icon.svg" alt="" className="hero-icon" width={40} height={40} />
        <h1 className="hero-title">Black Check Accelerator</h1>
        <p className="hero-tagline">
          Pool ETH, buy and compose single checks, and mint $BLKCHK.
        </p>
      </header>

      <div className="dash-stats">
        <div className="stat">
          <span className="stat-value">{loading ? '—' : `${checksHeld}/${CHECKS_FOR_BLACK_CHECK}`}</span>
          <span className="stat-label">single checks in the contract</span>
        </div>
        <div className="stat">
          <span className="stat-value">{loading ? '—' : formatUnits(mintedWei, 6)}</span>
          <span className="stat-label">
            <img src="/checks-icon.svg" alt="" className="unit-mark" width={12} height={12} />
            $BLKCHK minted
          </span>
        </div>
        <div className="stat">
          <span className="stat-value">
            {stats.loading ? '—' : stats.holders ?? '—'}
          </span>
          <span className="stat-label">
            $BLKCHK holders
            <Tooltip label="About the holder count">
              Counted from the token's full Transfer history — every address left holding a
              positive balance. Etherscan's own count is behind their paid API, and differs
              slightly from this one because a holder list depends on whether you filter
              contracts and dust.
            </Tooltip>
          </span>
        </div>
      </div>

      <div className="progress-track dash-track">
        <div
          className="progress-fill"
          style={{ transform: `scaleX(${Math.min(pct, 100) / 100})` }}
          role="progressbar"
          aria-valuenow={checksHeld}
          aria-valuemin={0}
          aria-valuemax={CHECKS_FOR_BLACK_CHECK}
          aria-label="Single checks collected toward the Black Check"
        />
      </div>
      <p className="note">
        {loading ? ' ' : `${CHECKS_FOR_BLACK_CHECK - checksHeld} single checks till the first black check.`}
      </p>
    </section>
  )
}
