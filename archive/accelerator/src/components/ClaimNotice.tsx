import { Link } from 'react-router'
import { useAccelerator } from '../data/useAccelerator'
import { formatEth, formatUnits } from '../data/format'

/**
 * What you are still owed by pools that have already closed.
 *
 * Settling a pool does not pay anyone: `expire()` and `execute()` only close
 * it, and every position is then withdrawn by the person who holds it —
 * pull-based, because a push loop over every holder can be griefed by one
 * recipient whose fallback reverts. The consequence is that money can sit
 * unclaimed indefinitely, on a page that otherwise only ever talks about the
 * pool that is open right now. This is the one line that says so.
 *
 * Shown only when there is something to collect, so it never becomes a banner
 * people learn to skip.
 */
export function ClaimNotice() {
  const { myPositions, poolById } = useAccelerator()

  const outstanding = myPositions.filter(p => p.claimable)
  if (outstanding.length === 0) return null

  const ethWei = outstanding.reduce((sum, p) => sum + p.claimableEthWei, 0n)
  const unitsWei = outstanding.reduce(
    (sum, p) => sum + (poolById(p.poolId)?.state === 'Distributed' ? p.unitsWei : 0n),
    0n,
  )

  // Both halves, or whichever one exists: a refunding pool mints nothing, and
  // a fully-spent distributed pool leaves no surplus.
  const parts = [
    ethWei > 0n ? `${formatEth(ethWei, 3)} ETH` : null,
    unitsWei > 0n ? `${formatUnits(unitsWei)} $BLKCHK` : null,
  ].filter(Boolean)

  return (
    <div className="claim-notice">
      <span>
        <b>{parts.join(' and ')}</b> waiting in{' '}
        {outstanding.length === 1 ? 'a settled pool' : `${outstanding.length} settled pools`}.
        Closing a pool does not pay it out — you withdraw it yourself.
      </span>
      <Link className="btn btn-primary claim-notice-cta" to="/history">
        Claim it
      </Link>
    </div>
  )
}
