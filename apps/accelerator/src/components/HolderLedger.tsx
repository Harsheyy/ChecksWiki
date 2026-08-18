import { claimableUnits, expectedUnits, ledgerTotals, sharePpm } from '../data/math'
import { formatAddress, formatEth, formatUnits } from '../data/format'
import type { AcquisitionPlan, Pool } from '../data/types'

const pct = (ppm: number) => `${(ppm / 10_000).toFixed(2)}%`

/**
 * Who is in, for how much, and what they get.
 *
 * Shares are wei contributed rather than ticket counts, so the percentage is
 * the honest denominator and the fee is shown as its own line — a projection
 * that quietly omits a 1% haircut and then pays out 1% less reads as a bug.
 */
export function HolderLedger({
  pool,
  plan,
  account,
}: {
  pool: Pool
  plan: AcquisitionPlan | null
  account: string | null
}) {
  const settled = pool.state === 'Distributed' || pool.state === 'Refunding'
  const totals = ledgerTotals(pool, plan)

  if (pool.holders.length === 0) {
    return (
      <section className="panel">
        <div className="panel-head"><h2>Depositors</h2></div>
        <p className="note">No deposits yet. The first one starts the clock.</p>
      </section>
    )
  }

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Depositors</h2>
        <span className="note">
          {pool.holders.length} {pool.holders.length === 1 ? 'position' : 'positions'} ·{' '}
          {formatEth(totals.depositedWei)} ETH in
        </span>
      </div>

      <div className="table-scroll">
        <table className="ledger ledger--roomy">
          <thead>
            <tr>
              <th>Wallet</th>
              <th className="num">Deposited</th>
              <th className="num">Share</th>
              <th className="num">{settled ? '$BLKCHK' : 'Projected $BLKCHK'}</th>
            </tr>
          </thead>
          <tbody>
            {pool.holders.map(h => (
              <tr key={h.address}>
                <td>
                  {formatAddress(h.address, h.ens)}
                  {h.address === account && <span className="you-tag">you</span>}
                </td>
                <td className="num">{formatEth(h.depositedWei)} ETH</td>
                <td className="num">{pct(sharePpm(pool, h.depositedWei))}</td>
                <td className="num">
                  {formatUnits(
                    pool.state === 'Distributed'
                      ? claimableUnits(pool, h.depositedWei)
                      : pool.state === 'Refunding'
                        ? 0n
                        : plan
                          ? expectedUnits(pool, plan, h.depositedWei)
                          : 0n,
                  )}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td>Total</td>
              <td className="num">{formatEth(totals.depositedWei)} ETH</td>
              <td className="num">{pct(totals.sharePpm)}</td>
              <td className="num">{formatUnits(totals.units)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      <p className="note">
        {pool.state === 'Distributed'
          ? `Net of the 1% service fee — ${formatUnits(pool.feeUnits)} $BLKCHK went to the fee recipient.`
          : 'Projections are net of the 1% service fee, taken in $BLKCHK. A refunding pool charges nothing and returns every deposit whole.'}
      </p>
    </section>
  )
}
