import { useState } from 'react'
import { Link } from 'react-router'
import { useAccelerator } from '../data/useAccelerator'
import { formatEth, formatUnits } from '../data/format'

/**
 * Every pool this wallet has a position in.
 *
 * Titled "Your pools" because that is what the control that reaches it says.
 * A screen whose name changes on the way to it reads as a different screen.
 */
export function Me() {
  const { myPositions, poolById, claim, isConnected, connect } = useAccelerator()
  const [error, setError] = useState<string | null>(null)
  const [errorPoolId, setErrorPoolId] = useState<number | null>(null)
  const [pendingPoolId, setPendingPoolId] = useState<number | null>(null)

  if (!isConnected) {
    return (
      <section className="panel">
        <h1 className="screen-title">Your pools</h1>
        <p className="note">
          This page is your positions, so it needs to know which wallet you are.
        </p>
        <button
          className="btn btn-primary position-claim"
          onClick={() => { connect().catch((e: Error) => setError(e.message)) }}
        >
          Connect wallet
        </button>
        {error && <p className="note note-warn">{error}</p>}
      </section>
    )
  }

  if (myPositions.length === 0) {
    return (
      <section className="panel">
        <h1 className="screen-title">Your pools</h1>
        <p className="note">
          You have not joined a pool yet. <Link to="/">See the open pool →</Link>
        </p>
      </section>
    )
  }

  const lifetime = myPositions.reduce(
    (acc, p) => {
      const pool = poolById(p.poolId)!
      return {
        units: acc.units + (pool.state === 'Distributed' ? p.unitsWei : 0n),
        // claimedEthWei, not claimableEthWei: the latter is zero once claimed,
        // because the contract has nothing further to pay out.
        refunded: acc.refunded + p.claimedEthWei,
        pools: acc.pools + 1,
      }
    },
    { units: 0n, refunded: 0n, pools: 0 },
  )

  async function onClaim(poolId: number) {
    setError(null)
    setErrorPoolId(null)
    setPendingPoolId(poolId)
    try {
      await claim(poolId)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Claim failed')
      setErrorPoolId(poolId)
    } finally {
      setPendingPoolId(null)
    }
  }

  return (
    <>
      <h1 className="screen-title">Your pools</h1>

      <section className="panel">
        <dl className="rowset">
          <div className="row"><dt>Pools joined</dt><dd>{lifetime.pools}</dd></div>
          <div className="row"><dt>$BLKCHK earned</dt><dd>{formatUnits(lifetime.units)} $BLKCHK</dd></div>
          <div className="row"><dt>ETH refunded</dt><dd>{formatEth(lifetime.refunded, 2)} ETH</dd></div>
        </dl>
      </section>

      {myPositions.map(pos => {
        const pool = poolById(pos.poolId)!
        return (
          <section className="panel position" key={pos.poolId}>
            <div className="panel-head">
              <h2 className="screen-title">
                <Link to={pool.closedAt ? `/history/${pool.id}` : '/'}>Pool #{pool.id}</Link>
                {' · '}{pool.state.toUpperCase()}
              </h2>
              <span className="value">{formatEth(pos.depositedWei, 2)} ETH in</span>
            </div>

            <dl className="rowset">
              <div className="row"><dt>Deposited</dt><dd>{formatEth(pos.depositedWei, 2)} ETH</dd></div>
              {pool.state !== 'Refunding' && (
                <div className="row">
                  <dt>{pool.state === 'Distributed' ? '$BLKCHK (net of fee)' : 'Projected $BLKCHK'}</dt>
                  <dd>{formatUnits(pos.unitsWei)} $BLKCHK</dd>
                </div>
              )}
              {pos.claimableEthWei > 0n && (
                <div className="row">
                  <dt>{pool.state === 'Refunding' ? 'Refund due' : 'ETH refund due'}</dt>
                  <dd>{formatEth(pos.claimableEthWei, 2)} ETH</dd>
                </div>
              )}
              {pos.claimedEthWei > 0n && (
                <div className="row">
                  <dt>ETH refunded</dt>
                  <dd>{formatEth(pos.claimedEthWei, 2)} ETH</dd>
                </div>
              )}
            </dl>

            {pool.state === 'Refunding' && (
              <p className="note">This pool never swept, so nothing was minted.</p>
            )}

            {pos.claimable && (
              <button
                className="btn btn-primary position-claim"
                onClick={() => { void onClaim(pool.id) }}
                disabled={pendingPoolId === pool.id}
              >
                {pendingPoolId === pool.id
                  ? 'Claiming…'
                  : pool.state === 'Refunding'
                    ? 'Claim refund'
                    : 'Claim $BLKCHK and refund'}
              </button>
            )}
            {pendingPoolId === null && error && errorPoolId === pool.id && (
              <p className="note note-warn">{error}</p>
            )}
            {pos.claimed && <p className="note">Claimed.</p>}
            {!pos.claimable && !pos.claimed && (
              <p className="note">
                {pool.state === 'Inactive' || pool.state === 'Active'
                  ? 'Claimable once the pool funds and sweeps, or refunds.'
                  : 'Claimable once the sweep settles.'}
              </p>
            )}
          </section>
        )
      })}

    </>
  )
}
