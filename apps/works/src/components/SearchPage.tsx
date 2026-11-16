// apps/works/src/components/SearchPage.tsx
import { useState, useMemo, useCallback, useEffect, useRef, useLayoutEffect, memo } from 'react'
import { useAccount } from 'wagmi'
import { InfiniteGrid } from './InfiniteGrid'
import { TraitMultiSelect } from './TraitMultiSelect'
import { SearchInputTabs, type SearchInputMode } from './SearchInputTabs'
import { parseIds } from '../searchIds'
import { PatternsBrowse } from './PatternsBrowse'
import { CHECKS_PATH } from '../checksArtJS'
import {
  emptySearchFilters,
  hasActiveSearchFilters,
  countActiveSearchFilters,
  matchesSearchFilters,
  TRAIT_OPTIONS,
  type SearchFilters,
} from '../searchFilters'
import { useExplorePermutations } from '../useExplorePermutations'
import { useMyChecks } from '../useMyChecks'
import { useMyCheckPermutations } from '../useMyCheckPermutations'
import { useEnsResolver, isEnsName } from '../useEnsResolver'
import { useShuffleCooldown } from '../useShuffleCooldown'
import { useGlobalTraitSearch } from '../useGlobalTraitSearch'
import { useBackgroundPermutations } from '../useBackgroundPermutations'
import { isValidAddress } from '../utils'
import { useSiweSession } from '../useSiweSession'
import { chargeCredits } from '../chargeCredits'
import { describeUnlockFailure, openRecipe } from '../recipes'
import { useCreditBalance } from '../useCreditBalance'
import { usePricing } from '../usePricing'
import { useTransientMessage } from '../useTransientMessage'
import { TransientBanner } from './TransientBanner'
import { FundingPrompt } from './FundingPrompt'
import { ConnectToSearchButton } from './ConnectToSearchButton'
import { FeedSkeleton } from './FeedSkeleton'
import type { PermutationResult } from '../useAllPermutations'
import type { LikeInfo } from './PermutationCard'

type LikeSource = 'explore' | 'curated' | 'search' | 'patterns'

const BG_ROWS = 5
// Skeleton tiles per row while the art loads — matches the 20-per-row the
// hook delivers, so the rows are already the right length when the real
// panels swap in and nothing reflows.
const BG_SKELETON_PER_ROW = 20

// A 20-check silhouette for the skeleton tiles, laid out on the same
// geometry generateSVGJS uses for a 20-check token (4 per row, scale 2,
// 72px apart from 196,160) — so the placeholder sits exactly where the real
// checks land instead of being a grey square that jumps.
//
// Defined once for the whole canvas and referenced by <use>: 200 tiles
// inlining 20 paths each would put 4,000 nodes on the page for a
// placeholder, versus 200 references to one shared group.
function SkeletonChecksDefs() {
  return (
    <svg className="search-bg-skeleton-defs" aria-hidden="true" focusable="false">
      <defs>
        <g id="bg-skeleton-checks">
          {Array.from({ length: 20 }, (_, i) => (
            <path
              key={i}
              d={CHECKS_PATH}
              fillRule="evenodd"
              transform={`translate(${196 + (i % 4) * 72}, ${160 + Math.floor(i / 4) * 72}) scale(2)`}
            />
          ))}
        </g>
      </defs>
    </svg>
  )
}

// Isolated so it never re-renders on keystroke — only when bgSvgs changes
// Exported so PatternsBrowse can reuse the same landing-state background.
export const SearchBackground = memo(function SearchBackground({ svgs, loading }: { svgs: string[]; loading?: boolean }) {
  const showSkeleton = loading && svgs.length === 0
  if (!svgs.length && !showSkeleton) return null
  return (
    <div className="search-bg-canvas" aria-hidden="true">
      {showSkeleton && <SkeletonChecksDefs />}
      {Array.from({ length: BG_ROWS }, (_, row) => {
        // Round-robin rather than contiguous slices, so each row draws from
        // across the fetched set instead of one clumped region of it. Each
        // row's set is then doubled for the seamless translateX loop.
        const mine = showSkeleton
          ? Array.from({ length: BG_SKELETON_PER_ROW }, () => null)
          : svgs.filter((_, i) => i % BG_ROWS === row)
        if (!mine.length) return null
        const doubled = [...mine, ...mine]
        return (
          <div
            key={row}
            className={`search-bg-row search-bg-row--${row % 2 === 0 ? 'fwd' : 'rev'}`}
            style={{ animationDuration: `${28 + row * 7}s`, animationDelay: `${-row * 3}s` }}
          >
            {doubled.map((svg, i) => svg === null
              ? (
                <div key={i} className="search-bg-panel search-bg-panel--skeleton">
                  <svg viewBox="0 0 680 680" aria-hidden="true" focusable="false">
                    <use href="#bg-skeleton-checks" />
                  </svg>
                </div>
              )
              : <div key={i} className="search-bg-panel" dangerouslySetInnerHTML={{ __html: svg }} />
            )}
          </div>
        )
      })}
    </div>
  )
})

// Multi-select pill group for the mobile filter panel
function PanelMultiOpts({ label, options, values, onChange }: {
  label: string
  options: readonly string[]
  values: string[]
  onChange: (v: string[]) => void
}) {
  return (
    <div className="filter-panel-group">
      <span className="filter-select-name">{label}</span>
      <div className="filter-panel-options">
        <button
          type="button"
          className={`filter-panel-option${values.length === 0 ? ' filter-panel-option--active' : ''}`}
          onClick={() => onChange([])}
        >Any</button>
        {options.map(opt => (
          <button
            key={opt}
            type="button"
            className={`filter-panel-option${values.includes(opt) ? ' filter-panel-option--active' : ''}`}
            onClick={() => onChange(
              values.includes(opt) ? values.filter(v => v !== opt) : [...values, opt]
            )}
          >{opt}</button>
        ))}
      </div>
    </div>
  )
}

interface SearchPageProps {
  getLikeInfo?: (result: PermutationResult, source: LikeSource) => LikeInfo | undefined
}

export function SearchPage({ getLikeInfo }: SearchPageProps) {
  const { address, isConnected } = useAccount()
  const siwe = useSiweSession()
  const credits = useCreditBalance(isConnected ? address : undefined)
  const { prices } = usePricing()
  const [fundingPrompt, setFundingPrompt] = useState<{ actionType: 'search_query' | 'recipe_view' | 'shuffle'; priceCredits: number } | null>(null)

  // ── Form state ──────────────────────────────────────────────────────────
  const [mode, setMode] = useState<SearchInputMode>('ids')
  const [idsRaw, setIdsRaw] = useState('')
  const [walletRaw, setWalletRaw] = useState('')
  const [filters, setFilters] = useState<SearchFilters>(emptySearchFilters())
  const [submitted, setSubmitted] = useState(false)
  const [activeMode, setActiveMode] = useState<SearchInputMode | null>(null)
  const [resolvedWallet, setResolvedWallet] = useState<string | undefined>(undefined)
  const [resolvedWalletLabel, setResolvedWalletLabel] = useState<string>('')
  const [submitError, setSubmitError] = useTransientMessage()

  // ── Background art ────────────────────────────────────────────────────
  const { svgs: bgSvgs, loading: bgLoading } = useBackgroundPermutations()

  // ── Data hooks ─────────────────────────────────────────────────────────
  const idSearch     = useExplorePermutations(address)
  const ensResolver  = useEnsResolver()
  const walletChecks = useMyChecks(resolvedWallet, submitted && activeMode === 'wallet' && !!resolvedWallet)
  const walletPerms  = useMyCheckPermutations(walletChecks.checks)
  const global       = useGlobalTraitSearch()

  // Generate wallet permutations when checks load. A wallet that turns out to
  // hold nothing resets instead, so the previous wallet's permutations don't
  // sit under the "doesn't own any Checks VV tokens" message.
  useEffect(() => {
    if (!(submitted && activeMode === 'wallet') || walletChecks.loading) return
    if (Object.keys(walletChecks.checks).length > 0) walletPerms.generate()
    else walletPerms.reset()
  }, [submitted, activeMode, walletChecks.loading, walletChecks.checks])  // eslint-disable-line react-hooks/exhaustive-deps

  // ── Derived input validity ─────────────────────────────────────────────
  const idsParsed = useMemo(() => parseIds(idsRaw), [idsRaw])
  const walletTrim = walletRaw.trim()
  const walletValid = isValidAddress(walletTrim) || isEnsName(walletTrim)

  const canSubmit =
    mode === 'ids'    ? idsParsed.length >= 4 && idsParsed.length <= 10 :
    mode === 'wallet' ? walletValid :
                        false

  const canSubmitGlobal = hasActiveSearchFilters(filters)

  const submitEnabled = canSubmit || canSubmitGlobal

  // ── Submit ─────────────────────────────────────────────────────────────
  // Shared credit-charge gate for search_query actions — used by both the
  // initial handleSubmit below and the debounced live-refine effect further
  // down (Fix 3), so the wallet/session/charge/insufficient-balance plumbing
  // isn't duplicated across the two call sites. Each call generates its own
  // idempotency key, scoped to that one logical charge attempt: if THIS
  // invocation's chargeCredits response is lost (network drop, timeout) and
  // the SAME invocation somehow retried, it would replay instead of
  // double-charging (see migration 038 / chargeCredits.ts). A separate
  // manual re-click/re-refine is a new logical attempt and correctly gets a
  // new key — that's intentional, not a gap.
  // skipCharge is set true only for a wallet-mode search targeting the
  // connected wallet's own address — searching/browsing your own wallet is
  // entirely free (you already own those tokens), matching the same
  // exemption applied to per-recipe-view charges below.
  const chargeForSearchQuery = useCallback(async (skipCharge = false): Promise<boolean> => {
    if (skipCharge) return true
    if (!isConnected || !address) {
      setSubmitError('Connect a wallet to search.')
      return false
    }
    const sessionToken = await siwe.ensureSignedIn()
    if (!sessionToken) {
      setSubmitError('Sign the wallet prompt to continue.')
      return false
    }
    const idempotencyKey = crypto.randomUUID()
    const charge = await chargeCredits(address, sessionToken, 'search_query', idempotencyKey)
    if (!charge.success) {
      if (charge.message === 'insufficient_balance') {
        setFundingPrompt({ actionType: 'search_query', priceCredits: prices.search_query })
      } else {
        setSubmitError(`Couldn't charge for this search (${charge.message}).`)
      }
      return false
    }
    credits.refresh()
    return true
  }, [isConnected, address, siwe, credits, prices, setSubmitError])

  // Global trait search: one server call that charges search_query and
  // returns the matches. `fresh` = a new search (new idempotency key, so new
  // filters are charged); a shuffle reuses the key of the search it re-rolls,
  // which the server replays without charging — same free shuffle as before.
  const globalKeyRef = useRef<string | null>(null)
  const runGlobalSearch = useCallback(async (f: SearchFilters, fresh: boolean): Promise<boolean> => {
    if (!isConnected || !address) {
      setSubmitError('Connect a wallet to search.')
      return false
    }
    const sessionToken = await siwe.ensureSignedIn()
    if (!sessionToken) {
      setSubmitError('Sign the wallet prompt to continue.')
      return false
    }
    if (fresh || !globalKeyRef.current) globalKeyRef.current = crypto.randomUUID()
    const outcome = await global.run(f, { walletAddress: address, sessionToken, idempotencyKey: globalKeyRef.current })
    if (!outcome.ok) {
      if (outcome.message === 'insufficient_balance') {
        setFundingPrompt({ actionType: 'search_query', priceCredits: prices.search_query })
      } else {
        setSubmitError(`Couldn't run this search (${outcome.message}).`)
      }
      return false
    }
    chargedFiltersRef.current = f
    credits.refresh()
    return true
  }, [isConnected, address, siwe, global, prices, credits, setSubmitError])

  // Filters that were charged for and searched most recently, via either
  // handleSubmit's initial charge or the debounced refine effect below.
  // Lets that effect tell "filters actually changed since the last charge"
  // apart from "this effect re-ran because submitted/activeMode flipped for
  // an unrelated reason" (e.g. the initial submit itself entering global
  // mode) — without this, submitting a global-trait search would charge
  // once in handleSubmit and then immediately again in the refine effect.
  const chargedFiltersRef = useRef<SearchFilters | null>(null)

  // submittingRef is a synchronous re-entrancy guard: isLoading (and thus the
  // submit button's disabled state) doesn't flip true until a branch below
  // calls setActiveMode(...), which only happens after the awaited
  // ensureSignedIn()/chargeCredits() calls resolve. A rapid double-click
  // during that window would otherwise re-enter handleSubmit and trigger a
  // second charge for what the user experiences as one click. A ref (not
  // state) is required here since it must block the second click
  // synchronously, within the same tick handleSubmit is invoked — state
  // wouldn't be updated in time to stop a second call before a re-render.
  const submittingRef = useRef(false)
  const handleSubmit = useCallback(async () => {
    if (submittingRef.current) return
    submittingRef.current = true
    try {
      setSubmitError('')

      if (!isConnected || !address) {
        setSubmitError('Connect a wallet to search.')
        return
      }

      // Pre-flight for wallet-mode ENS names: resolve BEFORE charging.
      // Resolution is a cheap, read-only check that can fail — if it does,
      // the search never runs, so we must not have already charged for it
      // (Fix 2). ids-mode and global-trait-mode have no equivalent
      // pre-flight step, so they keep charging immediately below.
      let walletTarget: string | undefined
      let walletLabel = ''
      if (mode === 'wallet' && walletValid) {
        if (isEnsName(walletTrim)) {
          const resolved = await ensResolver.resolve(walletTrim)
          if (!resolved) {
            setSubmitError(`Couldn't resolve '${walletTrim}'. Try the 0x address instead.`)
            return
          }
          walletTarget = resolved
          walletLabel = walletTrim
        } else {
          walletTarget = walletTrim.toLowerCase()
          walletLabel = `${walletTrim.slice(0, 6)}…${walletTrim.slice(-4)}`
        }
      }

      const isOwnWallet = mode === 'wallet' && !!walletTarget && !!address
        && walletTarget.toLowerCase() === address.toLowerCase()
      const isGlobalSearch = !(mode === 'ids' && canSubmit) && !(mode === 'wallet' && walletValid && walletTarget)
        && canSubmitGlobal

      // Global trait search charges server-side, in the same call that reads
      // the results (trait-search edge function) — see runGlobalSearch.
      if (isGlobalSearch) {
        if (await runGlobalSearch(filters, true)) {
          setSubmitted(true)
          setActiveMode(null)
        }
        return
      }

      if (!(await chargeForSearchQuery(isOwnWallet))) return

      setSubmitted(true)
      if (mode === 'ids' && canSubmit) {
        setActiveMode('ids')
        idSearch.search(idsParsed)
      } else if (mode === 'wallet' && walletValid && walletTarget) {
        setActiveMode('wallet')
        setResolvedWalletLabel(walletLabel)
        setResolvedWallet(walletTarget)
      }
    } finally {
      submittingRef.current = false
    }
  }, [isConnected, address, chargeForSearchQuery, runGlobalSearch, mode, canSubmit, canSubmitGlobal, idsParsed, walletTrim, walletValid, filters, idSearch, ensResolver, setSubmitError])

  // Re-run + re-charge the global query when filters change after first
  // submit (live refine). Debounced ~1.5s after the last filter change so
  // rapid toggling doesn't charge per keystroke/toggle — this still charges
  // once per "settled" refinement rather than being a free, uncapped bypass
  // of search_query pricing (Fix 3). The chargedFiltersRef check skips the
  // charge when this effect re-fires only because submitted/activeMode
  // changed (e.g. the initial submit itself), not because filters changed.
  const refineTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    if (!(submitted && activeMode === null && hasActiveSearchFilters(filters))) return
    if (filters === chargedFiltersRef.current) return

    if (refineTimerRef.current) clearTimeout(refineTimerRef.current)
    refineTimerRef.current = setTimeout(() => {
      refineTimerRef.current = null
      void runGlobalSearch(filters, true)
    }, 1500)

    return () => {
      if (refineTimerRef.current) {
        clearTimeout(refineTimerRef.current)
        refineTimerRef.current = null
      }
    }
  }, [filters, submitted, activeMode]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Recipe-view charge (Token ID / Global / Wallet results) ────────────
  // Opening an individual recipe's detail (TreePanel) costs recipe_view
  // (0.25) on top of the search_query charge already paid to run the
  // search — except for wallet-mode results on your OWN connected wallet,
  // which stay entirely free (same exemption as the search charge above).
  // Ref-guarded the same way as App.tsx's chargeForRecipeView/PatternsBrowse's
  // openLayout, since a rapid double-click could otherwise double-charge.
  // Browsing your own wallet's results is free end to end — recipe views and
  // shuffles alike, matching the exemption handleSubmit applies to the search
  // itself. Declared here so both charge paths below read the same rule.
  const isOwnWalletResult = activeMode === 'wallet' && !!resolvedWallet && !!address
    && resolvedWallet.toLowerCase() === address.toLowerCase()

  const recipeChargingRef = useRef(false)
  const chargeForRecipeView = useCallback(async (perm: PermutationResult): Promise<boolean | PermutationResult> => {
    if (recipeChargingRef.current) return false
    recipeChargingRef.current = true
    try {
      // Own-wallet results are built in the browser from tokens it holds, so
      // they are never locked.
      if (isOwnWalletResult && !perm.locked) return true

      if (!isConnected || !address) {
        setSubmitError('Connect a wallet to view this recipe.')
        return false
      }
      const sessionToken = await siwe.ensureSignedIn()
      if (!sessionToken) {
        setSubmitError('Sign the wallet prompt to continue.')
        return false
      }
      // A trait-search result is a sealed handle: the server charges and
      // returns the recipe in one call. ID and wallet results hold their
      // tokens already, and are charged for here.
      if (perm.locked) {
        const opened = await openRecipe(perm, { walletAddress: address, sessionToken })
        if (!opened.ok) {
          if (opened.message === 'insufficient_balance') {
            setFundingPrompt({ actionType: 'recipe_view', priceCredits: prices.recipe_view })
          } else {
            setSubmitError(describeUnlockFailure(opened.message))
          }
          return false
        }
        credits.refresh()
        return opened.result
      }
      const idempotencyKey = crypto.randomUUID()
      const charge = await chargeCredits(address, sessionToken, 'recipe_view', idempotencyKey)
      if (!charge.success) {
        if (charge.message === 'insufficient_balance') {
          setFundingPrompt({ actionType: 'recipe_view', priceCredits: prices.recipe_view })
        } else {
          setSubmitError(`Couldn't charge for this recipe view (${charge.message}).`)
        }
        return false
      }
      credits.refresh()
      return true
    } finally {
      recipeChargingRef.current = false
    }
  }, [isConnected, address, siwe, credits, prices, isOwnWalletResult, setSubmitError])

  // ── Edit / clear ───────────────────────────────────────────────────────
  function handleEdit() {
    setSubmitted(false)
  }
  function handleClearInput() {
    setSubmitted(false)
    setActiveMode(null)
    setResolvedWallet(undefined)
    setIdsRaw('')
    setWalletRaw('')
    idSearch.clear()
  }
  function handleClearAllTraits() {
    setFilters(emptySearchFilters())
  }
  function handleUseMyWallet() {
    if (address) setWalletRaw(address)
  }

  // ── Shuffle ────────────────────────────────────────────────────────────
  // Shares one deadline with the feed's shuffle, so a user can't sidestep the
  // limit by hopping between Search and the feed.
  const { cooldown: shuffleCooldown, start: startShuffleCooldown } = useShuffleCooldown()

  // Re-rolling an existing result set is its own priced action (0.5), separate
  // from the search_query already paid at submit. Own-wallet results stay free,
  // the same exemption the initial search and recipe views get. Ref-guarded
  // like the other charge paths: the button's disabled state can't flip until
  // after the awaited signature/charge, so a double-click would otherwise
  // charge twice for one shuffle.
  const shuffleChargingRef = useRef(false)
  const [shuffleCharging, setShuffleCharging] = useState(false)

  // Global-trait mode is deliberately not in here: its shuffle is a fresh
  // server query, and pricing for that path wasn't part of this change.
  const shuffleCosts = (activeMode === 'ids' || activeMode === 'wallet') && !isOwnWalletResult

  const chargeForShuffle = useCallback(async (): Promise<boolean> => {
    if (!isConnected || !address) {
      setSubmitError('Connect a wallet to shuffle.')
      return false
    }
    const sessionToken = await siwe.ensureSignedIn()
    if (!sessionToken) {
      setSubmitError('Sign the wallet prompt to continue.')
      return false
    }
    // A fresh key per click: each shuffle is a new logical charge, and replay
    // protection here is only against a lost response (see chargeCredits.ts).
    const idempotencyKey = crypto.randomUUID()
    const charge = await chargeCredits(address, sessionToken, 'shuffle', idempotencyKey)
    if (!charge.success) {
      if (charge.message === 'insufficient_balance') {
        setFundingPrompt({ actionType: 'shuffle', priceCredits: prices.shuffle })
      } else {
        setSubmitError(`Couldn't charge for this shuffle (${charge.message}).`)
      }
      return false
    }
    credits.refresh()
    return true
  }, [isConnected, address, siwe, credits, prices, setSubmitError])

  async function handleShuffle() {
    if (isLoading || shuffleCooldown > 0 || shuffleChargingRef.current) return

    if (shuffleCosts) {
      shuffleChargingRef.current = true
      setShuffleCharging(true)
      try {
        // Nothing re-rolls and the cooldown doesn't start on a failed or
        // declined charge — the user keeps the shuffle they paid for.
        if (!(await chargeForShuffle())) return
      } finally {
        shuffleChargingRef.current = false
        setShuffleCharging(false)
      }
    }

    if (activeMode === 'ids') idSearch.shuffle()
    else if (activeMode === 'wallet') walletPerms.shuffle()
    else if (activeMode === null) void runGlobalSearch(filters, false) // same key → free re-roll
    startShuffleCooldown()
  }

  // ── Choose results source ──────────────────────────────────────────────
  const isGlobalActive = submitted && activeMode === null
  // The server says how many free shuffles this global search has left.
  const globalShufflesLeft = isGlobalActive ? global.freeShufflesLeft : null
  const isIdsActive    = submitted && activeMode === 'ids'
  const isWalletActive = submitted && activeMode === 'wallet'

  const rawPermutations: PermutationResult[] = useMemo(() => {
    if (isIdsActive)    return idSearch.permutations
    if (isWalletActive) return walletPerms.permutations
    if (isGlobalActive) return global.permutations
    return []
  }, [isIdsActive, isWalletActive, isGlobalActive, idSearch.permutations, walletPerms.permutations, global.permutations])

  // Client-side filter: traits for ids/wallet paths, price for all paths with total_cost
  const visiblePermutations = useMemo(() => {
    let perms = rawPermutations
    if ((isIdsActive || isWalletActive) && hasActiveSearchFilters(filters)) {
      perms = perms.filter(p => matchesSearchFilters(p.nodeAbcd.attributes, filters))
    }
    if (filters.priceMin || filters.priceMax) {
      const min = filters.priceMin ? parseFloat(filters.priceMin) : -Infinity
      const max = filters.priceMax ? parseFloat(filters.priceMax) : Infinity
      perms = perms.filter(p => p.total_cost == null || (p.total_cost >= min && p.total_cost <= max))
    }
    return perms
  }, [rawPermutations, filters, isIdsActive, isWalletActive])

  // Counts for trait popovers — based on currently raw permutations (un-filtered),
  // letting users see the "what's left" hint while toggling. For global mode the
  // count column is left undefined (server-side filtered already).
  const traitCounts = useMemo(() => {
    if (isGlobalActive || rawPermutations.length === 0) return undefined
    const c = {
      checks:    new Map<string, number>(),
      colorBand: new Map<string, number>(),
      gradient:  new Map<string, number>(),
      speed:     new Map<string, number>(),
      shift:     new Map<string, number>(),
    }
    const traitPair: Array<[keyof typeof c, string]> = [
      ['checks',    'Checks'],
      ['colorBand', 'Color Band'],
      ['gradient',  'Gradient'],
      ['speed',     'Speed'],
      ['shift',     'Shift'],
    ]
    for (const p of rawPermutations) {
      for (const [key, t] of traitPair) {
        const attr = p.nodeAbcd.attributes.find(a => a.trait_type === t)
        if (attr) {
          const v = String(attr.value)
          c[key].set(v, (c[key].get(v) ?? 0) + 1)
        }
      }
    }
    return c
  }, [rawPermutations, isGlobalActive])

  // ── Status / errors ────────────────────────────────────────────────────
  // Permutation building is part of the wait, not something that happens after
  // it: for ids/wallet the fetch is the short half and the in-browser build is
  // the long one. Treating only the fetch as "loading" is what let a half-built
  // grid onto the screen.
  const idsPending = idSearch.loading ||
    (Object.keys(idSearch.checks).length >= 4 && !idSearch.ready)
  const walletPending = ensResolver.loading || walletChecks.loading ||
    (Object.keys(walletChecks.checks).length > 0 && !walletPerms.ready)

  const isLoading =
    (isIdsActive    && idsPending) ||
    (isWalletActive && walletPending) ||
    (isGlobalActive && global.loading)

  // Nothing on screen belongs to the current query yet — hold the whole grid
  // behind a skeleton rather than filling it in as pieces arrive. A shuffle or
  // a filter refine keeps its existing results up and swaps them in one go, the
  // same rule the feed uses.
  const showSkeleton = isLoading && (
    isGlobalActive ? global.permutations.length === 0 : true
  )

  const errorBanner =
    submitError ||
    (isIdsActive    && idSearch.error) ||
    (isWalletActive && walletChecks.error) ||
    (isGlobalActive && global.error) ||
    ''

  const emptyMessage = useMemo(() => {
    if (!submitted || isLoading) return ''
    if (isIdsActive && idSearch.searched && idSearch.permutations.length === 0 && !idSearch.error) {
      return 'No compatible permutations found. Tokens must share the same check count.'
    }
    if (isWalletActive && walletChecks.tokenIds.length > 0 && walletPerms.permutations.length === 0 && !walletChecks.loading) {
      return 'Not enough compatible checks to generate permutations.'
    }
    if (isWalletActive && walletChecks.tokenIds.length === 0 && !walletChecks.loading && !walletChecks.error) {
      return `${resolvedWalletLabel} doesn't own any Checks VV tokens.`
    }
    if (visiblePermutations.length === 0 && rawPermutations.length > 0) {
      return 'No permutations match these filters. Try removing a trait or widening your input.'
    }
    if (isGlobalActive && global.permutations.length === 0 && !global.loading) {
      return 'No permutations match these filters. Try a broader trait combination.'
    }
    return ''
  }, [submitted, isLoading, isIdsActive, isWalletActive, isGlobalActive,
      idSearch.searched, idSearch.permutations.length, idSearch.error,
      walletChecks.tokenIds.length, walletChecks.loading, walletChecks.error,
      walletPerms.permutations.length, visiblePermutations.length,
      rawPermutations.length, resolvedWalletLabel, global.permutations.length, global.loading])

  // ── Render ─────────────────────────────────────────────────────────────
  const showEmptyForm = !submitted

  const inputSummary =
    activeMode === 'ids'    ? idsParsed.join(', ') :
    activeMode === 'wallet' ? resolvedWalletLabel :
                              ''

  const wrappedGetLikeInfo = getLikeInfo
    ? (r: PermutationResult) => getLikeInfo(r, 'search')
    : undefined

  const fixedBarRef = useRef<HTMLDivElement>(null)
  const [gridTop, setGridTop] = useState(180) // initial estimate; measured after render
  const [searchPanelOpen, setSearchPanelOpen] = useState(false)
  useLayoutEffect(() => {
    if (!submitted || !fixedBarRef.current) return
    // getBoundingClientRect().bottom is viewport-relative — exactly what fixed topPx needs
    // This automatically handles both 48px (desktop) and 76px (mobile) navbar heights
    setGridTop(Math.round(fixedBarRef.current.getBoundingClientRect().bottom))
  }, [submitted, filters, searchPanelOpen])

  const filterControls = (
    <>
      <TraitMultiSelect label="Checks"     options={TRAIT_OPTIONS.checks}    values={filters.checks}    onChange={v => setFilters({ ...filters, checks: v })}    counts={traitCounts?.checks} />
      <TraitMultiSelect label="Color band" options={TRAIT_OPTIONS.colorBand} values={filters.colorBand} onChange={v => setFilters({ ...filters, colorBand: v })} counts={traitCounts?.colorBand} />
      <TraitMultiSelect label="Gradient"   options={TRAIT_OPTIONS.gradient}  values={filters.gradient}  onChange={v => setFilters({ ...filters, gradient: v })}  counts={traitCounts?.gradient} />
      <TraitMultiSelect label="Speed"      options={TRAIT_OPTIONS.speed}     values={filters.speed}     onChange={v => setFilters({ ...filters, speed: v })}     counts={traitCounts?.speed} />
      <TraitMultiSelect label="Shift"      options={TRAIT_OPTIONS.shift}     values={filters.shift}     onChange={v => setFilters({ ...filters, shift: v })}     counts={traitCounts?.shift} />
      <div className="searchpage__price-range">
        <span className="searchpage__price-label">Price (ETH)</span>
        <div className="searchpage__price-inputs">
          <input
            type="number"
            className="searchpage__price-input"
            placeholder="Min"
            min="0"
            step="0.01"
            value={filters.priceMin}
            onChange={e => setFilters({ ...filters, priceMin: e.target.value })}
          />
          <span className="searchpage__price-sep">–</span>
          <input
            type="number"
            className="searchpage__price-input"
            placeholder="Max"
            min="0"
            step="0.01"
            value={filters.priceMax}
            onChange={e => setFilters({ ...filters, priceMax: e.target.value })}
          />
        </div>
      </div>
    </>
  )

  if (mode === 'patterns') {
    return (
      <PatternsBrowse
        tabs={
          <SearchInputTabs
            mode={mode}
            onModeChange={setMode}
            idsRaw={idsRaw}
            onIdsRawChange={setIdsRaw}
            walletRaw={walletRaw}
            onWalletRawChange={setWalletRaw}
            walletConnectedAddress={isConnected ? address : undefined}
            onUseMyWallet={handleUseMyWallet}
            loading={false}
          />
        }
        getLikeInfo={getLikeInfo ? (r: PermutationResult) => getLikeInfo(r, 'patterns') : undefined}
        bgSvgs={bgSvgs}
        bgLoading={bgLoading}
      />
    )
  }

  return (
    <>
    <div className={`searchpage${showEmptyForm ? ' searchpage--landing' : ''}`}>
      {fundingPrompt && (
        <FundingPrompt
          actionType={fundingPrompt.actionType}
          priceCredits={fundingPrompt.priceCredits}
          receivingAddress={import.meta.env.VITE_CREDITS_RECEIVING_ADDRESS ?? ''}
          onClose={() => setFundingPrompt(null)}
        />
      )}
      {showEmptyForm && <SearchBackground svgs={bgSvgs} loading={bgLoading} />}

      {showEmptyForm ? (
        <div className="searchpage__form">
          <SearchInputTabs
            mode={mode}
            onModeChange={setMode}
            idsRaw={idsRaw}
            onIdsRawChange={setIdsRaw}
            walletRaw={walletRaw}
            onWalletRawChange={setWalletRaw}
            walletConnectedAddress={isConnected ? address : undefined}
            onUseMyWallet={handleUseMyWallet}
            loading={isLoading}
          />

          <div className="searchpage__dock">
            <div className="searchpage__dock-label">Refine by traits</div>
            {filterControls}
            {hasActiveSearchFilters(filters) && (
              <button type="button" className="searchpage__clear-traits" onClick={handleClearAllTraits}>Clear all</button>
            )}
          </div>

          <div className="searchpage__submit-row">
            {isConnected ? (
              <button
                type="button"
                className="searchpage__submit"
                onClick={handleSubmit}
                disabled={!submitEnabled || isLoading}
              >
                {isLoading ? 'Searching…' : 'Search →'}
              </button>
            ) : (
              <ConnectToSearchButton action="search_query" />
            )}
          </div>
        </div>
      ) : (
        <div className="search-fixed-bar" ref={fixedBarRef}>
          {/* LEFT: trait + price filters laid out horizontally (desktop only) */}
          <div className="search-fixed-bar__filters">
            {filterControls}
            {hasActiveSearchFilters(filters) && (
              <button type="button" className="filter-clear" onClick={handleClearAllTraits}>Clear</button>
            )}
          </div>

          {/* Mobile: Filters trigger (hidden on desktop) */}
          <button
            type="button"
            className="search-fixed-bar__mobile-trigger filter-mobile-trigger"
            onClick={() => setSearchPanelOpen(true)}
          >
            {countActiveSearchFilters(filters) > 0
              ? `${countActiveSearchFilters(filters)} Filter${countActiveSearchFilters(filters) !== 1 ? 's' : ''}`
              : 'Filters'}
          </button>

          <div className="search-fixed-bar__spacer" />

          {/* RIGHT: input chip → edit → count → shuffle */}
          {inputSummary && (
            <span className="search-fixed-bar__input-chip">
              {activeMode === 'ids' ? `IDs (${idsParsed.length})` : inputSummary}
              <button type="button" aria-label="Clear search input" onClick={handleClearInput}>×</button>
            </span>
          )}
          <button type="button" className="search-fixed-bar__edit" onClick={handleEdit}>Edit ↗</button>
          <span className="filter-count">
            {/* The permutations still in state belong to the previous query
                while a new one is building — showing their count next to a
                skeleton would be a wrong number, so hold it. */}
            {showSkeleton ? '…' : visiblePermutations.length}
            {!showSkeleton && isGlobalActive && global.capped && (
              <span className="info-icon-wrapper" tabIndex={0} aria-label="info">
                <span className="info-icon" aria-hidden="true">ⓘ</span>
                <span className="info-tooltip" role="tooltip">
                  Showing a random sample of {visiblePermutations.length} from ~{global.totalMatches} total matches. Shuffle to see different results.
                </span>
              </span>
            )}
          </span>
          <button
            type="button"
            className="filter-shuffle"
            onClick={handleShuffle}
            disabled={isLoading || shuffleCooldown > 0 || shuffleCharging}
            // Says the price before the click rather than after the charge.
            title={shuffleCosts && prices.shuffle > 0
              ? `Shuffling costs ${prices.shuffle} credits`
              : globalShufflesLeft === 0
                ? `Free shuffles used; the next one costs ${prices.search_query} credits`
                : globalShufflesLeft !== null
                  ? `${globalShufflesLeft} free shuffle${globalShufflesLeft === 1 ? '' : 's'} left for this search`
                  : undefined}
          >
            {shuffleCharging ? '↻ …' : shuffleCooldown > 0 ? `↻ ${shuffleCooldown}s`
              : globalShufflesLeft === 0 ? `↻ Shuffle · ${prices.search_query} cr`
              : globalShufflesLeft !== null ? `↻ Shuffle (${globalShufflesLeft} free)`
              : '↻ Shuffle'}
          </button>
        </div>
      )}

      <TransientBanner message={errorBanner} className="error-banner" />

      {emptyMessage && (
        <div style={{ textAlign: 'center', padding: '4rem 1rem', color: '#666' }}>
          {emptyMessage}
        </div>
      )}

      {/* InfiniteGrid only renders after submit */}
      {submitted && showSkeleton && (
        <FeedSkeleton viewportClass="grid-viewport" topPx={gridTop} />
      )}
      {submitted && !showSkeleton && (
        <InfiniteGrid
          permutations={visiblePermutations}
          ids={[]}
          showFlags={visiblePermutations.map(() => true)}
          hasFilters={false}
          hasError={!!errorBanner}
          dbMode={true}
          // Search rows carry tokenstr_count: a Token Works recipe found here is
          // as buyable as one on its own feed, and an all-market one is fillable
          // by the market minter. The searchable view holds no mixed recipes.
          hideBuy={false}
          marketBuy={true}
          filtersTall={false}
          getLikeInfo={wrappedGetLikeInfo}
          topPx={gridTop}
          onBeforeSelect={chargeForRecipeView}
        />
      )}
    </div>

    {/* Mobile search filter panel — outside .searchpage to escape its stacking context */}
    {!showEmptyForm && searchPanelOpen && (
      <>
        <div className="filter-panel-backdrop" onClick={() => setSearchPanelOpen(false)} />
        <div className="filter-panel">
          <div className="filter-panel-header">
            <span>Filters</span>
            <button type="button" className="filter-panel-close" onClick={() => setSearchPanelOpen(false)} aria-label="Close">✕</button>
          </div>
          <div className="filter-panel-body">
            <PanelMultiOpts label="Checks"     options={TRAIT_OPTIONS.checks}    values={filters.checks}    onChange={v => setFilters({ ...filters, checks: v })} />
            <PanelMultiOpts label="Color Band" options={TRAIT_OPTIONS.colorBand} values={filters.colorBand} onChange={v => setFilters({ ...filters, colorBand: v })} />
            <PanelMultiOpts label="Gradient"   options={TRAIT_OPTIONS.gradient}  values={filters.gradient}  onChange={v => setFilters({ ...filters, gradient: v })} />
            <PanelMultiOpts label="Speed"      options={TRAIT_OPTIONS.speed}     values={filters.speed}     onChange={v => setFilters({ ...filters, speed: v })} />
            <PanelMultiOpts label="Shift"      options={TRAIT_OPTIONS.shift}     values={filters.shift}     onChange={v => setFilters({ ...filters, shift: v })} />
            <div className="filter-panel-group">
              <span className="filter-select-name">Price (ETH)</span>
              <div className="filter-panel-price-row">
                <input
                  className="filter-panel-price-input"
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="Min"
                  value={filters.priceMin}
                  onChange={e => setFilters({ ...filters, priceMin: e.target.value })}
                />
                <span className="filter-panel-price-sep">–</span>
                <input
                  className="filter-panel-price-input"
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="Max"
                  value={filters.priceMax}
                  onChange={e => setFilters({ ...filters, priceMax: e.target.value })}
                />
              </div>
            </div>
          </div>
          <div className="filter-panel-footer">
            {hasActiveSearchFilters(filters) && (
              <button type="button" className="filter-clear" onClick={() => { handleClearAllTraits(); setSearchPanelOpen(false) }}>
                Clear all
              </button>
            )}
            <button type="button" className="filter-panel-done" onClick={() => setSearchPanelOpen(false)}>Done</button>
          </div>
        </div>
      </>
    )}
    </>
  )
}
