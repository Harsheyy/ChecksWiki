import { useCredits } from '@checks-wiki/shared/data/useCredits'
import type { WalletPath } from '@checks-wiki/shared/walletPath'

export function pathSentence(path: WalletPath): string {
  const next = path.singlesOwned + path.composableSingles > 0 ? 'next' : 'first'
  if (path.gapUnits === 0) return `Your pieces merge into ${path.composableSingles} single${path.composableSingles === 1 ? '' : 's'} right now — nothing to buy.`
  const units = `${path.gapUnits} unit${path.gapUnits === 1 ? '' : 's'}`
  const cost = path.cheapest?.totalCost
  return cost != null
    ? `You're ${units} (≈${cost.toFixed(2)} ETH) from your ${next} single.`
    : `You're ${units} from your ${next} single — not enough is listed to finish it today.`
}

/**
 * The connected wallet at a glance, read-only: credits and the distance to a
 * single. Nothing here asks for a signature — spending credits happens in
 * Explore, which asks for its own sign-in when it's needed.
 */
export function WalletStrip({ address, path }: { address: string; path: WalletPath | null }) {
  const { credits, loading } = useCredits(address)

  return (
    <section className="wallet-strip" aria-label="Your wallet">
      <div className="wallet-strip-cell">
        <span className="wallet-strip-k">CREDITS</span>
        <span className="wallet-strip-v">{loading ? '…' : credits === null ? '—' : credits.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
      </div>
      <div className="wallet-strip-cell wallet-strip-cell--grow">
        {credits === 0 ? (
          <p className="wallet-strip-cta">
            <a href="/explore">Get credits in Explore ›</a>
            <span>
              Credits unlock trait search across every buyable composite, full recipe views, and pattern recipes in
              your AI assistant. From 0.25 a lookup, and repeats the same day are free.
            </span>
          </p>
        ) : (
          <p className="wallet-strip-path">{path ? pathSentence(path) : 'Counting your Checks…'}</p>
        )}
      </div>
      {credits !== 0 && path && (
        <a className="wallet-strip-link" href="/calc">Your path ›</a>
      )}
    </section>
  )
}
