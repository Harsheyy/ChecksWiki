import { useState } from 'react'
import { useAccelerator } from '../data/useAccelerator'
import { store } from '../mock/store'
import { isChainMode } from '../data/chain'
import { useWalletReadiness } from '../data/useWallet'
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
  const { deposit, minDepositWei, isExistingHolder, isConnected, projectedUnitsFor, requiredWei } =
    useAccelerator()
  const [raw, setRaw] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [outcome, setOutcome] = useState(false)
  const wallet = useWalletReadiness()
  const amount = parseEth(raw)
  // Checked here rather than left to the wallet: "insufficient funds" after
  // approving a transaction is a worse way to learn this than a disabled
  // button. Gas is not subtracted — the wallet knows the price and this does
  // not — so an amount equal to the balance is allowed through and refused
  // there, which is the honest division of labour.
  const overBalance =
    wallet.balanceWei !== null && amount !== null && amount > wallet.balanceWei
  const belowMinimum =
    !isExistingHolder && minDepositWei !== null && amount !== null && amount < minDepositWei
  const projected = amount !== null && amount > 0n ? projectedUnitsFor(amount) : null

  /**
   * On chain a deposit is just a deposit. In the mock it is also the way into
   * every state worth reviewing, so it asks which one — the alternative is
   * assembling each from the dev strip and knowing which controls to press in
   * which order.
   */
  async function onDeposit(scenario?: 'sweep' | 'requote' | 'refund') {
    if (amount === null || amount <= 0n) return
    setError(null)
    setPending(true)
    setOutcome(false)
    try {
      // Armed before the money lands, not after: a deposit that funds the pool
      // sweeps on the spot, and a sniped listing that arrives afterwards would
      // be describing a pool that has already closed.
      if (scenario === 'requote') store.runScenario(pool.id, scenario)
      await deposit(pool.id, amount)
      setRaw('')
      if (scenario && scenario !== 'requote') store.runScenario(pool.id, scenario)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Deposit failed')
    } finally {
      setPending(false)
    }
  }

  /**
   * Which endings this deposit could actually produce.
   *
   * The picker used to top the pool up behind the scenes to reach whichever
   * ending was clicked, which made the numbers on the card a fiction. It now
   * only offers what the amount in the field really buys: a sweep needs the
   * deposit to reach the target, and a pool that reached its target does not
   * expire short.
   */
  const target = requiredWei ?? 0n
  const fundedAfter = target > 0n && amount !== null && pool.totalDepositedWei + amount >= target
  const shortfall = target > 0n && amount !== null ? target - pool.totalDepositedWei - amount : 0n

  const SCENARIOS = [
    {
      key: 'sweep',
      label: 'It funds and sweeps',
      hint: 'buys the plan, mints, distributes',
      enabled: fundedAfter,
      why: `needs ${formatEth(shortfall > 0n ? shortfall : 0n, 3)} ETH more`,
    },
    {
      key: 'requote',
      label: 'A listing gets sniped',
      hint: 'sweep deferred, plan re-quoted',
      enabled: fundedAfter,
      why: 'only a funded pool has a sweep to defer',
    },
    {
      key: 'refund',
      label: 'The window closes short',
      hint: 'everyone refunded in full',
      enabled: !fundedAfter,
      why: 'this deposit funds the pool',
    },
  ] as const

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

        <div className="deposit-action">
          <button
            className="btn btn-primary"
            disabled={
              pending ||
              !isConnected ||
              amount === null ||
              amount <= 0n ||
              belowMinimum ||
              overBalance ||
              wallet.wrongNetwork
            }
            aria-expanded={!isChainMode() ? outcome : undefined}
            onClick={() => {
              if (isChainMode()) { void onDeposit(); return }
              setOutcome(o => !o)
            }}
          >
            {pending ? 'Depositing…' : pool.state === 'Inactive' ? 'Deposit and start' : 'Deposit'}
          </button>

          {outcome && !isChainMode() && (
            <div className="outcome-menu" role="menu">
              <p className="outcome-head">Then what? <span className="note">mock only</span></p>
              {SCENARIOS.map(s => (
                <button
                  key={s.key}
                  type="button"
                  role="menuitem"
                  className="outcome-item"
                  disabled={!s.enabled}
                  onClick={() => { void onDeposit(s.key) }}
                >
                  <span className="outcome-label">{s.label}</span>
                  <span className="note">{s.enabled ? s.hint : s.why}</span>
                </button>
              ))}
              <button
                type="button"
                role="menuitem"
                className="outcome-item"
                onClick={() => { void onDeposit() }}
              >
                <span className="outcome-label">Nothing yet</span>
                <span className="note">just deposit and wait</span>
              </button>
            </div>
          )}
        </div>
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
              ? 'Starts the 72-hour clock'
              : 'Any amount, share is pro-rata'}
          </span>
        )}

        {!isExistingHolder && minDepositWei !== null && (
          <span className="deposit-min">
            min <b>{formatEth(minDepositWei, 3)} ETH</b>
            <Tooltip label="About the minimum">
              Opening a position takes at least this much, which keeps the depositor list to a
              size the payout can iterate over. It is a fixed amount set when the contract was
              deployed, so unlike the target it never moves — what clears the minimum today still
              clears it tomorrow. Top-ups have no minimum.
            </Tooltip>
          </span>
        )}
      </div>

      {wallet.wrongNetwork && (
        <p className="note note-warn deposit-network">
          Wrong network — this pool lives on {wallet.expectedChainName}.
          <button
            type="button"
            className="btn btn-mock"
            disabled={wallet.switching}
            onClick={() => {
              wallet.switchNetwork().catch((e: Error) => setError(e.message))
            }}
          >
            {wallet.switching ? 'Switching…' : 'Switch network'}
          </button>
        </p>
      )}
      {overBalance && wallet.balanceWei !== null && (
        <p className="note note-warn">
          More than this wallet holds — {formatEth(wallet.balanceWei, 4)} ETH available, before gas.
        </p>
      )}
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
