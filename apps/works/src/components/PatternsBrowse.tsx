// apps/works/src/components/PatternsBrowse.tsx
import { useState, useRef, useEffect, type ReactNode } from 'react'
import { useAccount } from 'wagmi'
import { loadLayoutRecipes, type PatternLayout } from '../usePatternLayouts'
import { InfiniteGrid } from './InfiniteGrid'
import { SearchBackground } from './SearchPage'
import { PatternComposer } from './PatternComposer'
import { PatternPaintGrid, MIN_CELLS_FOR_RESULTS } from './PatternPaintGrid'
import type { PermutationResult } from '../useAllPermutations'
import type { LikeInfo } from './PermutationCard'
import { useSiweSession } from '../useSiweSession'
import { describeUnlockFailure, openRecipe } from '../recipes'
import { useCreditBalance } from '../useCreditBalance'
import { usePricing } from '../usePricing'
import { FundingPrompt } from './FundingPrompt'
import { ConnectToSearchButton } from './ConnectToSearchButton'
import { useTransientMessage } from '../useTransientMessage'
import { TransientBanner } from './TransientBanner'

interface PatternsBrowseProps {
  tabs: ReactNode
  getLikeInfo?: (result: PermutationResult) => LikeInfo | undefined
  // Reuses SearchPage's own already-fetched background SVGs rather than
  // fetching a second, separate copy — switching into Patterns then shows
  // whatever's already loaded instantly instead of starting from blank.
  bgSvgs: string[]
  bgLoading?: boolean
}

export function PatternsBrowse({ tabs, getLikeInfo, bgSvgs, bgLoading }: PatternsBrowseProps) {
  const [cells, setCells]         = useState<number[]>([])
  const [selected, setSelected]   = useState<PatternLayout | null>(null)
  const [recipes, setRecipes]     = useState<PermutationResult[]>([])
  const [recipesLoading, setRecipesLoading] = useState(false)

  const { address, isConnected } = useAccount()
  const siwe = useSiweSession()
  const credits = useCreditBalance(isConnected ? address : undefined)
  const { prices } = usePricing()
  const [fundingPrompt, setFundingPrompt] = useState<{ actionType: 'recipe_view' | 'pattern_query'; priceCredits: number } | null>(null)
  const [chargeError, setChargeError] = useTransientMessage()

  // Mirrors SearchPage's own gridTop measurement so InfiniteGrid sits flush
  // under the fixed detail bar, exactly like the ids/wallet results view.
  const fixedBarRef = useRef<HTMLDivElement>(null)
  const [gridTop, setGridTop] = useState(88)
  useEffect(() => {
    if (!selected || !fixedBarRef.current) return
    setGridTop(Math.round(fixedBarRef.current.getBoundingClientRect().bottom))
  }, [selected])

  function toggleCell(i: number) {
    setCells(prev => prev.includes(i) ? prev.filter(c => c !== i) : [...prev, i].sort((a, b) => a - b))
  }

  // openingRef is a synchronous re-entrancy guard (same pattern as
  // App.tsx's chargingRef / SearchPage.tsx's submittingRef): a rapid
  // double-click on a layout card fires two concurrent openLayout calls
  // before either awaited call resolves, which would otherwise trigger two
  // separate pattern_query charges for what the user experienced as one
  // click. A ref (not state) is required since it must block the second
  // call synchronously, within the same tick, before any await yields.
  const openingRef = useRef(false)
  async function openLayout(layout: PatternLayout) {
    if (openingRef.current) return
    openingRef.current = true
    try {
      setChargeError('')
      if (!isConnected || !address) {
        setChargeError("Connect a wallet to view this layout's recipes.")
        return
      }
      const sessionToken = await siwe.ensureSignedIn()
      if (!sessionToken) {
        setChargeError('Sign the wallet prompt to continue.')
        return
      }
      // One idempotency key per invocation of openLayout (see chargeCredits.ts)
      // — dedups against a lost response for THIS attempt; a fresh manual
      // re-click is a new invocation and correctly gets a new key.
      const idempotencyKey = crypto.randomUUID()
      // Charge and fetch are one server-side call (pattern-recipes), so the
      // recipes can't be read without paying.
      setRecipesLoading(true)
      const result = await loadLayoutRecipes(layout, { walletAddress: address, sessionToken, idempotencyKey })
      setRecipesLoading(false)
      if (!result.success) {
        if (result.message === 'insufficient_balance') {
          setFundingPrompt({ actionType: 'pattern_query', priceCredits: prices.pattern_query })
        } else {
          setChargeError(`Couldn't open this pattern (${result.message}).`)
        }
        return
      }
      credits.refresh()

      setSelected(layout)
      setRecipes(result.recipes)
    } finally {
      openingRef.current = false
    }
  }

  // Opening one specific recipe's detail (TreePanel) within an already-open
  // layout's match list costs an additional recipe_view (0.25), on top of
  // the pattern_query charge already paid to reveal that list.
  const recipeOpeningRef = useRef(false)
  async function chargeForRecipeView(perm: PermutationResult): Promise<boolean | PermutationResult> {
    if (recipeOpeningRef.current) return false
    recipeOpeningRef.current = true
    try {
      setChargeError('')
      if (!isConnected || !address) {
        setChargeError('Connect a wallet to view this recipe.')
        return false
      }
      const sessionToken = await siwe.ensureSignedIn()
      if (!sessionToken) {
        setChargeError('Sign the wallet prompt to continue.')
        return false
      }
      // Pattern recipes are sealed handles: the server charges and returns the
      // recipe in one call.
      const opened = await openRecipe(perm, { walletAddress: address, sessionToken })
      if (!opened.ok) {
        if (opened.message === 'insufficient_balance') {
          setFundingPrompt({ actionType: 'recipe_view', priceCredits: prices.recipe_view })
        } else {
          setChargeError(describeUnlockFailure(opened.message))
        }
        return false
      }
      credits.refresh()
      return opened.result
    } finally {
      recipeOpeningRef.current = false
    }
  }

  // ── Detail view: same fixed-bar + InfiniteGrid chrome the ids/wallet
  // results view uses, once a search has been submitted ──────────────────
  if (selected) {
    return (
      <>
        <div className="search-fixed-bar" ref={fixedBarRef}>
          <button type="button" className="search-fixed-bar__edit" onClick={() => setSelected(null)}>← Back</button>
          <div className="search-fixed-bar__spacer" />
          <span className="filter-count pattern-recipe-count">
            {selected.minoritySize}-check minority · {selected.variety === 1 ? '1 color pair' : `${selected.variety} color pairs`} · {recipes.length >= selected.totalRecipes ? `all ${selected.totalRecipes} known recipes` : `${recipes.length} of ${selected.totalRecipes} known recipes`}
          </span>
        </div>
        {recipesLoading ? (
          <div className="pattern-status">Loading recipes…</div>
        ) : (
          <InfiniteGrid
            permutations={recipes}
            ids={[]}
            showFlags={recipes.map(() => true)}
            hasFilters={false}
            dbMode={true}
            hideBuy={true}
            topPx={gridTop}
            getLikeInfo={getLikeInfo}
            onBeforeSelect={chargeForRecipeView}
          />
        )}
      </>
    )
  }

  // ── Same centered card chrome (background canvas + searchpage__form) the
  // ids/wallet tabs use — the paint grid replaces their input field. Once
  // there are enough cells to search, results grow underneath instead of
  // replacing the panel, so the canvas stays put while you keep adjusting
  // your selection ────────────────────────────────────────────────────────
  // Painting the grid is free and open to everyone, but the matching layouts
  // underneath are the paid result — a disconnected visitor sees the tool and
  // the connect gate, never the answers.
  const hasResults = cells.length >= MIN_CELLS_FOR_RESULTS && isConnected
  return (
    <div className="pattern-browse-scroll">
      <div className="pattern-browse-hero">
        <SearchBackground svgs={bgSvgs} loading={bgLoading} />
        <div className="pattern-browse-panel">
          <div className="searchpage__form">
            {tabs}
            <PatternPaintGrid
              selected={cells}
              onToggle={toggleCell}
              onClear={() => setCells([])}
              connectSlot={isConnected ? undefined : <ConnectToSearchButton action="pattern_query" />}
            />
          </div>
        </div>
      </div>
      {hasResults && (
        <div className="pattern-browse-results-scroll">
          <div className="pattern-browse-results-below">
            <TransientBanner message={chargeError} className="pattern-status" />
            <PatternComposer selected={cells} onSelectLayout={openLayout} />
          </div>
        </div>
      )}
      {fundingPrompt && (
        <FundingPrompt
          actionType={fundingPrompt.actionType}
          priceCredits={fundingPrompt.priceCredits}
          receivingAddress={import.meta.env.VITE_CREDITS_RECEIVING_ADDRESS ?? ''}
          onClose={() => setFundingPrompt(null)}
        />
      )}
    </div>
  )
}
