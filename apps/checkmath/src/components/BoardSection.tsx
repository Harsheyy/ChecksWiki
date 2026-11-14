import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { openConnectModal, useConnectedAddress } from '@checks-wiki/shared/wallet/address'
import { useWalletPath } from '@checks-wiki/shared/data/useWalletPath'
import { binaryPieces, layoutBlocks, type Block, type Piece } from '../boardLayout'
import { tierKey, tierLabel } from '../tiers'
import { useTokenImages } from '../useTokenImages'
import type { CheckmathSnapshot, CombinationItem, CombinationVariant } from '../useCheckmathSnapshot'
import { BoardTabs, type BoardTab } from './BoardTabs'
import { CheapestSingle } from './CheapestSingle'
import { MyPath } from './MyPath'
import { OptimalCombination, type VariantKey } from './OptimalCombination'
import { UnitBoard } from './UnitBoard'

const WEIGHT: Record<number, number> = { 80: 1, 40: 2, 20: 4, 10: 8, 5: 16, 4: 32, 1: 64 }
const EMPTY: CombinationItem[] = []

function itemPieces(items: CombinationItem[], kind: Piece['kind']): Piece[] {
  return items.map(it => ({
    key: tierKey(it.checksCount, it.collection, it.tokenWorks),
    weight: it.collection === 'editions' ? 1 : WEIGHT[it.checksCount] ?? 1,
    kind,
    tokenId: it.tokenId,
  }))
}

function colorFor(b: Block): string {
  if (b.kind === 'empty') return 'transparent'
  if (b.kind === 'owned' || b.kind === 'single') return 'var(--accent)'
  if (b.key.includes('editions')) return 'var(--tier-ed)'
  return `var(--tier-${b.key.split('-')[0]})`
}

function labelFor(b: Block): string {
  if (b.kind === 'owned') return `Yours: ${b.weight} ${b.weight === 1 ? 'unit' : 'units'}`
  if (b.kind === 'single') return `Single check #${b.tokenId}: all 64 units`
  const count = Number(b.key.split('-')[0])
  const name = tierLabel(count, b.key.includes('editions') ? 'editions' : 'checks-vv', b.key.endsWith('-tokenworks'))
  return `${name}${b.tokenId !== undefined ? ` #${b.tokenId}` : ''}: ${b.weight} ${b.weight === 1 ? 'unit' : 'units'}${b.kind === 'buy' ? ', to buy' : ''}`
}

interface BoardSectionProps {
  snapshot: CheckmathSnapshot
  variant: VariantKey
  onVariantChange: (v: VariantKey) => void
  combination: CombinationVariant | undefined
  checksSvgByTokenId: Map<number, string>
  editionsImageByTokenId: Map<number, string>
}

/**
 * Three ways to a single, drawn on the same 64-unit board: buy one outright,
 * compose one from the cheapest listed pieces, or finish the one your wallet
 * has started. Hovering a tier in the list lights its cells on the board and
 * the other way round.
 */
export function BoardSection({
  snapshot,
  variant,
  onVariantChange,
  combination,
  checksSvgByTokenId,
  editionsImageByTokenId,
}: BoardSectionProps) {
  const address = useConnectedAddress()
  const { path, loading, error } = useWalletPath(address)
  const [tab, setTab] = useState<BoardTab>('compose')
  const [highlight, setHighlight] = useState<string | null>(null)
  const idBase = useId()

  // Land on "My path" the first time a wallet appears; after that the reader's choice stands.
  const autoSwitched = useRef(false)
  useEffect(() => {
    if (address && !autoSwitched.current) {
      autoSwitched.current = true
      setTab('path')
    }
  }, [address])

  const pathItems = path?.cheapest?.items ?? EMPTY
  const pathImages = useTokenImages(null, pathItems)

  const blocks = useMemo(() => {
    if (tab === 'buy') {
      return snapshot.cheapestSingleTokenId === null
        ? layoutBlocks([])
        : layoutBlocks([{ key: 'single', weight: 64, kind: 'single', tokenId: snapshot.cheapestSingleTokenId }])
    }
    if (tab === 'compose') return layoutBlocks(itemPieces(combination?.items ?? EMPTY, 'tier'))
    if (!path) return layoutBlocks([])
    const ownedUnits = path.gapUnits === 0 && path.composableSingles > 0 ? 64 : path.remainderUnits
    const owned: Piece[] = binaryPieces(ownedUnits).map(w => ({ key: 'owned', weight: w, kind: 'owned' }))
    return layoutBlocks([...owned, ...itemPieces(pathItems, 'buy')])
  }, [tab, snapshot.cheapestSingleTokenId, combination, path, pathItems])

  const svgFor = (b: Block) => {
    if (b.tokenId === undefined) return undefined
    return checksSvgByTokenId.get(b.tokenId) ?? pathImages.checksSvgByTokenId.get(b.tokenId)
  }

  const caption =
    tab === 'buy' ? 'one single, bought outright' : tab === 'compose' ? 'the cheapest listed set that merges into one' : address ? 'yours, plus the cheapest pieces to finish it' : 'connect a wallet to fill this in'

  return (
    <section className="cm-panel cm-board-panel" aria-labelledby={`${idBase}-h`}>
      <div className="cm-board-head">
        <h2 id={`${idBase}-h`}>The 64-unit board</h2>
        <p className="cm-panel-desc">
          One cell is one 80-check. Merging halves the count each time, so 64 cells make one single, however you fill them.
        </p>
      </div>

      <BoardTabs value={tab} onChange={t => { setTab(t); setHighlight(null) }} idBase={idBase} />

      <div className="cm-board-layout" id={`${idBase}-panel`} role="tabpanel" aria-labelledby={`${idBase}-tab-${tab}`}>
        <UnitBoard
          key={tab}
          blocks={blocks}
          highlightKey={highlight}
          onHover={setHighlight}
          labelFor={labelFor}
          colorFor={colorFor}
          svgFor={svgFor}
          tagFor={b => (b.kind === 'owned' ? 'yours' : `${b.key.split('-')[0]}${b.key.includes('editions') ? 'e' : ''}`)}
          caption={caption}
        />

        <div className="cm-board-side">
          {tab === 'buy' && (
            <>
              <h3 className="cm-side-h">Buy one outright</h3>
              <p className="cm-compare-desc">The cheapest single Check listed right now fills the whole board.</p>
              <CheapestSingle
                price={snapshot.cheapestSinglePrice}
                tokenId={snapshot.cheapestSingleTokenId}
                isTokenWorks={snapshot.cheapestSingleIsTokenWorks}
              />
            </>
          )}
          {tab === 'compose' && combination && (
            <>
              <h3 className="cm-side-h">Compose one</h3>
              <p className="cm-compare-desc">The cheapest set of smaller pieces that merges into one single. Hover a tier to find it on the board.</p>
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
            </>
          )}
          {tab === 'path' && (
            <>
              <h3 className="cm-side-h">Your path to a single</h3>
              <MyPath
                address={address}
                path={path}
                loading={loading}
                error={error}
                onConnect={() => void openConnectModal()}
                highlightKey={highlight}
                onHover={setHighlight}
                singlePrice={snapshot.cheapestSinglePrice}
              />
            </>
          )}
        </div>
      </div>
    </section>
  )
}
