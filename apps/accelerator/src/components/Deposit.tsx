import { useState } from 'react'
import { useAccelerator } from '../data/useAccelerator'
import { formatEth, formatUnits } from '../data/format'
import type { Pool } from '../data/types'

const WEI = 10n ** 18n

/** "0.25" → 250000000000000000n. Returns null for anything unparseable. */
function parseEth(input: string): bigint | null {
  const trimmed = input.trim()
  if (!/^\d*\.?\d*$/.test(trimmed) || trimmed === '' || trimmed === '.') return null
  const [whole, frac = ''] = trimmed.split('.')
  if (frac.length > 18) return null
  return BigInt(whole || '0') * WEI + BigInt((frac + '0'.repeat(18)).slice(0, 18))
}

/**
 * Free-form ETH, replacing the fixed ticket stepper. Shares are wei
 * contributed, so any amount is a valid position and there is no maximum —
 * overshoot refunds pro-rata rather than being rejected.
 */
export function Deposit({ pool }: { pool: Pool }) {
  const { deposit, minDepositWei, isExistingHolder, isConnected, projectedUnitsFor, requiredWei } =
    useAccelerator()
  const [raw, setRaw] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const amount = parseEth(raw)
  const belowMinimum =
    !isExistingHolder && minDepositWei !== null && amount !== null && amount < minDepositWei

  async function onDeposit() {
    if (amount === null || amount <= 0n) return
    setError(null)
    setPending(true)
    try {
      await deposit(pool.id, amount)
      setRaw('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Deposit failed')
    } finally {
      setPending(false)
    }
  }

  return (
    <section className="panel buy">
      <div className="panel-head">
        <h2>{pool.state === 'Inactive' ? 'Start this pool' : 'Deposit'}</h2>
      </div>

      {pool.state === 'Inactive' && (
        <p className="note">
          Nothing is running yet. The first deposit starts the 72-hour clock — after that the
          pool either funds and sweeps, or refunds everyone in full.
        </p>
      )}

      <div className="buy-action">
        <label className="buy-count">
          <span className="label">Amount</span>
          <input
            className="buy-input"
            inputMode="decimal"
            placeholder="0.0"
            value={raw}
            onChange={e => setRaw(e.target.value)}
            aria-describedby="deposit-minimum"
          />
          <span className="label">Ξ</span>
        </label>

        <button
          className="btn btn-primary"
          disabled={pending || !isConnected || amount === null || amount <= 0n || belowMinimum}
          onClick={() => { void onDeposit() }}
        >
          {pending ? 'Depositing…' : pool.state === 'Inactive' ? 'Deposit and start' : 'Deposit'}
        </button>
      </div>

      {/* The minimum only applies to the deposit that opens a position, and it
        * floats with the quote — so it is quoted with headroom rather than
        * pre-filled, and hidden entirely from holders it cannot apply to. */}
      {!isExistingHolder && minDepositWei !== null && (
        <p className="note" id="deposit-minimum">
          First deposit must be at least <strong>{formatEth(minDepositWei)} Ξ</strong> (1% of the
          target). That figure moves with the market, so leave a little headroom — a deposit
          sized against an older quote can be refused.
        </p>
      )}
      {isExistingHolder && (
        <p className="note" id="deposit-minimum">
          You already hold a position, so no minimum applies — top up by any amount.
        </p>
      )}

      {/* What the money buys, quoted against the pool as it WOULD be — a share
        * of the pool as it is now would overstate it, since the deposit
        * dilutes itself. */}
      {amount !== null && amount > 0n && !belowMinimum && (
        <dl className="rowset deposit-preview">
          <div className="row">
            <dt>Your share if it sweeps now</dt>
            <dd>{formatUnits(projectedUnitsFor(amount))} ◆ $BLKCHK</dd>
          </div>
          {requiredWei !== null && (
            <div className="row">
              <dt>Unspent ETH comes back</dt>
              <dd>pro-rata, after the sweep</dd>
            </div>
          )}
        </dl>
      )}

      {belowMinimum && (
        <p className="note note-warn">
          Below the minimum for a first deposit — {formatEth(minDepositWei ?? 0n)} Ξ.
        </p>
      )}
      {!isConnected && <p className="note note-warn">Connect a wallet to deposit.</p>}
      {error && <p className="note note-warn">{error}</p>}
    </section>
  )
}
