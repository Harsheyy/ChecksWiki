import { useState } from 'react'
import { useAccelerator } from '../data/useAccelerator'
import { expectedUnits, ticketPriceWei, ticketsRemaining } from '../data/math'
import { formatEth, formatUnits } from '../data/format'
import type { Pool } from '../data/types'

/**
 * The contract requires exact payment, so the stepper is the price authority:
 * count × ticketPrice, no change made. Every disabled state names its reason —
 * a greyed button with no explanation is the most common wallet-UX failure.
 */
export function BuyTickets({ pool }: { pool: Pool }) {
  const { isConnected, buyTickets, now } = useAccelerator()
  const [count, setCount] = useState(1)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  const remaining = ticketsRemaining(pool)
  const price = ticketPriceWei(pool)
  const saleClosed = now > pool.saleDeadline

  const reason =
    !isConnected ? 'Connect a wallet to buy tickets'
    : pool.state !== 'Open' ? 'This pool is no longer selling tickets'
    : saleClosed ? 'The sale window has closed'
    : remaining === 0 ? 'Sold out'
    : null

  const clamped = Math.max(1, Math.min(count, Math.max(1, remaining)))

  async function onBuy() {
    setError(null)
    setPending(true)
    try {
      await buyTickets(pool.id, clamped)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Purchase failed')
    } finally {
      setPending(false)
    }
  }

  return (
    <section className="panel buy">
      <div className="buy-stepper">
        <button
          className="btn"
          onClick={() => setCount(c => Math.max(1, c - 1))}
          disabled={reason !== null || clamped <= 1}
          aria-label="one fewer ticket"
        >−</button>

        <span className="buy-count">
          {clamped}<span className="label"> ticket{clamped === 1 ? '' : 's'}</span>
        </span>

        <button
          className="btn"
          onClick={() => setCount(c => Math.min(remaining, c + 1))}
          disabled={reason !== null || clamped >= remaining}
          aria-label="one more ticket"
        >+</button>
      </div>

      <dl className="rowset buy-summary">
        <div className="row">
          <dt>Ticket price</dt>
          <dd>{formatEth(price, 4)} Ξ</dd>
        </div>
        <div className="row">
          <dt>You pay</dt>
          <dd>{formatEth(price * BigInt(clamped), 4)} Ξ</dd>
        </div>
        <div className="row">
          <dt>Expected $BLKCHK</dt>
          <dd>{formatUnits(expectedUnits(pool, clamped))} ◆</dd>
        </div>
      </dl>

      <button
        className="btn btn-primary buy-action"
        onClick={() => { void onBuy() }}
        disabled={reason !== null || pending}
      >
        {pending ? 'Confirming…' : 'Buy tickets'}
      </button>

      {reason && <p className="note">{reason}</p>}
      {error && <p className="note note-warn">{error}</p>}
    </section>
  )
}
