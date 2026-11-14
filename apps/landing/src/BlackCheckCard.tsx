import { useEffect, useState } from 'react'
import { hasRest, restSelect } from '@checks-wiki/shared/rest'
import { usePoolSummary } from '@checks-wiki/shared/accelerator/usePoolSummary'
import type { PoolSummary } from '@checks-wiki/shared/accelerator/poolSummary'

const BLACK_CHECK = '0x718477C471B335ee0ca29B9f4b95Edd26d2eDE54'
const NEEDED = 64

function useBlackCheckSingles(): number | null {
  const [n, setN] = useState<number | null>(null)
  useEffect(() => {
    if (!hasRest()) return
    let cancelled = false
    restSelect<{ token_id: number }>('all_checks', `select=token_id&owner=ilike.${BLACK_CHECK}&checks_count=eq.1&is_burned=eq.false`)
      .then(r => { if (!cancelled) setN(r.length) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])
  return n
}

const eth = (wei: bigint) => (Number(wei / 10n ** 12n) / 1e6).toFixed(2)

function clock(s: number): string {
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  return `${h}h ${String(m).padStart(2, '0')}m ${String(sec).padStart(2, '0')}s`
}

function PoolLine({ s, demo }: { s: PoolSummary; demo: boolean }) {
  const tag = demo ? <span className="pool-demo" title="The Accelerator contract isn't deployed yet; this is the shared preview pool on blkchk.">PREVIEW</span> : null
  if (s.phase === 'live' && s.secondsLeft !== null) {
    const pct = s.neededWei ? Number((s.raisedWei * 10000n) / s.neededWei) / 100 : null
    return (
      <div className="pool pool--live">
        <p className="pool-head">
          <span className="pool-dot" aria-hidden="true" /> Crowdfunding live {tag}
          <span className="pool-clock" aria-label={`${clock(s.secondsLeft)} left`}>{clock(s.secondsLeft)} left</span>
        </p>
        <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round(pct ?? 0))} aria-label="Raised of needed">
          <span style={{ width: `${Math.min(100, pct ?? 0)}%` }} />
        </div>
        <p className="pool-sub">
          {eth(s.raisedWei)} of {s.neededWei ? `${eth(s.neededWei)} ETH` : '— ETH'} raised
          {pct !== null && pct > 100 ? ` · ${Math.round(pct)}% funded` : ''} · {s.holders} {s.holders === 1 ? 'backer' : 'backers'}
        </p>
      </div>
    )
  }
  const idle = (
    <>Idle — waiting for the first deposit. <a href="/blkchk">Join from 0.05 Ξ ›</a></>
  )
  return (
    <div className="pool">
      <p className="pool-sub">
        {tag}{tag ? ' ' : ''}
        {s.phase === 'window-closed' ? 'Window closed — awaiting execution or refund.'
          : s.phase === 'distributed' ? <>Last pool paid out. {idle}</>
          : s.phase === 'refunding' ? <>Last pool refunded. {idle}</>
          : idle}
      </p>
    </div>
  )
}

/* The pool only shows once it reads a deployed contract. Until then blkchk
 * runs a shared mock with invented deposits and a frozen clock, which must
 * never pass for a real crowdfund on the live home page. */
const CHAIN_MODE = import.meta.env.VITE_CHAIN_MODE === '1'

function Pool() {
  const { summary, demo } = usePoolSummary()
  return summary ? <PoolLine s={summary} demo={demo} /> : null
}

/**
 * How close the third Black Check is, and — once the Accelerator is deployed —
 * what its current pool is doing about it.
 */
export function BlackCheckCard({ cheapestSingle }: { cheapestSingle: number | null }) {
  const singles = useBlackCheckSingles()

  return (
    <div className="bc">
      <div className="bc-progress">
        <p className="bc-count">
          <b>{singles ?? '—'}</b> of {NEEDED} singles in the Black Check contract
        </p>
        <div className="cells" aria-hidden="true">
          {Array.from({ length: NEEDED }, (_, i) => <span key={i} className={singles !== null && i < singles ? 'on' : ''} />)}
        </div>
        {cheapestSingle !== null && (
          <p className="bc-cheapest">Cheapest single right now: <b>{cheapestSingle.toFixed(2)} ETH</b></p>
        )}
      </div>
      {CHAIN_MODE && <Pool />}
    </div>
  )
}
