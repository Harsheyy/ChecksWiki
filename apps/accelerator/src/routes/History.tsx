import { Link, useNavigate } from 'react-router'
import { useAccelerator } from '../data/useAccelerator'
import { UnclaimedBanner } from '../components/UnclaimedBanner'
import { formatDate, formatEth, formatUnits } from '../data/format'

const pct = (bps: number) => `${(bps / 100).toFixed(0)}%`

/**
 * Every pool that closed, and how close it got.
 *
 * "Raised 6.5 of 7.3" reads like a pool nobody wanted. The same pool at 89% of
 * its goal reads like one that lost to a moving market — which is what
 * actually happened. The peak column is the difference between those two
 * stories, and it is why the goal has to be sampled while a pool is live.
 */
export function History() {
  const { pastPools } = useAccelerator()
  const navigate = useNavigate()

  if (pastPools.length === 0) {
    return (
      <>
        <UnclaimedBanner />
        <section className="panel">
          <h1 className="screen-title">History</h1>
          <p className="note">No pool has settled yet.</p>
        </section>
      </>
    )
  }

  return (
    <>
      <h1 className="screen-title">History · {pastPools.length} settled pools</h1>
      {/* Above the table: an unclaimed balance is the one thing on this page
        * that needs acting on, and it was previously only visible on /me. */}
      <UnclaimedBanner />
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
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>

      <p className="note">
        A refunded pool returned every deposit in full. Its peak says how close it came before
        the target moved out of reach.
      </p>
    </>
  )
}
