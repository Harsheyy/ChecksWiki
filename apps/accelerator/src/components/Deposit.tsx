import { useState } from 'react'
import { useAccelerator } from '../data/useAccelerator'
import { formatEth, formatUnits } from '../data/format'
import { Tooltip } from './Tooltip'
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
 * Free-form ETH. Shares are wei contributed, so any amount is a valid position
 * and there is no maximum — overshoot refunds pro-rata rather than being
 * rejected.
 *
 * The explanation that used to sit under the field is behind tooltips now. It
 * was three paragraphs of caveat between the input and everything below it,
 * and caveats are what you read second.
 */
export function Deposit({ pool }: { pool: Pool }) {
  const { deposit, minDepositWei, isExistingHolder, isConnected, projectedUnitsFor } =
    useAccelerator()
  const [raw, setRaw] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const amount = parseEth(raw)
  const belowMinimum =
    !isExistingHolder && minDepositWei !== null && amount !== null && amount < minDepositWei
  const projected = amount !== null && amount > 0n ? projectedUnitsFor(amount) : null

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
    <div className="deposit">
      <div className="deposit-row">
        <label className="buy-count">
          <span className="label">Deposit</span>
          <input
            className="buy-input"
            inputMode="decimal"
            placeholder="0.0"
            value={raw}
            onChange={e => setRaw(e.target.value)}
          />
          <span className="label">ETH</span>
        </label>

        <button
          className="btn btn-primary"
          disabled={pending || !isConnected || amount === null || amount <= 0n || belowMinimum}
          onClick={() => { void onDeposit() }}
        >
          {pending ? 'Depositing…' : pool.state === 'Inactive' ? 'Deposit and start' : 'Deposit'}
        </button>
      </div>

      <div className="deposit-meta">
        {projected !== null && !belowMinimum ? (
          <span className="deposit-projection">
            ≈ {formatUnits(projected)} $BLKCHK
            <Tooltip label="About this projection">
              Your share of the mint if the pool swept right now, net of the 1% fee. It is quoted
              against the pool including your deposit — your own money dilutes you — and it falls
              as others join. Unspent ETH comes back pro-rata on top.
            </Tooltip>
          </span>
        ) : (
          <span className="note">
            {pool.state === 'Inactive'
              ? 'The first deposit starts the 72-hour clock'
              : 'Any amount. Your share is the share of the pool you put in'}
          </span>
        )}

        {!isExistingHolder && minDepositWei !== null && (
          <span className="note">
            min {formatEth(minDepositWei, 3)} ETH
            <Tooltip label="About the minimum">
              A first deposit must be at least 1% of the target, which keeps the depositor list to
              a size the payout can iterate over. It moves with the quote, so leave headroom — an
              amount sized against an older quote can be refused. Top-ups have no minimum.
            </Tooltip>
          </span>
        )}
      </div>

      {belowMinimum && (
        <p className="note note-warn">
          Below the minimum for a first deposit — {formatEth(minDepositWei ?? 0n, 3)} ETH.
        </p>
      )}
      {!isConnected && <p className="note note-warn">Connect a wallet to deposit.</p>}
      {error && <p className="note note-warn">{error}</p>}
    </div>
  )
}
