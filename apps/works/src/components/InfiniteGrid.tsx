// apps/works/src/components/InfiniteGrid.tsx
import { useState, useRef, useEffect, useCallback, useMemo } from 'react'
import { PermutationCard, type LikeInfo } from './PermutationCard'
import { TreePanel } from './TreePanel'
import { LockedRecipePanel, type LockReason } from './LockedRecipePanel'
import { BlindMintFlow } from './BlindMintFlow'
import { compositeMintKind } from '../compositeMint'
import type { PermutationResult } from '../useAllPermutations'

const CARD     = 160
const GAP      = 12
const STEP     = CARD + GAP   // 172 px — distance between card origins
const MAX_COLS = 50            // cap columns so the grid stays ~50×50
const OVERSCAN = 2             // extra rows/cols to render beyond viewport edges

interface Props {
  permutations: PermutationResult[]
  ids: string[]
  showFlags: boolean[]
  hasFilters?: boolean
  hasError?: boolean
  dbMode?: boolean
  hideBuy?: boolean
  /** Opt-in for OpenSea (Seaport) minting. Separate from `hideBuy` on
   *  purpose: hideBuy still suppresses the Token Works quote here, and
   *  Curated's mixed-source recipes must NOT become mintable. */
  marketBuy?: boolean
  filtersTall?: boolean
  // Bounded lists (e.g. Curated) should render once, not tile/loop like the
  // effectively-infinite Explore permutation universe.
  disableLoop?: boolean
  getLikeInfo?: (result: PermutationResult) => LikeInfo | undefined
  tokenPriceMap?: Map<string, bigint>
  topPx?: number  // override grid-viewport top (pixels from viewport top)
  // Deep link: open the permutation with these 4 token IDs once the feed is in
  initialSelectedIds?: string[] | null
  // Reports the open panel's token IDs (null when closed) for URL mirroring
  onSelectedChange?: (tokenIds: string[] | null) => void
  // Optional gate awaited before a card click reveals TreePanel. Returning
  // false cancels the reveal. Undefined for consumers (Explore, Search) that
  // want the existing free/instant reveal behavior unchanged.
  /** `true` opens the panel, `false` silently does nothing (the original
   *  contract, still used by Search and Patterns, which show their own
   *  banners), and a LockReason opens LockedRecipePanel instead. */
  /** A locked card (one that holds a handle and not its tokens) cannot be
   *  opened by this component at all: the gate has to return the recipe it
   *  got from the server, and that is what the panel then shows. */
  onBeforeSelect?: (perm: PermutationResult) => Promise<boolean | LockReason | PermutationResult>
  /** Required alongside a reason-returning onBeforeSelect. */
  lockedPanelProps?: {
    priceCredits: number
    errorMessage?: string
    onConnect: () => void
    onBuyCredits: (actionType: 'recipe_view', priceCredits: number) => void
    /** The recipe behind a locked card, for buying the composite without
     *  unlocking it. Omitted where locked cards cannot be minted blind. */
    onMintUnlock?: (perm: PermutationResult) => Promise<PermutationResult | LockReason>
  }
}

// Stable identity for a permutation, independent of its position in
// `visible`. Used for selection state so an in-flight onBeforeSelect await
// (a wallet signature + charge, potentially many seconds) can't have its
// result attributed to the wrong card if `visible` gets recomputed (e.g.
// a filter change) while the gate is pending — see Fix 4 in the
// final-review-fix-report. tokenIds (db mode) is the precise key; def.label
// already uniquely encodes the index/token composition as a fallback for
// chain mode where tokenIds may be absent.
function permKey(p: PermutationResult): string {
  // A locked card has no token ids; its handle is the recipe's identity.
  if (p.locked && p.handle) return p.handle
  return p.def.tokenIds ? p.def.tokenIds.join(',') : p.def.label
}

export function InfiniteGrid({ permutations, ids, showFlags, hasFilters, hasError, dbMode, hideBuy, marketBuy, lockedPanelProps, filtersTall, getLikeInfo, tokenPriceMap, topPx, initialSelectedIds, onSelectedChange, disableLoop, onBeforeSelect }: Props) {
  const [selected, setSelected]   = useState<string | null>(null)
  const containerRef               = useRef<HTMLDivElement>(null)
  const [scroll, setScroll]        = useState({ x: 0, y: 0 })
  const rafRef                     = useRef(0)
  const prevTile                   = useRef({ w: 0, h: 0 })

  // The scroll container's size, measured when it mounts and whenever it
  // resizes. Held in state because the virtual window below is computed from
  // it during render, and a ref read there would not re-render on resize.
  const [viewport, setViewport] = useState<{ w: number; h: number } | null>(null)
  const resizeObserver = useRef<ResizeObserver | null>(null)
  const attachContainer = useCallback((el: HTMLDivElement | null) => {
    resizeObserver.current?.disconnect()
    resizeObserver.current = null
    containerRef.current = el
    if (!el) return
    const measure = () => setViewport(prev =>
      prev && prev.w === el.clientWidth && prev.h === el.clientHeight
        ? prev
        : { w: el.clientWidth, h: el.clientHeight })
    measure()
    resizeObserver.current = new ResizeObserver(measure)
    resizeObserver.current.observe(el)
  }, [])

  const visible = useMemo(
    () => permutations.filter((_, i) => showFlags[i]),
    [permutations, showFlags]
  )
  const N = visible.length

  // ── Deep-link bridge: token-ID selection ⇄ key-based selection ───────────
  // Apply the initial ?recipe= selection exactly once, after the feed arrives.
  const [lock, setLock] = useState<{ reason: LockReason; perm: PermutationResult } | null>(null)
  // Recipes the gate handed back for locked cards, by card key. The card in
  // the grid stays locked; this is what its panel shows.
  const [opened, setOpened] = useState<Map<string, PermutationResult>>(new Map())
  // Buying the composite from the locked panel, without unlocking the recipe.
  // Held separately from `selected` so the locked panel stays up behind the
  // mint modal — closing the modal must not reveal a recipe nobody paid for.
  const [buying, setBuying] = useState<PermutationResult | null>(null)
  const buyingKind = buying ? compositeMintKind(buying, { dbMode, hideBuy, marketBuy }) : null

  // Adjusted during render rather than in an effect: the selection is derived
  // from props that have just arrived, and an effect would paint the grid once
  // without it first.
  const [appliedInitial, setAppliedInitial] = useState(!initialSelectedIds)
  if (!appliedInitial && initialSelectedIds && N > 0) {
    setAppliedInitial(true)
    const match = visible.find(p =>
      p.def.tokenIds && p.def.tokenIds.join(',') === initialSelectedIds.join(',')
    )
    // No match means the recipe is gone from the feed. Nothing is selected, and
    // the mirror below drops the param once `appliedInitial` flips.
    if (match) setSelected(permKey(match))
  }

  // An empty feed has nothing to keep open.
  if (N === 0 && selected !== null) setSelected(null)

  // Mirror open/close up for URL sync (skip while a deep link is still pending)
  const selectedPermForSync = selected !== null ? visible.find(p => permKey(p) === selected) ?? null : null
  useEffect(() => {
    if (!onSelectedChange || !appliedInitial) return
    onSelectedChange(selectedPermForSync?.def.tokenIds ?? null)
  }, [selectedPermForSync, onSelectedChange, appliedInitial])

  // Fixed-width grid capped at MAX_COLS — gives a ~50×50 layout for 2500 items
  const cols = N > 0 ? Math.min(MAX_COLS, Math.ceil(Math.sqrt(N))) : 1
  const rows = N > 0 ? Math.ceil(N / cols) : 1

  // Seamless tile: distance from last card edge to first card of next tile = GAP
  // tileW = cols * STEP  →  gap between tiles = STEP - CARD = GAP  ✓
  const tileW = cols * STEP
  const tileH = rows * STEP

  const shouldLoop = !disableLoop && N >= 25

  // On tile-dimension change, preserve the user's offset from center-tile origin.
  // First load (prevTile = {0,0}) just centers.
  // N → 0 resets so the next load re-centers.
  useEffect(() => {
    if (N === 0) { prevTile.current = { w: 0, h: 0 }; return }
    if (!shouldLoop) return
    const c = containerRef.current
    if (!c) return
    const { w: pw, h: ph } = prevTile.current
    const offsetX = pw ? c.scrollLeft - pw : 0
    const offsetY = ph ? c.scrollTop  - ph : 0
    prevTile.current = { w: tileW, h: tileH }
    requestAnimationFrame(() => {
      c.scrollLeft = tileW + offsetX
      c.scrollTop  = tileH + offsetY
      setScroll({ x: tileW + offsetX, y: tileH + offsetY })
    })
  }, [shouldLoop, tileW, tileH, N])

  // One path for a card click and for the locked panel's retry. `clicked` is
  // captured by the caller: `visible` may be recomputed while the gate's
  // signature or charge is pending, so an index could point elsewhere by the
  // time it resolves. permKey(clicked) stays correct.
  async function selectCard(clicked: PermutationResult, fromRetry = false) {
    const key = permKey(clicked)
    if (onBeforeSelect) {
      const proceed = await onBeforeSelect(clicked)
      if (typeof proceed === 'object') {
        setOpened(prev => new Map(prev).set(key, proceed))
      } else if (proceed !== true) {
        // A reason means "explain why"; plain false keeps the original silent
        // behaviour for callers with banners. A retry that fails silently
        // leaves the panel as it was.
        if (proceed !== false) setLock({ reason: proceed, perm: clicked })
        else if (!fromRetry) setLock(null)
        return
      } else if (clicked.locked) {
        // The gate said yes but returned no recipe. There is nothing to show.
        return
      }
      setLock(null)
    } else if (clicked.locked) {
      return
    }
    setSelected(key)
  }

  // Buying the composite from the locked panel. A locked card's tokens come
  // from the server; any other card already has them.
  async function buyComposite(perm: PermutationResult) {
    if (!perm.locked) { setBuying(perm); return }
    const unlock = lockedPanelProps?.onMintUnlock
    if (!unlock) return
    const resolved = await unlock(perm)
    if (typeof resolved === 'object') setBuying(resolved)
    else setLock({ reason: resolved, perm })
  }

  function handleBackdropClick(e: React.MouseEvent<HTMLDivElement>) {
    if (selected === null) return
    const target = e.target as Element
    if (!target.closest('.perm-card')) setSelected(null)
  }

  // Torus teleport — rAF throttled so it fires at most once per frame
  const handleScroll = useCallback(() => {
    if (!shouldLoop) return
    if (rafRef.current) return
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0
      const c = containerRef.current
      if (!c || !tileW || !tileH) return
      let sx = c.scrollLeft, sy = c.scrollTop, moved = false
      if      (sx <  tileW)      { sx += tileW; moved = true }
      else if (sx >= 2 * tileW)  { sx -= tileW; moved = true }
      if      (sy <  tileH)      { sy += tileH; moved = true }
      else if (sy >= 2 * tileH)  { sy -= tileH; moved = true }
      if (moved) { c.scrollLeft = sx; c.scrollTop = sy }
      setScroll({ x: c.scrollLeft, y: c.scrollTop })
    })
  }, [shouldLoop, tileW, tileH])

  if (N === 0) return null

  // The panel shows the card's recipe: the card itself when it holds its
  // tokens, or what the gate returned for it when it is locked. A locked card
  // with nothing returned has no panel.
  const selectedCard = selected !== null ? visible.find(p => permKey(p) === selected) ?? null : null
  const selectedPerm = selectedCard
    ? opened.get(selected!) ?? (selectedCard.locked ? null : selectedCard)
    : null

  // No button for a mint that could not happen: a locked card also needs a way
  // to fetch its tokens.
  const canBuyComposite = (perm: PermutationResult) =>
    !!compositeMintKind(perm, { dbMode, hideBuy, marketBuy }) && (!perm.locked || !!lockedPanelProps?.onMintUnlock)

  const viewportClass = `grid-viewport${
    hasFilters
      ? filtersTall
        ? ' grid-viewport--with-filters-tall'
        : ' grid-viewport--with-filters'
      : ''
  }${hasError ? ' grid-viewport--with-error' : ''}`

  // ── Small grid (N < 25): no looping, plain CSS grid ─────────────────────
  if (!shouldLoop) {
    return (
      <>
        <div
          className={viewportClass}
          style={topPx !== undefined ? { top: topPx } : undefined}
          ref={attachContainer}
          onClick={handleBackdropClick}
        >
          <div style={{
            display: 'grid',
            gridTemplateColumns: `repeat(${cols}, ${CARD}px)`,
            gap: GAP,
            padding: GAP,
          }}>
            {visible.map((perm, i) => (
              <PermutationCard
                key={perm.def.label + '-' + i}
                result={perm}
                visible={true}
                onClick={() => { void selectCard(perm) }}
                likeInfo={getLikeInfo?.(perm)}
              />
            ))}
          </div>
        </div>
        {lock && lockedPanelProps && (
          <LockedRecipePanel
            reason={lock.reason}
            priceCredits={lockedPanelProps.priceCredits}
            errorMessage={lockedPanelProps.errorMessage}
            onConnect={lockedPanelProps.onConnect}
            onBuyCredits={lockedPanelProps.onBuyCredits}
            onBuyComposite={canBuyComposite(lock.perm) ? () => { void buyComposite(lock.perm) } : undefined}
            buyPriceEth={lock.perm.total_cost}
            dismissible={!buying}
            onRetry={() => { void selectCard(lock.perm, true) }}
            onClose={() => setLock(null)}
          />
        )}
        {!lock && selectedPerm && (
          <TreePanel result={selectedPerm} ids={ids} onClose={() => setSelected(null)} dbMode={dbMode} hideBuy={hideBuy} marketBuy={marketBuy} likeInfo={getLikeInfo?.(selectedPerm)} tokenPriceMap={tokenPriceMap} />
        )}
        {buying && buyingKind && (
          <BlindMintFlow result={buying} ids={ids} kind={buyingKind} onClose={() => setBuying(null)} />
        )}
      </>
    )
  }

  // ── Looping torus with virtual rendering ─────────────────────────────────
  // Only cards whose absolute position falls within scroll + overscan are
  // mounted.  For a 2500-item 50×50 grid the viewport shows ~11×5 = ~55 cards
  // instead of the 22 500 that full DOM rendering would require.
  const vpW = viewport?.w || window.innerWidth
  const errorOffset = hasError ? 32 : 0
  const defaultTop = topPx ?? (hasFilters ? (filtersTall ? 120 : 88) : 48)
  const vpH = viewport?.h || window.innerHeight - defaultTop - errorOffset

  const cards: React.ReactNode[] = []
  for (let tx = 0; tx < 3; tx++) {
    const tileX = tx * tileW
    const c0 = Math.max(0,        Math.floor((scroll.x - OVERSCAN * STEP - tileX) / STEP))
    const c1 = Math.min(cols - 1, Math.floor((scroll.x + vpW + OVERSCAN * STEP - tileX) / STEP))
    if (c0 > c1) continue

    for (let ty = 0; ty < 3; ty++) {
      const tileY = ty * tileH
      const r0 = Math.max(0,        Math.floor((scroll.y - OVERSCAN * STEP - tileY) / STEP))
      const r1 = Math.min(rows - 1, Math.floor((scroll.y + vpH + OVERSCAN * STEP - tileY) / STEP))
      if (r0 > r1) continue

      for (let col = c0; col <= c1; col++) {
        for (let row = r0; row <= r1; row++) {
          const i = row * cols + col
          if (i >= N) continue
          const perm = visible[i]
          cards.push(
            <div
              key={`${i}-${tx}-${ty}`}
              style={{
                position: 'absolute',
                left:   tileX + col * STEP,
                top:    tileY + row * STEP,
                width:  CARD,
                height: CARD,
              }}
            >
              <PermutationCard
                result={perm}
                visible={true}
                onClick={() => { void selectCard(perm) }}
                likeInfo={getLikeInfo?.(perm)}
              />
            </div>
          )
        }
      }
    }
  }

  return (
    <>
      <div
        className={viewportClass}
        style={topPx !== undefined ? { top: topPx } : undefined}
        ref={attachContainer}
        onScroll={handleScroll}
        onClick={handleBackdropClick}
      >
        <div style={{ position: 'relative', width: tileW * 3, height: tileH * 3 }}>
          {cards}
        </div>
      </div>
      {lock && lockedPanelProps && (
        <LockedRecipePanel
          reason={lock.reason}
          priceCredits={lockedPanelProps.priceCredits}
          errorMessage={lockedPanelProps.errorMessage}
          onConnect={lockedPanelProps.onConnect}
          onBuyCredits={lockedPanelProps.onBuyCredits}
          onBuyComposite={canBuyComposite(lock.perm) ? () => { void buyComposite(lock.perm) } : undefined}
          buyPriceEth={lock.perm.total_cost}
          dismissible={!buying}
          onRetry={() => { void selectCard(lock.perm, true) }}
          onClose={() => setLock(null)}
        />
      )}
      {!lock && selectedPerm && (
        <TreePanel result={selectedPerm} ids={ids} onClose={() => setSelected(null)} dbMode={dbMode} hideBuy={hideBuy} marketBuy={marketBuy} likeInfo={getLikeInfo?.(selectedPerm)} tokenPriceMap={tokenPriceMap} />
      )}
      {buying && buyingKind && (
        <BlindMintFlow result={buying} ids={ids} kind={buyingKind} onClose={() => setBuying(null)} />
      )}
    </>
  )
}
