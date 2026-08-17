// apps/works/src/App.tsx
import { useState, useMemo, useEffect, useRef, useCallback } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router'
import { useAccount, useReadContracts } from 'wagmi'
import { formatEther } from 'viem'
import { Navbar } from './components/Navbar'
import { FilterBar, emptyFilters, matchesFilters, type Filters } from './components/FilterBar'
import { InfiniteGrid } from './components/InfiniteGrid'
import { useAllPermutations } from './useAllPermutations'
import type { PermutationResult } from './useAllPermutations'
import { usePermutationsDB, fetchCheckStructMap } from './usePermutationsDB'
import { hasSupabase, supabase, Footer } from '@checks-wiki/shared'
import { hasAlchemyKey } from './client'
import { parseIds, validateIds } from './utils'
import { tokenStrategyAbi, TOKEN_STRATEGY_ADDRESS } from './tokenStrategyAbi'
import { useWalletTracking } from './useWalletTracking'
import { useCuratedOutputs, type CuratedPermutationResult } from './useCuratedOutputs'
import { useMyLikedKeys, likedKey } from './useMyLikedKeys'
import { useLikeSummaries } from './useLikeSummaries'
import { useEnsNames, shortenAddress } from './useEnsResolver'
import type { LikeInfo } from './components/PermutationCard'
import { SearchPage } from './components/SearchPage'
import { FeedSkeleton } from './components/FeedSkeleton'
import { useAllChecksPermutations } from './useAllChecksPermutations'
import { useSiweSession } from './useSiweSession'
import { chargeCredits } from './chargeCredits'
import { useCreditBalance } from './useCreditBalance'
import { usePricing } from './usePricing'
import { FundingPrompt } from './components/FundingPrompt'
import type { LockReason } from './components/LockedRecipePanel'
import { useTransientMessage } from './useTransientMessage'
import { TransientBanner } from './components/TransientBanner'

type FeedSource = 'token-works' | 'opensea'

export default function App() {
  const dbMode = hasSupabase()
  const { address, isConnected } = useAccount()
  useWalletTracking(address, isConnected)
  const siwe = useSiweSession()
  const credits = useCreditBalance(isConnected ? address : undefined)
  const { prices } = usePricing()
  const [fundingPrompt, setFundingPrompt] = useState<{ actionType: 'search_query' | 'recipe_view'; priceCredits: number } | null>(null)
  const [recipeGateError, setRecipeGateError] = useTransientMessage()
  // Shown inside LockedRecipePanel rather than as a banner, so it persists
  // while the panel is open instead of fading out from under the user.
  const [recipeGateLockError, setRecipeGateLockError] = useState('')

  // ── View mode — derived from the URL path ───────────────────────────────────
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()

  const viewMode: 'explore' | 'search' | 'curated' =
    pathname === '/curated' ? 'curated' : pathname === '/search' ? 'search' : 'explore'
  const feedSource: FeedSource = pathname === '/opensea' ? 'opensea' : 'token-works'
  const [walletOnly, setWalletOnly] = useState(false)

  // Clicking "Explore" returns to whichever source the user last browsed
  const lastExploreSource = useRef<FeedSource>(feedSource)
  useEffect(() => {
    if (viewMode === 'explore') lastExploreSource.current = feedSource
  }, [viewMode, feedSource])

  const handleViewModeChange = useCallback((mode: 'explore' | 'search' | 'curated') => {
    navigate(mode === 'explore'
      ? (lastExploreSource.current === 'opensea' ? '/opensea' : '/')
      : `/${mode}`)
  }, [navigate])

  const handleFeedSourceChange = useCallback((v: FeedSource) => {
    navigate(v === 'opensea' ? '/opensea' : '/')
  }, [navigate])

  // ── Chain mode state ──────────────────────────────────────────────────────
  const [idsRaw, setIdsRaw] = useState('')
  const [validationError, setValidationError] = useState('')
  const { state: chainState, preview } = useAllPermutations()

  // ── Shared filter state ───────────────────────────────────────────────────
  const [filters, setFilters] = useState<Filters>(emptyFilters())

  // ── URL ⇄ state sync ──────────────────────────────────────────────────────
  // Read once on first render: URL is the source of truth for a shared link.
  const didInitFromUrl = useRef(false)
  useEffect(() => {
    if (didInitFromUrl.current) return
    didInitFromUrl.current = true
    const f = emptyFilters()
    f.checks    = searchParams.get('checks')   ?? ''
    f.colorBand = searchParams.get('band')     ?? ''
    f.gradient  = searchParams.get('gradient') ?? ''
    f.speed     = searchParams.get('speed')    ?? ''
    f.shift     = searchParams.get('shift')    ?? ''
    f.priceMin  = searchParams.get('pmin')     ?? ''
    f.priceMax  = searchParams.get('pmax')     ?? ''
    const idsParam = searchParams.get('ids')
    if (idsParam) f.selectedIds = idsParam.split(',').filter(s => /^\d+$/.test(s))
    setFilters(f)
    if (searchParams.get('mine') === '1') setWalletOnly(true)
  }, [searchParams])

  // Write back on change (replace — filter tweaks shouldn't pile up history).
  // Only touches its own keys, so `recipe` survives untouched.
  useEffect(() => {
    if (!didInitFromUrl.current) return
    setSearchParams(prev => {
      const next = new URLSearchParams(prev)
      const setOrDel = (k: string, v: string) => { if (v) next.set(k, v); else next.delete(k) }
      setOrDel('checks',   filters.checks)
      setOrDel('band',     filters.colorBand)
      setOrDel('gradient', filters.gradient)
      setOrDel('speed',    filters.speed)
      setOrDel('shift',    filters.shift)
      setOrDel('ids',      filters.selectedIds.join(','))
      setOrDel('pmin',     filters.priceMin)
      setOrDel('pmax',     filters.priceMax)
      setOrDel('mine',     walletOnly ? '1' : '')
      return next.toString() === prev.toString() ? prev : next
    }, { replace: true })
  }, [filters, walletOnly, setSearchParams])

  // Recipe deep link: ?recipe=k1,b1,k2,b2 opens that output's tree panel
  const recipeParam = searchParams.get('recipe')
  const initialRecipeIds = useMemo(() => {
    if (!recipeParam) return null
    const parts = recipeParam.split(',')
    return parts.length === 4 && parts.every(p => /^\d+$/.test(p)) ? parts : null
  }, [recipeParam])

  const handleSelectedRecipeChange = useCallback((tokenIds: string[] | null) => {
    setSearchParams(prev => {
      const next = new URLSearchParams(prev)
      if (tokenIds) next.set('recipe', tokenIds.join(','))
      else next.delete('recipe')
      return next.toString() === prev.toString() ? prev : next
    }, { replace: true })
  }, [setSearchParams])

  // ── DB / Token Works feed ─────────────────────────────────────────────────
  const { state: dbState, loadRandom, shuffle: shuffleDB } = usePermutationsDB()

  useEffect(() => {
    if (!dbMode || viewMode !== 'explore') return
    loadRandom()
  }, [dbMode, viewMode])   // eslint-disable-line react-hooks/exhaustive-deps

  // ── Market (OpenSea) feed — loaded on demand when the OpenSea source is selected ──
  const { state: allChecksState, load: loadAllChecks, shuffle: shuffleAllChecks } = useAllChecksPermutations()

  useEffect(() => {
    if (!dbMode || viewMode !== 'explore' || feedSource !== 'opensea') return
    if (allChecksState.permutations.length > 0 || allChecksState.loading) return
    loadAllChecks()
  }, [dbMode, viewMode, feedSource])   // eslint-disable-line react-hooks/exhaustive-deps

  // ── Curated mode ──────────────────────────────────────────────────────────
  const { state: curatedState, load: loadCurated } = useCuratedOutputs()

  // ── Like state ────────────────────────────────────────────────────────────
  const { likedKeys, setLikedKeys } = useMyLikedKeys(address?.toLowerCase())
  const { summaries, setSummaries, refresh: refreshSummaries } = useLikeSummaries(dbMode)

  // Resolved once over the distinct curator set (a handful of wallets across
  // every like), not per card — the grid renders hundreds of cards.
  const curatorWallets = useMemo(
    () => [...summaries.values()].map(s => s.firstCurator).filter((w): w is string => !!w),
    [summaries]
  )
  const curatorNames = useEnsNames(curatorWallets)

  useEffect(() => {
    if (!dbMode || viewMode !== 'curated') return
    loadCurated(filters, walletOnly, address?.toLowerCase())
  }, [dbMode, viewMode, walletOnly, filters.checks, filters.colorBand, filters.gradient, filters.speed, filters.shift])  // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!curatedState.outputs.length) return
    const newLiked = new Set(likedKeys)
    // Merge rather than replace: the curated page is filtered and paged, so its
    // rows are a subset of what get_like_summaries() already loaded for the
    // other feeds. Replacing would drop counts off Explore cards.
    const merged = new Map(summaries)
    for (const o of curatedState.outputs) {
      const [k1, b1, k2, b2] = o.def.tokenIds!
      const key = likedKey(k1, b1, k2, b2)
      const curated = o as CuratedPermutationResult
      merged.set(key, { likeCount: curated.likeCount, firstCurator: curated.firstCurator })
      if (curated.userLiked) newLiked.add(key)
    }
    setSummaries(merged)
    setLikedKeys(newLiked)
  }, [curatedState.outputs])  // eslint-disable-line react-hooks/exhaustive-deps

  // ── Chain mode handlers ───────────────────────────────────────────────────
  const ids = useMemo(() => parseIds(idsRaw), [idsRaw])

  function handlePreview() {
    const err = validateIds(ids, hasAlchemyKey())
    setValidationError(err)
    if (err) return
    setFilters(emptyFilters())
    preview(ids)
  }

  function handleShuffle() {
    if (viewMode === 'explore') {
      if (feedSource === 'opensea') shuffleAllChecks()
      else shuffleDB()
    }
  }

  async function handleToggleLike(result: PermutationResult, source: 'explore' | 'curated' | 'search' | 'patterns') {
    if (!address || !supabase) return
    const [k1, b1, k2, b2] = result.def.tokenIds!
    const key = likedKey(k1, b1, k2, b2)
    const wallet = address.toLowerCase()
    const rpcSource = source === 'search' || source === 'patterns' ? source : feedSource // 'token-works' or 'opensea' for explore and curated

    const wasLiked = likedKeys.has(key)
    const prev     = summaries.get(key)
    const prevCount = prev?.likeCount ?? 0
    setLikedKeys(prevKeys => {
      const next = new Set(prevKeys)
      if (wasLiked) next.delete(key); else next.add(key)
      return next
    })
    setSummaries(prevMap => {
      const next = new Map(prevMap)
      const count = wasLiked ? Math.max(0, prevCount - 1) : prevCount + 1
      if (count === 0) next.delete(key)
      // Liking a recipe nobody had liked makes you its first curator.
      else next.set(key, { likeCount: count, firstCurator: prev?.firstCurator ?? wallet })
      return next
    })

    const attrs = result.nodeAbcd.attributes
    const getAttr = (t: string) => attrs.find(a => a.trait_type === t)?.value as string | undefined

    let p_k1_struct = null
    let p_b1_struct = null
    let p_k2_struct = null
    let p_b2_struct = null

    if (!wasLiked && source !== 'curated') {
      const structMap = await fetchCheckStructMap([k1, b1, k2, b2].map(Number))
      p_k1_struct = structMap.get(parseInt(k1)) ?? null
      p_b1_struct = structMap.get(parseInt(b1)) ?? null
      p_k2_struct = structMap.get(parseInt(k2)) ?? null
      p_b2_struct = structMap.get(parseInt(b2)) ?? null
    }

    const { error } = await supabase.rpc('toggle_like', {
      p_keeper_1_id:     parseInt(k1),
      p_burner_1_id:     parseInt(b1),
      p_keeper_2_id:     parseInt(k2),
      p_burner_2_id:     parseInt(b2),
      p_wallet:          wallet,
      p_source:          rpcSource,
      p_abcd_checks:     parseInt(getAttr('Checks') ?? '0'),
      p_abcd_color_band: getAttr('Color Band') ?? '',
      p_abcd_gradient:   getAttr('Gradient') ?? '',
      p_abcd_speed:      getAttr('Speed') ?? '',
      p_abcd_shift:      getAttr('Shift') ?? null,
      p_k1_struct,
      p_b1_struct,
      p_k2_struct,
      p_b2_struct,
    })

    if (error) {
      setLikedKeys(prevKeys => {
        const next = new Set(prevKeys)
        if (wasLiked) next.add(key); else next.delete(key)
        return next
      })
      setSummaries(prevMap => {
        const next = new Map(prevMap)
        if (prev) next.set(key, prev); else next.delete(key)
        return next
      })
      console.error('toggle_like failed:', error)
      return
    }

    // Settles attribution the optimistic path can't compute: when the first
    // curator unlikes a recipe others still like, credit moves to the earliest
    // remaining liker, and only the server knows who that is.
    refreshSummaries()
  }

  // Lazy import keeps AppKit's ~1.6 MB modal chunk out of the entry bundle —
  // see the note atop appkit.ts.
  async function openConnectModal() {
    const { openWalletModal } = await import('./appkit')
    await openWalletModal('Connect')
  }

  function getLikeInfo(result: PermutationResult, source: 'explore' | 'curated' | 'search' | 'patterns' = viewMode as 'explore' | 'curated' | 'search'): LikeInfo | undefined {
    if (!dbMode) return undefined
    const isCurated = source === 'curated'
    const [k1, b1, k2, b2] = result.def.tokenIds ?? []
    if (!k1 || !b1 || !k2 || !b2) return undefined
    const key = likedKey(k1, b1, k2, b2)
    const summary = summaries.get(key)
    const curator = summary?.firstCurator
    return {
      isLiked: likedKeys.has(key),
      // Counts everywhere, not just on the curated page: seeing that others
      // already found a recipe is the point of the count.
      likeCount:    summary?.likeCount ?? (isCurated ? 0 : undefined),
      firstCurator: curator,
      curatorLabel: curator ? curatorNames.get(curator) ?? shortenAddress(curator) : undefined,
      // Curated cards keep the heart pinned; elsewhere a card that already has
      // likes shows it too, so a found recipe reads as found without a hover.
      alwaysShow: isCurated || (summary?.likeCount ?? 0) > 0,
      canLike:    isConnected,
      // Disconnected is no longer a dead click — it's the natural moment to ask
      // for a wallet, the same way TreePanel's mint button does.
      onLike: isConnected ? () => handleToggleLike(result, source) : openConnectModal,
    }
  }

  // Charges recipe_view credits before a card's TreePanel is allowed to open.
  // Passed as InfiniteGrid's onBeforeSelect for Curated and the OpenSea feed;
  // the Token Works feed never passes it, so its reveal stays free/instant.
  // (Search and Patterns run their own copies of this gate.)
  // chargingRef is a synchronous re-entrancy guard (same pattern as
  // SearchPage.tsx's submittingRef): a rapid double-click on a curated card
  // fires two concurrent onBeforeSelect calls before either awaited call
  // resolves, and since both ultimately land on the same card index the
  // user would only ever see one TreePanel open — masking a double charge.
  // A ref (not state) is required since it must block the second call
  // synchronously, within the same tick, before any await yields.
  const chargingRef = useRef(false)
  // Returns true to open the panel, or a LockReason that opens
  // LockedRecipePanel explaining what is required. It never opens a wallet
  // modal itself — the panel's button does that, once the user asks for it.
  async function chargeForRecipeView(): Promise<true | LockReason> {
    // A concurrent click is not a lock state; swallow it as before.
    if (chargingRef.current) return 'error'
    chargingRef.current = true
    try {
      setRecipeGateError('')
      if (!isConnected || !address) return 'needs-wallet'

      const sessionToken = await siwe.ensureSignedIn()
      if (!sessionToken) {
        setRecipeGateLockError('Sign the wallet prompt to continue.')
        return 'error'
      }
      // One idempotency key per invocation of this gate (see chargeCredits.ts) —
      // dedups against a lost response for THIS attempt without needing any
      // client-side retry logic (there is none here beyond the user re-clicking,
      // which is a new invocation and correctly gets a new key).
      const idempotencyKey = crypto.randomUUID()
      const charge = await chargeCredits(address, sessionToken, 'recipe_view', idempotencyKey)
      if (!charge.success) {
        if (charge.message === 'insufficient_balance') return 'needs-credits'
        setRecipeGateLockError(`Couldn't charge for this recipe view (${charge.message}).`)
        return 'error'
      }
      credits.refresh()
      setRecipeGateLockError('')
      return true
    } finally {
      chargingRef.current = false
    }
  }

  // ── Derive display values ─────────────────────────────────────────────────
  const isExploreMode    = dbMode && viewMode === 'explore'
  const isSearchMode     = dbMode && viewMode === 'search'
  const isCuratedMode    = dbMode && viewMode === 'curated'
  // Opening a recipe costs credits on Curated and on the OpenSea feed. Token
  // Works stays free: it is the default landing view, and putting a paywall on
  // the first thing a visitor clicks would gate the product on a wallet before
  // anyone has seen what it does.
  const chargesRecipeView = isCuratedMode || (isExploreMode && feedSource === 'opensea')

  // Feed for the Explore tab
  const feedPermutations = useMemo<PermutationResult[]>(() => {
    if (feedSource === 'opensea') return allChecksState.permutations
    return dbState.permutations
  }, [feedSource, dbState.permutations, allChecksState.permutations])

  const permutations = isCuratedMode
    ? curatedState.outputs
    : isExploreMode
      ? feedPermutations
      : dbMode ? feedPermutations : chainState.permutations

  const isLoading = isCuratedMode
    ? curatedState.loading
    : isExploreMode
      ? (feedSource === 'opensea' ? allChecksState.loading : dbState.loading)
      : dbMode ? dbState.loading : chainState.permutations.some(p => p.nodeAbcd.loading)

  // ── Price filter ──────────────────────────────────────────────────────────
  // Token Works: prices from TokenStrategy contract (on-chain, bigint wei)
  // OpenSea:     prices from DB total_cost column (ETH float, pre-summed)
  const priceFilterEnabled = dbMode && isExploreMode && feedSource === 'token-works'

  const uniqueTokenIds = useMemo(() => {
    if (!priceFilterEnabled) return []
    const set = new Set<string>()
    for (const p of permutations) {
      for (const id of p.def.tokenIds ?? []) set.add(id)
    }
    return Array.from(set)
  }, [priceFilterEnabled, permutations])

  const { data: priceResults } = useReadContracts({
    contracts: uniqueTokenIds.map(id => ({
      address: TOKEN_STRATEGY_ADDRESS,
      abi: tokenStrategyAbi,
      functionName: 'nftForSale' as const,
      args: [BigInt(id)] as const,
    })),
    query: { enabled: priceFilterEnabled && uniqueTokenIds.length > 0 },
  })

  const tokenPriceMap = useMemo(() => {
    const map = new Map<string, bigint>()
    if (!priceResults) return map
    uniqueTokenIds.forEach((id, i) => {
      const r = priceResults[i]?.result as bigint | undefined
      if (r !== undefined) map.set(id, r)
    })
    return map
  }, [priceResults, uniqueTokenIds])

  const priceRange = useMemo(() => {
    if (!tokenPriceMap.size) return undefined
    let minCost = Infinity, maxCost = -Infinity
    for (const p of permutations) {
      const tids = p.def.tokenIds
      if (!tids || tids.length !== 4) continue
      const prices = tids.map(id => tokenPriceMap.get(id))
      if (!prices.every(p => p !== undefined)) continue
      const total = prices.reduce((sum, p) => sum + Number(formatEther(p!)), 0)
      minCost = Math.min(minCost, total)
      maxCost = Math.max(maxCost, total)
    }
    if (minCost === Infinity) return undefined
    return { min: minCost, max: maxCost }
  }, [tokenPriceMap, permutations])

  // OpenSea price range — derived directly from total_cost (ETH, pre-summed in DB)
  const openSeaPriceRange = useMemo(() => {
    if (feedSource !== 'opensea' || !isExploreMode) return undefined
    let min = Infinity, max = -Infinity
    for (const p of feedPermutations) {
      if (p.total_cost == null) continue
      min = Math.min(min, p.total_cost)
      max = Math.max(max, p.total_cost)
    }
    return min === Infinity ? undefined : { min, max }
  }, [feedSource, isExploreMode, feedPermutations])

  const showFlags = permutations.map(p => {
    if (p.nodeAbcd.loading || p.nodeAbcd.error) return true
    const [p0, p1, p2, p3] = p.def.indices
    const tids = p.def.tokenIds ?? [ids[p0], ids[p1], ids[p2], ids[p3]]
    if (!matchesFilters(p.nodeAbcd.attributes, filters, tids)) return false
    if (filters.priceMin || filters.priceMax) {
      if (p.fromTokenWorks === false) {
        // OpenSea: use pre-summed total_cost (ETH)
        if (p.total_cost != null) {
          if (filters.priceMin && parseFloat(filters.priceMin) > p.total_cost) return false
          if (filters.priceMax && parseFloat(filters.priceMax) < p.total_cost) return false
        }
      } else if (tids.length === 4) {
        // Token Works: sum from TokenStrategy contract (wei)
        const prices = tids.map(id => tokenPriceMap.get(id))
        if (prices.every(p => p !== undefined)) {
          const total = prices.reduce((sum, p) => sum + Number(formatEther(p!)), 0)
          if (filters.priceMin && parseFloat(filters.priceMin) > total) return false
          if (filters.priceMax && parseFloat(filters.priceMax) < total) return false
        }
      }
    }
    return true
  })

  const visibleCount = showFlags.filter(Boolean).length
  const visiblePermutations = permutations.filter((_, i) => showFlags[i])

  const navbarError = dbMode
    ? (dbState.error || allChecksState.error || '')
    : (validationError || (!hasAlchemyKey() ? 'VITE_ALCHEMY_API_KEY not set in frontend/.env' : ''))

  // The skeleton stands in only for a *first* load with nothing to show. Once
  // there are results, a filter change keeps them on screen rather than
  // replacing a populated grid with placeholders.
  const showSkeleton = dbMode && isLoading && permutations.length === 0
  // Errors take the banner slot when both want it — a failure outranks a wait.
  const showLoadingBanner = showSkeleton && !navbarError

  // Hidden under the skeleton: the filters describe results that don't exist
  // yet, and every control in them is a no-op until the feed lands.
  const showFilters = !showSkeleton && (isCuratedMode
    ? curatedState.outputs.length > 0 || curatedState.loading
    : isExploreMode
      ? feedPermutations.length > 0 || isLoading || feedSource === 'opensea'
      : permutations.length > 0)

  return (
    <>
      <Navbar
        ids={dbMode ? '' : idsRaw}
        loading={isLoading}
        onIdsChange={dbMode ? () => {} : setIdsRaw}
        onPreview={dbMode ? () => {} : handlePreview}
        dbMode={dbMode}
        viewMode={dbMode ? viewMode : undefined}
        onViewModeChange={dbMode ? handleViewModeChange : undefined}
      />
      {isSearchMode ? (
        // Rendered for everyone, connected or not: the form itself is the best
        // explanation of what Search does, and gating it behind an empty state
        // asked people to connect a wallet for something they couldn't see.
        // SearchPage handles the disconnected case at the submit button.
        <SearchPage
          getLikeInfo={dbMode ? (r, source) => getLikeInfo(r, source) : undefined}
        />
      ) : (
        <>
          {fundingPrompt && (
            <FundingPrompt
              actionType={fundingPrompt.actionType}
              priceCredits={fundingPrompt.priceCredits}
              receivingAddress={import.meta.env.VITE_CREDITS_RECEIVING_ADDRESS ?? ''}
              onClose={() => setFundingPrompt(null)}
            />
          )}
          <TransientBanner
            message={navbarError}
            className={`error-banner${showFilters ? ' error-banner--below-filter' : ''}`}
          />
          <TransientBanner
            message={recipeGateError}
            className={`error-banner${showFilters ? ' error-banner--below-filter' : ''}`}
          />
          {showLoadingBanner && (
            <div
              className={`loading-banner${showFilters ? ' loading-banner--below-filter' : ''}`}
              role="status"
            >
              <span className="loading-banner__bar" aria-hidden="true" />
              Loading {isCuratedMode ? 'curated checks' : feedSource === 'opensea' ? 'OpenSea permutations' : 'Token Works permutations'}…
            </div>
          )}
          {showFilters && (
            <FilterBar
              key={'default'}
              filters={filters}
              onChange={setFilters}
              visible={visibleCount}
              onShuffle={(!isCuratedMode && (isExploreMode || dbMode)) ? handleShuffle : undefined}
              permutations={visiblePermutations}
              curatedMode={isCuratedMode}
              walletOnly={walletOnly}
              onWalletOnlyChange={setWalletOnly}
              isConnected={isConnected}
              hideIdFilter={isCuratedMode}
              priceRange={feedSource === 'opensea' ? openSeaPriceRange : priceRange}
              feedSource={isExploreMode ? feedSource : undefined}
              onFeedSourceChange={isExploreMode ? handleFeedSourceChange : undefined}
            />
          )}
          {isCuratedMode && !curatedState.loading && curatedState.outputs.length === 0 && (
            <div style={{ textAlign: 'center', padding: '4rem 1rem', color: '#666' }}>
              {walletOnly ? "You haven't liked any outputs yet." : 'No curated outputs yet. Be the first to like one!'}
            </div>
          )}
          {isExploreMode && feedSource === 'opensea' && !allChecksState.loading && allChecksState.permutations.length === 0 && !allChecksState.error && (
            <div style={{ textAlign: 'center', padding: '4rem 1rem', color: '#666' }}>
              No fully purchasable combos right now — prices refresh hourly as listings change on OpenSea.
            </div>
          )}
          {showSkeleton ? (
            <FeedSkeleton
              viewportClass={`grid-viewport${
                showFilters ? ' grid-viewport--with-filters' : ''
              }${(navbarError || showLoadingBanner) ? ' grid-viewport--with-error' : ''}`}
            />
          ) : (
          <InfiniteGrid
            permutations={permutations}
            ids={ids}
            showFlags={showFlags}
            hasFilters={showFilters}
            hasError={!!navbarError}
            dbMode={dbMode}
            hideBuy={isExploreMode && feedSource !== 'token-works'}
            marketBuy={isExploreMode || isCuratedMode}
            filtersTall={false}
            getLikeInfo={dbMode ? getLikeInfo : undefined}
            tokenPriceMap={tokenPriceMap}
            initialSelectedIds={dbMode ? initialRecipeIds : null}
            onSelectedChange={dbMode ? handleSelectedRecipeChange : undefined}
            disableLoop={isCuratedMode}
            onBeforeSelect={chargesRecipeView ? chargeForRecipeView : undefined}
            lockedPanelProps={{
              priceCredits: prices.recipe_view,
              errorMessage: recipeGateLockError,
              onConnect: openConnectModal,
              onBuyCredits: (actionType, priceCredits) => setFundingPrompt({ actionType, priceCredits }),
            }}
          />
          )}
          {/* The corner chip is for a background refresh over results already on
              screen. During a first load the skeleton and banner say it better. */}
          {(dbMode && isLoading && !showSkeleton) && (
            <div style={{
              position: 'fixed', bottom: '1rem', right: '1rem',
              background: '#1a1a1a', border: '1px solid #333', borderRadius: '3px',
              padding: '0.35rem 0.75rem', fontSize: '0.75rem', color: '#888',
              zIndex: 50,
            }}>
              Loading…
            </div>
          )}
        </>
      )}
      <Footer />
    </>
  )
}
