import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { openConnectModal, useConnectedAddress } from '@checks-wiki/shared/wallet/address'
import { useWalletPath } from '@checks-wiki/shared/data/useWalletPath'
import { buildBracket, type BracketLeaf, type BracketPiece } from '../bracket'
import { marketUrl, tierKey, tierLabel } from '../tiers'
import { useTokenImages } from '../useTokenImages'
import type { CheckmathSnapshot, CombinationItem, CombinationVariant } from '../useCheckmathSnapshot'
import { MergeBracket } from './MergeBracket'
import { MyPath } from './MyPath'
import { OptimalCombination, type VariantKey } from './OptimalCombination'

type Tab = 'buy' | 'compose' | 'path'
const TABS: { id: Tab; label: string }[] = [
  { id: 'buy', label: 'Buy' },
  { id: 'compose', label: 'Compose' },
  { id: 'path', label: 'My path' },
]
const WEIGHT: Record<number, number> = { 80: 1, 40: 2, 20: 4, 10: 8, 5: 16, 4: 32, 1: 64 }
const EMPTY: CombinationItem[] = []

function pieces(items: CombinationItem[], kind: BracketPiece['kind']): BracketPiece[] {
  return items.map(it => ({
    key: tierKey(it.checksCount, it.collection, it.tokenWorks),
    weight: it.collection === 'editions' ? 1 : WEIGHT[it.checksCount] ?? 1,
    kind,
    tokenId: it.tokenId,
    price: it.ethPrice,
  }))
}

function colorFor(key: string): string {
  if (key === 'owned' || key === 'single') return 'var(--accent)'
  if (key.includes('editions')) return 'var(--tier-ed)'
  return `var(--tier-${key.split('-')[0]})`
}

function labelFor(l: BracketLeaf): string {
  if (l.kind === 'owned') return `Yours: #${l.tokenId}, ${l.weight} ${l.weight === 1 ? 'unit' : 'units'}`
  if (l.key === 'single') return `Single check #${l.tokenId}`
  const count = Number(l.key.split('-')[0])
  const name = tierLabel(count, l.key.includes('editions') ? 'editions' : 'checks-vv', l.key.endsWith('-tokenworks'))
  return `${name} #${l.tokenId}${l.price !== undefined ? `, ${l.price.toFixed(3)} ETH` : ''}${l.kind === 'buy' ? ', to buy' : ''}`
}

interface CalcHeroProps {
  snapshot: CheckmathSnapshot
  variant: VariantKey
  onVariantChange: (v: VariantKey) => void
  combination: CombinationVariant | undefined
  checksSvgByTokenId: Map<number, string>
  editionsImageByTokenId: Map<number, string>
}

/**
 * The answer first, the way /mcp opens: the verdict as the headline, a tabbed
 * card for the three routes to a single, and the merge plan for the open
 * route drawn beside it as a bracket.
 */
export function CalcHero({ snapshot, variant, onVariantChange, combination, checksSvgByTokenId, editionsImageByTokenId }: CalcHeroProps) {
  const address = useConnectedAddress()
  const { path, loading, error } = useWalletPath(address)
  const [tab, setTab] = useState<Tab>('compose')
  const [highlight, setHighlight] = useState<string | null>(null)
  const idBase = useId()
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([])

  // Land on "My path" the first time a wallet appears; after that the reader's choice stands.
  const autoSwitched = useRef(false)
  useEffect(() => {
    if (address && !autoSwitched.current) {
      autoSwitched.current = true
      setTab('path')
    }
  }, [address])

  const pathItems = path?.cheapest?.items ?? EMPTY
  const ownedItems: CombinationItem[] = useMemo(
    () => (path?.remainderTokens ?? []).map(t => ({ tokenId: t.tokenId, checksCount: t.checksCount, ethPrice: 0, collection: 'checks-vv' as const })),
    [path],
  )
  const pathImageItems = useMemo(() => [...pathItems, ...ownedItems], [pathItems, ownedItems])
  const pathImages = useTokenImages(null, pathImageItems)
  const svgFor = (id: number) => checksSvgByTokenId.get(id) ?? pathImages.checksSvgByTokenId.get(id)

  const bracket = useMemo(() => {
    if (tab === 'buy') return null
    if (tab === 'compose') return buildBracket(pieces(combination?.items ?? EMPTY, 'tier'))
    if (!path || path.gapUnits === 0) return null
    const owned: BracketPiece[] = path.remainderTokens.map(t => ({ key: 'owned', weight: WEIGHT[t.checksCount], kind: 'owned', tokenId: t.tokenId }))
    return buildBracket([...owned, ...pieces(pathItems, 'buy')])
  }, [tab, snapshot, combination, path, pathItems])

  const { cheapestSinglePrice: buy } = snapshot
  const build = combination?.totalCost ?? null
  const buyWins = buy !== null && build !== null && buy <= build
  const gap = buy !== null && build !== null ? Math.abs(build - buy) : null
  const ratio = buy !== null && build !== null ? Math.max(buy, build) / Math.min(buy, build) : null

  function onTabKey(e: KeyboardEvent, i: number) {
    const n = e.key === 'ArrowRight' ? (i + 1) % TABS.length : e.key === 'ArrowLeft' ? (i - 1 + TABS.length) % TABS.length : null
    if (n === null) return
    e.preventDefault()
    setTab(TABS[n].id)
    setHighlight(null)
    tabRefs.current[n]?.focus()
  }

  // What finishing your next single costs: the cheapest listed fill for your gap, or nothing if you're already there.
  const pathCost = !address || !path ? null : path.gapUnits === 0 ? 0 : path.cheapest?.totalCost ?? null

  const singleSvg = snapshot.cheapestSingleTokenId !== null ? checksSvgByTokenId.get(snapshot.cheapestSingleTokenId) : undefined

  return (
    <section className="ch ch--c" aria-labelledby={`${idBase}-h`}>
      <div className="ch-copy">
        <p className="ch-kicker">CHECKMATH · THE CHEAPEST WAY TO OWN A SINGLE CHECK</p>
        <h1 className="ch-title" id={`${idBase}-h`}>
          {buy === null || build === null ? (
            'Buy or compose?'
          ) : (
            <>
              <span className="ch-title-accent">{buyWins ? 'Buy one' : 'Compose one'}</span>
              {buyWins ? ' outright.' : ' from pieces.'}
            </>
          )}
        </h1>
        <p className="ch-sub">
          {gap !== null && ratio !== null ? (
            <>
              It's <b>{gap.toFixed(3)} ETH</b> cheaper than {buyWins ? 'composing one' : 'buying one outright'} right now — a{' '}
              {ratio.toFixed(2)}× gap. Every single is 64 eighty-checks merged in pairs; the bracket shows how.
            </>
          ) : (
            'Not enough is listed right now to compare buying against composing.'
          )}
        </p>
      </div>

      <div className="ch-routes">
        <div className="ch-card">
          <div className="ch-tabs" role="tablist" aria-label="Routes to a single">
            {TABS.map((t, i) => (
              <button
                key={t.id}
                ref={el => { tabRefs.current[i] = el }}
                type="button"
                role="tab"
                id={`${idBase}-tab-${t.id}`}
                aria-controls={`${idBase}-panel`}
                aria-selected={tab === t.id}
                tabIndex={tab === t.id ? 0 : -1}
                className="ch-tab"
                onClick={() => { setTab(t.id); setHighlight(null) }}
                onKeyDown={e => onTabKey(e, i)}
              >
                {t.label}
                {t.id === 'buy' && buy !== null && <span className="ch-tab-price">{buy.toFixed(2)}</span>}
                {t.id === 'compose' && build !== null && <span className="ch-tab-price">{build.toFixed(2)}</span>}
                {t.id === 'path' && pathCost !== null && <span className="ch-tab-price">{pathCost.toFixed(2)}</span>}
              </button>
            ))}
          </div>
          <div className="ch-panel" id={`${idBase}-panel`} role="tabpanel" aria-labelledby={`${idBase}-tab-${tab}`}>
            {tab === 'buy' &&
              (buy !== null && snapshot.cheapestSingleTokenId !== null ? (
                <a
                  className="ch-single"
                  href={marketUrl({ tokenId: snapshot.cheapestSingleTokenId, collection: 'checks-vv', tokenWorks: snapshot.cheapestSingleIsTokenWorks })}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <span className="ch-single-price">{buy.toFixed(3)} ETH</span>
                  <span className="ch-single-meta">
                    Check #{snapshot.cheapestSingleTokenId} · the cheapest single listed, on{' '}
                    {snapshot.cheapestSingleIsTokenWorks ? 'Token Works' : 'OpenSea'} ↗
                  </span>
                </a>
              ) : (
                <p className="cm-empty">No single is listed right now.</p>
              ))}
            {tab === 'compose' && (
              <OptimalCombination
                withEditions={snapshot.combinationWithEditions}
                noEditions={snapshot.combinationNoEditions}
                variant={variant}
                onVariantChange={onVariantChange}
                checksSvgByTokenId={checksSvgByTokenId}
                editionsImageByTokenId={editionsImageByTokenId}
                highlightKey={highlight}
                onTierHover={setHighlight}
              />
            )}
            {tab === 'path' && (
              <MyPath
                address={address}
                path={path}
                loading={loading}
                error={error}
                onConnect={() => void openConnectModal()}
                highlightKey={highlight}
                onHover={setHighlight}
                singlePrice={buy}
              />
            )}
          </div>
        </div>

      <figure className="ch-figure">
        <figcaption className="ch-figure-cap">
          <span>{tab === 'buy' ? 'one single, as listed' : tab === 'compose' ? 'merge plan · cheapest listed set' : 'merge plan · your pieces + the cheapest finish'}</span>
        </figcaption>
        <div className="ch-figure-body">
          {tab === 'buy' ? (
            snapshot.cheapestSingleTokenId !== null ? (
              <a
                className="ch-showcase"
                href={marketUrl({ tokenId: snapshot.cheapestSingleTokenId, collection: 'checks-vv', tokenWorks: snapshot.cheapestSingleIsTokenWorks })}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Check #${snapshot.cheapestSingleTokenId}, ${buy?.toFixed(3)} ETH — view listing (opens in a new tab)`}
              >
                <span className="ch-showcase-art">
                  {singleSvg ? <span dangerouslySetInnerHTML={{ __html: singleSvg }} /> : null}
                </span>
                <span className="ch-showcase-cap">
                  <b>#{snapshot.cheapestSingleTokenId}</b> · 64 units, already merged · {buy?.toFixed(3)} ETH
                </span>
              </a>
            ) : (
              <p className="ch-figure-empty">No single is listed right now.</p>
            )
          ) : bracket ? (
            <MergeBracket
              key={tab + variant}
              bracket={bracket}
              highlightKey={highlight}
              onHover={setHighlight}
              svgFor={svgFor}
              colorFor={colorFor}
              labelFor={labelFor}
            />
          ) : (
            <p className="ch-figure-empty">
              {tab === 'path'
                ? !address
                  ? 'Connect a wallet and your pieces appear here, wired to the cheapest tokens that finish your next single.'
                  : path && path.gapUnits === 0
                    ? `Your pieces already merge into ${path.composableSingles} single${path.composableSingles === 1 ? '' : 's'} — nothing to buy.`
                    : loading
                      ? 'Reading your Checks…'
                      : 'Not enough is listed right now to finish your next single.'
                : 'Not enough is listed right now to draw a plan.'}
            </p>
          )}
          {tab !== 'buy' && bracket && bracket.leaves.length > 1 && (
            <p className="ch-legend">
              {tab === 'path' && <span><i className="ch-key ch-key--owned" /> yours</span>}
              <span><i className={`ch-key ${tab === 'path' ? 'ch-key--buy' : 'ch-key--tier'}`} /> {tab === 'path' ? 'to buy' : 'listed'}</span>
              <span>pairs merge left → right</span>
            </p>
          )}
        </div>
      </figure>
      </div>
    </section>
  )
}
