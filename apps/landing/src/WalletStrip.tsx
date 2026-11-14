import { useCredits } from '@checks-wiki/shared/data/useCredits'
import type { WalletPath } from '@checks-wiki/shared/walletPath'
import { stripContent } from './stripContent'

export { pathSentence } from './stripContent'

/**
 * The connected wallet at a glance, read-only: credits and the distance to a
 * single. Nothing here asks for a signature — spending credits happens in
 * Explore, which asks for its own sign-in when it's needed.
 */
export function WalletStrip({ address, path, pathError }: { address: string; path: WalletPath | null; pathError?: boolean }) {
  const { credits, loading } = useCredits(address)
  const { cta, pathLine } = stripContent(credits, path)

  return (
    <section className="wallet-strip" aria-label="Your wallet">
      <div className="wallet-strip-cell">
        <span className="wallet-strip-k">CREDITS</span>
        <span className="wallet-strip-v">{loading ? '…' : credits === null ? '—' : credits.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
      </div>
      <div className="wallet-strip-cell wallet-strip-cell--grow">
        <p className="wallet-strip-path">
          {pathLine ?? (pathError ? "Couldn't read this wallet's Checks right now." : 'Counting your Checks…')}
        </p>
        {cta && (
          <p className="wallet-strip-cta">
            <a href="/explore">Get credits in Explore ›</a>
            <span>
              Credits unlock trait search across every buyable composite, full recipe views, and pattern recipes in
              your AI assistant. From 0.25 a lookup, and repeats the same day are free.
            </span>
          </p>
        )}
      </div>
      {path && <a className="wallet-strip-link" href="/calc">Your path ›</a>}
    </section>
  )
}
