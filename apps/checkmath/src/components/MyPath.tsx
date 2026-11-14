import type { WalletPath } from '@checks-wiki/shared/walletPath'
import { groupIntoTiers, marketUrl, tierCountLabel } from '../tiers'
import type { CombinationItem } from '../useCheckmathSnapshot'

interface MyPathProps {
  address: string | null
  path: WalletPath | null
  loading: boolean
  error: string | null
  onConnect: () => void
  highlightKey: string | null
  onHover: (key: string | null) => void
  /** Cheapest single right now, to say whether buying the gap beats buying outright. */
  singlePrice: number | null
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/**
 * The wallet's own route to a single: what it holds, what it can already
 * merge, and the cheapest listed pieces that close the gap. Only Checks VV
 * listings count — Editions would need minting first — so the bag shown can
 * be bought and merged exactly as listed.
 */
export function MyPath({ address, path, loading, error, onConnect, highlightKey, onHover, singlePrice }: MyPathProps) {
  if (!address) {
    return (
      <div className="cm-path cm-path--empty">
        <p className="cm-path-lead">How far is your wallet from a single?</p>
        <p className="cm-panel-desc">
          Connect a wallet to count your Checks in units — 64 make one single — and see the cheapest listed
          pieces that finish yours. Read-only: nothing to sign.
        </p>
        <button type="button" className="cm-button cm-button--accent" onClick={onConnect}>
          Connect wallet
        </button>
      </div>
    )
  }
  if (loading) return <p className="cm-path-lead" role="status">Counting your Checks…</p>
  if (error || !path) return <p className="cm-empty">Couldn't read this wallet's Checks right now. Try again shortly.</p>

  // Nothing toward the next single yet: no pieces left over after merging (singles don't count).
  const holdsNothing = path.remainderUnits === 0 && path.composableSingles === 0
  const nextWord = path.singlesOwned + path.composableSingles > 0 ? 'next' : 'first'
  const items: CombinationItem[] = path.cheapest?.items ?? []
  const tiers = groupIntoTiers(items)
  const gapCost = path.cheapest?.totalCost ?? null

  return (
    <div className="cm-path">
      <dl className="cm-path-stats">
        <div>
          <dt>You hold</dt>
          <dd>{plural(path.ownedUnits, 'unit')}</dd>
        </div>
        <div>
          <dt>Singles</dt>
          <dd>
            {path.singlesOwned} held{path.composableSingles > 0 ? ` · ${path.composableSingles} ready to merge` : ''}
          </dd>
        </div>
        <div>
          <dt>Gap to your {nextWord}</dt>
          <dd className="cm-path-gap">{path.gapUnits === 0 ? 'none' : plural(path.gapUnits, 'unit')}</dd>
        </div>
      </dl>

      {path.gapUnits === 0 ? (
        <p className="cm-path-lead">
          Your pieces add up exactly — you can merge {plural(path.composableSingles, 'single')} now, with nothing to buy.
        </p>
      ) : gapCost === null ? (
        <p className="cm-empty">Not enough is listed right now to fill {plural(path.gapUnits, 'unit')}.</p>
      ) : (
        <>
          <p className="cm-path-lead">
            {holdsNothing ? 'Starting from nothing, the' : 'The'} cheapest finish costs{' '}
            <strong>{gapCost.toFixed(3)} ETH</strong>
            {singlePrice !== null && !holdsNothing && (
              <>
                {' '}— {gapCost < singlePrice ? (
                  <>{(singlePrice - gapCost).toFixed(3)} ETH less than buying a single outright.</>
                ) : (
                  <>more than the {singlePrice.toFixed(3)} ETH single on the market, so buying one may be simpler.</>
                )}
              </>
            )}
          </p>
          <ul className="cm-path-tiers" onMouseLeave={() => onHover(null)}>
            {tiers.map(t => (
              <li
                key={t.key}
                className={highlightKey === t.key ? 'is-lit' : undefined}
                onMouseEnter={() => onHover(t.key)}
              >
                <span className="cm-path-swatch" style={{ background: `var(--tier-${t.checksCount})` }} aria-hidden="true" />
                <span className="cm-path-tier-name">{tierCountLabel(t.checksCount, t.collection, t.items.length, t.tokenWorks)}</span>
                <span className="cm-path-tier-links">
                  {t.items.map(it => (
                    <a
                      key={it.tokenId}
                      href={marketUrl(it)}
                      target="_blank"
                      rel="noopener noreferrer"
                      onFocus={() => onHover(t.key)}
                      aria-label={`#${it.tokenId}, ${it.ethPrice.toFixed(3)} ETH (opens in a new tab)`}
                    >
                      #{it.tokenId}
                    </a>
                  ))}
                </span>
                <span className="cm-path-tier-cost">{t.subtotal.toFixed(3)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
