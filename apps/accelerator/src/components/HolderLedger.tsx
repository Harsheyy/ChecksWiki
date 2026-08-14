import { useAccelerator } from '../data/useAccelerator'
import { claimableUnits, expectedUnits, ledgerTotals, ticketPriceWei } from '../data/math'
import { formatAddress, formatEth, formatUnits } from '../data/format'
import type { Pool } from '../data/types'

/**
 * Who is in the pool and for how much. Sorted by stake so the concentration is
 * visible — there is no per-address cap in v1, and hiding that would be a
 * disclosure failure rather than a design simplification.
 */
export function HolderLedger({ pool }: { pool: Pool }) {
  const { account } = useAccelerator()
  // A refunding pool never swept, so it minted nothing — same bucket as
  // Distributed for display purposes: claimableUnits already resolves to 0n
  // for any state other than Distributed, so "settled" pools show real
  // (possibly zero) units instead of a pro-rata "expected" figure they will
  // never receive.
  const settled = pool.state === 'Distributed' || pool.state === 'Refunding'
  const price = ticketPriceWei(pool)
  const totals = ledgerTotals(pool)
  const rows = [...pool.holders].sort((a, b) => b.tickets - a.tickets)

  if (rows.length === 0) {
    return (
      <section className="panel">
        <h2 className="screen-title">Holders</h2>
        <p className="note">No tickets sold yet. Be the first.</p>
      </section>
    )
  }

  return (
    <section className="panel">
      <h2 className="screen-title">Holders</h2>
      <div className="table-scroll">
        <table className="ledger">
          <thead>
            <tr>
              <th scope="col">Holder</th>
              <th scope="col" className="num">Tickets</th>
              <th scope="col" className="num">{settled ? '$BLKCHK' : 'Expected $BLKCHK'}</th>
              <th scope="col" className="num">ETH in</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(h => (
              <tr key={h.address} className={h.address === account ? 'is-you' : undefined}>
                <th scope="row">
                  {formatAddress(h.address, h.ens)}
                  {h.address === account && <span className="you-tag">you</span>}
                </th>
                <td className="num">{h.tickets}</td>
                <td className="num">
                  {formatUnits(settled ? claimableUnits(pool, h.tickets) : expectedUnits(pool, h.tickets))}
                </td>
                <td className="num">{formatEth(price * BigInt(h.tickets))} Ξ</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">{rows.length} holders</th>
              <td className="num">{totals.tickets}</td>
              <td className="num">{formatUnits(totals.units)}</td>
              <td className="num">{formatEth(totals.ethIn)} Ξ</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  )
}
