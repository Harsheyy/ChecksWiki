import { useEffect, useMemo, useState } from 'react'
import { useAccount, useSignMessage } from 'wagmi'
import { WalletProviders } from '@checks-wiki/shared/wallet/providers'
import { Navbar } from '../Navbar'
import { clearSession, fetchStats, loadSession, signIn, type Session, type Stats, type StatsResult, type Totals } from './api'
import { DailyChart } from './DailyChart'

type Range = 7 | 30 | null
const RANGES: { v: Range; label: string }[] = [{ v: 7, label: '7d' }, { v: 30, label: '30d' }, { v: null, label: 'All' }]

const num = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 })
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

function Delta({ cur, prev }: { cur: number; prev: number | undefined }) {
  if (prev === undefined) return null
  if (prev === 0) return <span className="st-delta">{cur === 0 ? 'no change' : 'new'}</span>
  const pct = Math.round(((cur - prev) / prev) * 100)
  return <span className="st-delta">{pct >= 0 ? '+' : ''}{pct}% vs prev</span>
}

function Tiles({ t, prev }: { t: Totals; prev: Totals | null }) {
  const errRate = t.calls ? (t.errors / t.calls) * 100 : 0
  const prevRate = prev ? (prev.calls ? (prev.errors / prev.calls) * 100 : 0) : undefined
  const tiles: { k: string; v: string; cur: number; prev?: number }[] = [
    { k: 'Calls', v: num(t.calls), cur: t.calls, prev: prev?.calls },
    { k: 'Wallets', v: num(t.wallets), cur: t.wallets, prev: prev?.wallets },
    { k: 'Sign-ups', v: num(t.signups), cur: t.signups, prev: prev?.signups },
    { k: 'Credits', v: num(t.credits), cur: t.credits, prev: prev?.credits },
    { k: 'Error rate', v: `${errRate.toFixed(1)}%`, cur: errRate, prev: prevRate },
  ]
  return (
    <div className="st-tiles">
      {tiles.map(x => (
        <div className="st-tile" key={x.k}>
          <span className="st-k">{x.k}</span>
          <span className="st-v">{x.v}</span>
          <Delta cur={x.cur} prev={x.prev} />
        </div>
      ))}
    </div>
  )
}

function Table<T>({ title, rows, cols, empty }: {
  title: string
  rows: T[]
  cols: { h: string; r: (row: T) => React.ReactNode; num?: boolean }[]
  empty: string
}) {
  return (
    <section className="st-section">
      <h2 className="st-h">{title}</h2>
      {rows.length === 0 ? <p className="st-empty">{empty}</p> : (
        <div className="st-table-wrap">
          <table className="st-table">
            <thead><tr>{cols.map(c => <th key={c.h} className={c.num ? 'n' : ''}>{c.h}</th>)}</tr></thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i}>{cols.map(c => <td key={c.h} className={c.num ? 'n' : ''}>{c.r(row)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function Dashboard({ s }: { s: Stats }) {
  return (
    <>
      <Tiles t={s.totals} prev={s.prev} />
      <section className="st-section">
        <h2 className="st-h">Calls per day</h2>
        <DailyChart daily={s.daily} />
      </section>
      <Table title="By tool" rows={s.tools} empty="No calls in this range." cols={[
        { h: 'Tool', r: r => <code>{r.tool}</code> },
        { h: 'Calls', r: r => num(r.calls), num: true },
        { h: 'Errors', r: r => num(r.errors), num: true },
        { h: 'p50 ms', r: r => num(r.p50_ms), num: true },
        { h: 'Wallets', r: r => num(r.wallets), num: true },
        { h: 'Credits', r: r => num(r.credits), num: true },
      ]} />
      <Table title="By client" rows={s.clients} empty="No calls in this range." cols={[
        { h: 'Client', r: r => r.client },
        { h: 'Calls', r: r => num(r.calls), num: true },
        { h: 'Last seen', r: r => when(r.last_seen), num: true },
      ]} />
      <Table title="Top wallets" rows={s.wallets} empty="No signed-in wallets in this range." cols={[
        { h: 'Wallet', r: r => <a href={`https://etherscan.io/address/${r.wallet}`} target="_blank" rel="noreferrer">{short(r.wallet)}</a> },
        { h: 'Calls', r: r => num(r.calls), num: true },
        { h: 'Credits', r: r => num(r.credits), num: true },
        { h: 'First seen', r: r => when(r.first_seen), num: true },
        { h: 'Last seen', r: r => when(r.last_seen), num: true },
      ]} />
      <Table title="Recent errors" rows={s.errors} empty="No errors in this range." cols={[
        { h: 'Time', r: r => when(r.called_at) },
        { h: 'Tool', r: r => <code>{r.tool}</code> },
        { h: 'Client', r: r => r.client },
        { h: 'Message', r: r => <span className="st-err">{r.error}</span> },
      ]} />
      <p className="st-foot">Generated {when(s.generated_at)} · times in your local zone, days in UTC</p>
    </>
  )
}

function StatsBody() {
  const { address, isConnected } = useAccount()
  const { signMessageAsync } = useSignMessage()
  const [signed, setSigned] = useState<Session | null>(null)
  const [rejected, setRejected] = useState<string | null>(null)
  const [range, setRange] = useState<Range>(30)
  const [includeOwner, setIncludeOwner] = useState(false)
  const [refreshes, setRefreshes] = useState(0)
  const [result, setResult] = useState<{ key: string; res: StatsResult | 'error' } | null>(null)
  const [signError, setSignError] = useState<string | null>(null)

  // A session belongs to one wallet: switching wallets drops it, and one the
  // server rejected (expired) is never reused.
  const session = useMemo(() => {
    if (!address) return null
    const s = signed && signed.walletAddress.toLowerCase() === address.toLowerCase() ? signed : loadSession(address)
    return s && s.sessionToken !== rejected ? s : null
  }, [address, signed, rejected])

  const key = session ? `${session.sessionToken}|${range}|${includeOwner}|${refreshes}` : null

  useEffect(() => {
    if (!session || !key) return
    let live = true
    fetchStats(session.sessionToken, range, includeOwner)
      .then(res => {
        if (!live) return
        if (!res.ok && res.status === 401) { clearSession(); setRejected(session.sessionToken) }
        setResult({ key, res })
      })
      .catch(() => { if (live) setResult({ key, res: 'error' }) })
    return () => { live = false }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps -- key encodes every input

  const loading = key !== null && result?.key !== key
  // Only show a result fetched for the current session (never another wallet's).
  const res = session && result?.key.startsWith(`${session.sessionToken}|`) ? result.res : undefined
  const stats = res && res !== 'error' && res.ok ? res.stats : null
  const status = res === 'error' || (res && !res.ok && res.status !== 401 && res.status !== 403) ? 'error'
    : res && !res.ok && res.status === 403 ? 'forbidden' : 'ok'

  async function onSignIn() {
    if (!address) return
    setSignError(null)
    try {
      setSigned(await signIn(address, message => signMessageAsync({ message })))
    } catch (e) {
      setSignError(e instanceof Error ? e.message : 'Sign-in failed')
    }
  }

  if (!isConnected || !address) {
    return <p className="st-gate">Connect your wallet (top right) to continue.</p>
  }
  if (!session) {
    return (
      <div className="st-gate">
        <p>Sign a message to prove you own this wallet. Nothing is sent from it.</p>
        <button type="button" className="st-btn" onClick={onSignIn}>Sign in</button>
        {signError && <p className="st-err">{signError}</p>}
      </div>
    )
  }
  if (status === 'forbidden') return <p className="st-gate">Not authorised.</p>

  return (
    <>
      <div className="st-controls">
        <div className="st-seg" role="group" aria-label="Range">
          {RANGES.map(r => (
            <button key={r.label} type="button" aria-pressed={range === r.v} onClick={() => setRange(r.v)}>{r.label}</button>
          ))}
        </div>
        <label className="st-check">
          <input type="checkbox" checked={includeOwner} onChange={e => setIncludeOwner(e.target.checked)} />
          Include my wallet
        </label>
        <button type="button" className="st-btn" onClick={() => setRefreshes(n => n + 1)} disabled={loading}>
          {loading ? 'Loading…' : 'Refresh'}
        </button>
      </div>
      {status === 'error' && <p className="st-err">Couldn’t load stats. Try Refresh.</p>}
      {stats ? <Dashboard s={stats} /> : loading && <p className="st-empty">Loading…</p>}
    </>
  )
}

export function StatsPage() {
  return (
    <>
      <Navbar home={false} />
      <main className="st-main">
        <h1 className="st-title">MCP stats</h1>
        <WalletProviders>
          <StatsBody />
        </WalletProviders>
      </main>
    </>
  )
}
