import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { useAccelerator } from '../data/useAccelerator'
import { formatDate, formatEth, formatUnits } from '../data/format'
import { HoverTip } from '../components/Tooltip'
import type { Pool } from '../data/types'

const pct = (bps: number) => `${(bps / 100).toFixed(0)}%`

/**
 * Every pool that closed, and how close it got.
 *
 * "Raised 6.5 of 7.3" reads like a pool nobody wanted. The same pool at 89% of
 * its goal reads like one that lost to a moving market — which is what
 * actually happened. The peak column is the difference between those two
 * stories, and it is why the goal has to be sampled while a pool is live.
 *
 * The last column is what you are owed. Claims are pull-based, so a balance
 * sits in the contract until someone asks for it; putting it in the row means
 * the list of closed pools answers "is any of this mine?" without a second
 * screen.
 */
export function History() {
  const { pastPools, positionFor, account, claim, isConnected } = useAccelerator()
  const navigate = useNavigate()
  const [pendingPoolId, setPendingPoolId] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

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

  /** What this wallet can do about a given pool, if anything. */
  function claimCell(pool: Pool) {
    const position = positionFor(pool, account)
    // Only reached when connected; a wallet with no stake in this pool has
    // nothing to claim and nothing to say about it.
    if (!position) return <span className="claim-none">—</span>
    if (position.claimed) return <span className="claim-done">Claimed</span>

    const amounts = [
      `${formatEth(position.claimableEthWei, 2)} ETH`,
      ...(position.unitsWei > 0n ? [`${formatUnits(position.unitsWei)} $BLKCHK`] : []),
    ].join(' · ')

    // What the button is actually about to pay out. A refund and a share of a
    // mint are different things and read differently, so they are spelled out
    // rather than concatenated into one figure.
    const refunding = pool.state === 'Refunding'
    const detail = refunding ? (
      <>
        <b>{formatEth(position.claimableEthWei, 2)} ETH</b> — your deposit back in full. No fee is
        charged on a pool that never swept.
      </>
    ) : (
      <>
        <b>{formatUnits(position.unitsWei)} $BLKCHK</b> — your share of the mint, net of the 1%
        fee.
        {position.claimableEthWei > 0n && (
          <>
            {' '}
            Plus <b>{formatEth(position.claimableEthWei, 2)} ETH</b>, your share of what the pool
            did not spend.
          </>
        )}
      </>
    )

    return (
      <HoverTip content={detail}>
        <button
          type="button"
          className="btn btn-primary claim-btn"
          disabled={pendingPoolId === pool.id}
          aria-label={`Claim ${amounts} from pool #${pool.id}`}
          // The row navigates on click; claiming must not also open the pool.
          onClick={e => { e.stopPropagation(); void onClaim(pool.id) }}
        >
          {pendingPoolId === pool.id ? 'Claiming…' : 'Claim'}
        </button>
      </HoverTip>
    )
  }

  if (pastPools.length === 0) {
    return (
      <section className="panel">
        <h1 className="screen-title">History</h1>
        <p className="note">No pool has settled yet.</p>
      </section>
    )
  }

  return (
    <>
      <h1 className="screen-title">History · {pastPools.length} settled pools</h1>
      <section className="panel">
        <div className="table-scroll">
          <table className="ledger">
            <thead>
              <tr>
                <th scope="col">Pool</th>
                <th scope="col">Closed</th>
                <th scope="col" className="num">Goal at close</th>
                <th scope="col" className="num">Raised</th>
                <th scope="col" className="num">Peak</th>
                <th scope="col" className="num">$BLKCHK</th>
                <th scope="col" className="num">Holders</th>
                {/* The column only exists for a wallet that could hold a
                  * stake in these pools. Disconnected, it would be six dashes
                  * explaining nothing. */}
                {isConnected && <th scope="col" className="num">Yours</th>}
              </tr>
            </thead>
            <tbody>
              {pastPools.map(p => {
                const refunded = p.state === 'Refunding'
                return (
                  <tr
                    key={p.id}
                    className="row-selectable"
                    onClick={() => navigate(`/history/${p.id}`)}
                  >
                    <th scope="row">
                      {/* The anchor stays, so keyboard, middle-click and "copy
                        * link address" keep working; the row handler is a mouse
                        * convenience on top. An absolutely-positioned overlay
                        * would have been tidier, but a <tr> does not reliably
                        * establish a containing block for one. */}
                      <Link className="row-link" to={`/history/${p.id}`}>#{p.id}</Link>
                      {refunded && <span className="tag-refunded">refunded</span>}
                    </th>
                    <td>{p.closedAt ? formatDate(p.closedAt) : '—'}</td>
                    <td className="num">
                      {p.goalAtCloseWei === null ? '—' : `${formatEth(p.goalAtCloseWei)} ETH`}
                    </td>
                    <td className="num">{formatEth(p.totalDepositedWei)} ETH</td>
                    <td className="num">{p.peakFundingBps > 0 ? pct(p.peakFundingBps) : '—'}</td>
                    <td className="num">{refunded ? '—' : formatUnits(p.blkchkMinted)}</td>
                    <td className="num">{p.holders.length}</td>
                    {isConnected && <td className="num claim-cell">{claimCell(p)}</td>}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>

      {error && <p className="note note-warn">{error}</p>}

      <p className="note">
        A refunded pool owes every deposit back in full, withdrawn by each depositor. Its peak says how close it came before the
        target moved out of reach.
      </p>
    </>
  )
}
