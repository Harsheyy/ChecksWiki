import { CHECKS_FOR_BLACK_CHECK, useBlackCheckStatus, useBlkchkStats } from '../data/useChecksData'
import { useAccelerator } from '../data/useAccelerator'
import { formatUnits } from '../data/format'
import { AcceleratorMark } from './AcceleratorMark'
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

  // The mark mirrors the pool below it: null while nothing is funding, else the
  // share of the target raised. Capped at 1 by the mark itself — an overfunded
  // pool fills the check, it does not overflow it.
  const { currentPool, requiredWei } = useAccelerator()
  const funding =
    currentPool?.state === 'Active' && requiredWei !== null && requiredWei > 0n
      ? Number((currentPool.totalDepositedWei * 10_000n) / requiredWei) / 10_000
      : null

  return (
    <section className="panel dash-hero">
      <div className="hero-row">
        <header className="hero-head">
          <h1 className="hero-title">
            <AcceleratorMark filled={funding} />
            Black Check Accelerator
          </h1>
          <p className="hero-tagline">
            Pool ETH, buy and compose single checks, and mint $BLKCHK.
          </p>
        </header>

        {/* Label-and-value rows rather than three big numerals: the same
          * treatment the landing page gives its facts, so the two headers read
          * as the same site. The numbers matter, but the sentence to their
          * left is what the page is about. */}
        <dl className="dash-stats">
          <div className="stat">
            <dt className="stat-label">CHECKS</dt>
            <dd className="stat-value">
              {loading ? '—' : `${checksHeld}/${CHECKS_FOR_BLACK_CHECK}`}
              <span className="stat-unit">in the contract</span>
            </dd>
          </div>
          <div className="stat">
            <dt className="stat-label">MINTED</dt>
            <dd className="stat-value">
              {loading ? '—' : formatUnits(mintedWei, 6)}
              <span className="stat-unit">$BLKCHK</span>
            </dd>
          </div>
          <div className="stat">
            <dt className="stat-label">HOLDERS</dt>
            <dd className="stat-value">
              {stats.loading ? '—' : stats.holders ?? '—'}
              <span className="stat-unit">
                addresses
                <Tooltip label="About the holder count">
                  Counted from the token's full Transfer history — every address left holding a
                  positive balance. Etherscan's own count is behind their paid API, and differs
                  slightly from this one because a holder list depends on whether you filter
                  contracts and dust.
                </Tooltip>
              </span>
            </dd>
          </div>
        </dl>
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
