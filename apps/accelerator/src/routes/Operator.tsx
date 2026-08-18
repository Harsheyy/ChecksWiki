import { Link } from 'react-router'
import { useAccelerator } from '../data/useAccelerator'
import { formatCountdown, formatEth, formatUnits } from '../data/format'

/**
 * Diagnostics, not controls.
 *
 * This screen used to create pools and execute sweeps. Neither action exists
 * any more: a pool activates on its first deposit and sweeps itself when it can
 * afford its plan, and expiry is permissionless. There is no privileged role
 * left to give a screen to.
 *
 * What remains is worth keeping — the derived numbers that are otherwise spread
 * across the UI, on one page, for anyone debugging why a pool is or is not
 * moving. It is deliberately read-only: if a button ever appears here, the
 * no-operator property has been lost somewhere upstream.
 */
export function Operator() {
  const {
    currentPool, plan, predicted, fundingStatus, blocked, requiredWei, minDepositWei,
    fundingBps, windowEndsAt, now, headroomWei, poolsRemaining,
  } = useAccelerator()

  return (
    <>
      <h1 className="screen-title">Diagnostics</h1>

      <section className="panel">
        <p className="note">
          Read-only. There is no operator: pools activate on their first deposit, sweep
          themselves once funded, and can be expired by anyone.
        </p>
      </section>

      <section className="panel">
        <div className="panel-head"><h2>Current pool</h2></div>
        {!currentPool ? (
          <p className="note">No pool is open.</p>
        ) : (
          <dl className="rowset">
            <div className="row"><dt>Pool</dt><dd>#{currentPool.id}</dd></div>
            <div className="row"><dt>State</dt><dd>{currentPool.state}</dd></div>
            <div className="row">
              <dt>Funding status</dt>
              <dd>{fundingStatus ?? '—'}{blocked && ' (sweep deferred)'}</dd>
            </div>
            <div className="row"><dt>Raised</dt><dd>{formatEth(currentPool.totalDepositedWei)} ETH</dd></div>
            <div className="row"><dt>Target</dt><dd>{requiredWei === null ? '—' : `${formatEth(requiredWei)} ETH`}</dd></div>
            <div className="row"><dt>Progress</dt><dd>{(fundingBps / 100).toFixed(2)}%</dd></div>
            <div className="row"><dt>Peak</dt><dd>{(currentPool.peakFundingBps / 100).toFixed(0)}%</dd></div>
            <div className="row">
              <dt>Window ends</dt>
              <dd>{windowEndsAt === null ? 'not started' : formatCountdown(windowEndsAt - now)}</dd>
            </div>
            <div className="row"><dt>Holders</dt><dd>{currentPool.holders.length}</dd></div>
            <div className="row">
              <dt>Minimum first deposit</dt>
              <dd>{minDepositWei === null ? '—' : `${formatEth(minDepositWei, 4)} ETH`}</dd>
            </div>
          </dl>
        )}
      </section>

      <section className="panel">
        <div className="panel-head"><h2>Live quote</h2></div>
        {!plan ? (
          <p className="note note-warn">
            No plan: not enough is listed to compose a single check right now.
          </p>
        ) : (
          <dl className="rowset">
            <div className="row"><dt>Route</dt><dd>{plan.route}</dd></div>
            <div className="row"><dt>Quote</dt><dd>{formatEth(plan.quoteWei)} ETH</dd></div>
            <div className="row"><dt>Buffer</dt><dd>{plan.bufferBps / 100}%</dd></div>
            <div className="row">
              <dt>Tokens</dt>
              <dd>{plan.items.reduce((n, i) => n + i.tokenIds.length, 0)}</dd>
            </div>
            <div className="row"><dt>Merges</dt><dd>{predicted?.merges ?? 0}</dd></div>
            <div className="row"><dt>Predicted output</dt><dd>#{predicted?.tokenId ?? '—'}</dd></div>
          </dl>
        )}
      </section>

      <section className="panel">
        <div className="panel-head"><h2>Supply</h2></div>
        <dl className="rowset">
          <div className="row"><dt>Unminted $BLKCHK</dt><dd>{formatUnits(headroomWei)} $BLKCHK</dd></div>
          <div className="row"><dt>Pools remaining, ever</dt><dd>{poolsRemaining}</dd></div>
        </dl>
      </section>

      <p className="note supply-line"><Link to="/">← Live pool</Link></p>
    </>
  )
}
