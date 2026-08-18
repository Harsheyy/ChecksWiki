import { useState } from 'react'
import { useAccelerator } from '../data/useAccelerator'
import { formatEth, formatUnits } from '../data/format'

/**
 * Money you already own and have not taken.
 *
 * This used to live only on /me, which meant the one screen that lists closed
 * pools never mentioned that two of them still owed you something. A claim is
 * pull-based — the contract holds it until asked — so an unclaimed balance can
 * sit there indefinitely with nothing on screen to say so.
 */
export function UnclaimedBanner() {
  const { myPositions, poolById, claim, isConnected } = useAccelerator()
  const [pendingPoolId, setPendingPoolId] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  const claimable = myPositions.filter(p => p.claimable)
  if (!isConnected || claimable.length === 0) return null

  const totalEth = claimable.reduce((sum, p) => sum + p.claimableEthWei, 0n)
  const totalUnits = claimable.reduce((sum, p) => sum + p.unitsWei, 0n)

  async function onClaim(poolId: number) {
    setError(null)
    setPendingPoolId(poolId)
    try {
      await claim(poolId)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Claim failed')
    } finally {
      setPendingPoolId(null)
    }
  }

  return (
    <section className="panel unclaimed">
      <div className="panel-head">
        <h2>You have unclaimed funds</h2>
        <span className="note">
          {claimable.length} {claimable.length === 1 ? 'pool' : 'pools'}
        </span>
      </div>

      <p className="unclaimed-total">
        {formatEth(totalEth)} ETH
        {totalUnits > 0n && <> · {formatUnits(totalUnits)} $BLKCHK</>}
      </p>

      <ul className="unclaimed-list">
        {claimable.map(position => {
          const pool = poolById(position.poolId)!
          const refund = pool.state === 'Refunding'
          return (
            <li key={position.poolId} className="unclaimed-row">
              <span className="unclaimed-pool">Pool #{pool.id}</span>
              <span className="unclaimed-amount">
                {formatEth(position.claimableEthWei, 4)} ETH
                {position.unitsWei > 0n && ` · ${formatUnits(position.unitsWei)} $BLKCHK`}
              </span>
              <span className="note">{refund ? 'refund' : 'your share'}</span>
              <button
                type="button"
                className="btn btn-primary"
                disabled={pendingPoolId === position.poolId}
                onClick={() => { void onClaim(position.poolId) }}
              >
                {pendingPoolId === position.poolId ? 'Claiming…' : 'Claim'}
              </button>
            </li>
          )
        })}
      </ul>

      {error && <p className="note note-warn">{error}</p>}
    </section>
  )
}
