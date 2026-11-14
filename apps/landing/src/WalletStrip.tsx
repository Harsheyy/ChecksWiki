import { useCredits } from '@checks-wiki/shared/data/useCredits'
import type { WalletPath } from '@checks-wiki/shared/walletPath'
import { stripContent } from './stripContent'
import { formatBlkchk, useBlkchkBalance } from './useBlkchkBalance'

export { pathSentence } from './stripContent'

const BLURB =
  'Explore credits unlock trait search across every buyable composite, full recipe views, and pattern recipes in your AI assistant. From 0.25 a lookup, and repeats the same day are free.'

/**
 * The connected wallet at a glance, read-only: Explore credits, the distance
 * to a single, and the wallet's share of the Black Check in $BLKCHK. Nothing here asks for a signature — spending credits happens in
 * Explore, which asks for its own sign-in when it's needed.
 */
export function WalletStrip({ address, path, pathError }: { address: string; path: WalletPath | null; pathError?: boolean }) {
  const { credits, loading } = useCredits(address)
  const { cta } = stripContent(credits, path)
  const blk = useBlkchkBalance(address)

  const creditText = loading ? '…' : credits === null ? '—' : credits.toLocaleString(undefined, { maximumFractionDigits: 2 })
  const held = path ? 64 - (path.gapUnits || 64) : 0
  const cost = path?.cheapest?.totalCost ?? null

  return (
    <section className="ws" aria-label="Your wallet">
      <div className="ws-c-tiles">
        <a className="ws-c-tile" href="/explore">
          <span className="ws-k">Explore credits</span>
          <span className="ws-c-num">{creditText}</span>
          <span className="ws-c-sub">{credits === 0 ? 'Get credits ›' : 'Use in Explore ›'}</span>
        </a>
        <a className="ws-c-tile" href="/calc">
          <span className="ws-k">Next single</span>
          <span className="ws-c-num">{path ? (path.gapUnits === 0 ? 'Ready' : `${held}/64`) : pathError ? '—' : '…'}</span>
          {path && path.gapUnits > 0 && held > 0 && (
            <span className="ws-c-bar" role="img" aria-label={`${held} of 64 units toward your next single`}>
              <span style={{ width: `${(held / 64) * 100}%` }} />
            </span>
          )}
          <span className="ws-c-sub">
            {path && path.gapUnits > 0 ? (cost !== null ? `≈${cost.toFixed(2)} ETH to finish ›` : 'Not enough listed ›') : pathError && !path ? "Couldn't read your Checks" : 'Your path ›'}
          </span>
        </a>
        <a className="ws-c-tile ws-c-tile--wide" href="/blkchk">
          <span className="ws-k">$BLKCHK</span>
          <span className="ws-c-row">
            <span className="ws-c-num">{blk.loading ? '…' : blk.balance === null ? '—' : formatBlkchk(blk.balance)}</span>
            <span className="ws-c-sub">
              {blk.balance ? `${(blk.balance * 100).toPrecision(2)}% of the Black Check ›` : 'Pool toward a piece in blkchk ›'}
            </span>
          </span>
        </a>
      </div>
      {cta && <p className="ws-blurb">{BLURB}</p>}
    </section>
  )
}
