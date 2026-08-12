import { Link } from 'react-router'
import { useAccelerator } from '../data/useAccelerator'
import { refundPerTicketWei, ticketPriceWei } from '../data/math'
import { formatDate, formatEth, formatUnits } from '../data/format'

export function History() {
  const { pastPools } = useAccelerator()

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
                <th scope="col">Route</th>
                <th scope="col" className="num">Spent / ceiling</th>
                <th scope="col" className="num">Refund / ticket</th>
                <th scope="col" className="num">$BLKCHK</th>
                <th scope="col" className="num">Holders</th>
              </tr>
            </thead>
            <tbody>
              {pastPools.map(p => {
                const refunded = p.state === 'Refunding'
                return (
                  <tr key={p.id}>
                    <th scope="row">
                      <Link to={`/history/${p.id}`}>#{p.id}</Link>
                      {refunded && <span className="tag-refunded">refunded</span>}
                    </th>
                    <td>{p.closedAt ? formatDate(p.closedAt) : '—'}</td>
                    <td>{p.plan.route === 'BuySingle' ? 'single' : 'composite'}</td>
                    <td className="num">
                      {refunded ? '—' : `${formatEth(p.ethSpentWei)} / ${formatEth(p.maxCostWei)} Ξ`}
                    </td>
                    <td className="num">
                      {refunded
                        ? `${formatEth(ticketPriceWei(p), 4)} Ξ`
                        : `${formatEth(refundPerTicketWei(p), 4)} Ξ`}
                    </td>
                    <td className="num">{formatUnits(p.blkchkMinted)}</td>
                    <td className="num">{p.holders.length}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>
    </>
  )
}
