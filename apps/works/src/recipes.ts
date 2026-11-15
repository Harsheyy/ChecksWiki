// apps/works/src/recipes.ts
//
// The browser's side of the `recipes` edge function.
//
// A recipe is four token ids, and on the OpenSea feed, in Curated, in trait
// search and in pattern results those ids are what a credit buys. So cards
// there do not carry them. They carry a handle, which is the four ids sealed
// by the server, plus the traits and cost the grid filters on. Three things
// follow, and this file is all three:
//
//   art      a card cannot draw itself without its tokens, so the server works
//            out what it looks like and the card asks for that as it scrolls
//            into view
//   opening  the ids come back from one paid call, and one free, rate-limited
//            call for a blind mint
//   likes    counted per recipe, so they are keyed by handle; cards built from
//            ids the browser already holds ask what their handle is
import { useEffect, useSyncExternalStore } from 'react'
import { supabase } from '@checks-wiki/shared'
import { svgFromArt, type CheckArt } from '@checks-wiki/shared/checksArt'
import { attachChecks, rowToPermutationResult } from './usePermutationsDB'
import type { PermutationResult } from './useAllPermutations'
import type { Attribute, CardState } from './utils'

// Set to a locally running copy of the function to work on it without
// deploying. Unset everywhere else.
const LOCAL_URL = import.meta.env.VITE_RECIPES_FN_URL as string | undefined

type Reply = { success: boolean; message?: string }

async function callRecipes<T extends Reply>(body: Record<string, unknown>): Promise<T | null> {
  try {
    if (LOCAL_URL) {
      const res = await fetch(LOCAL_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      return await res.json() as T
    }
    if (!supabase) return null
    const { data, error } = await supabase.functions.invoke<T>('recipes', { body })
    if (data) return data
    // A non-2xx arrives as `error` with the JSON body on error.context.
    const ctx = (error as { context?: Response } | null)?.context
    return ctx && typeof ctx.json === 'function' ? await ctx.json() as T : null
  } catch {
    return null
  }
}

// ─── Locked cards ─────────────────────────────────────────────────────────────

/** A card as the server sends it: what it is, never what it is made of. */
export interface LockedRow {
  handle: string
  checks: number | null
  colorBand: string | null
  gradient: string | null
  speed: string | null
  shift: string | null
  cost?: number | null
}

const EMPTY_NODE: CardState = { name: '', svg: '', attributes: [], loading: false, error: '' }

export function lockedResult(
  row: LockedRow,
  flags: { fromTokenWorks?: boolean; marketMintable?: boolean } = {},
): PermutationResult {
  // Same trait names mapCheckAttributes produces, so the filters cannot tell a
  // locked card from an open one.
  const attributes: Attribute[] = [
    ['Color Band', row.colorBand], ['Gradient', row.gradient], ['Speed', row.speed], ['Shift', row.shift],
    ['Checks', row.checks == null ? null : String(row.checks)],
  ].filter((a): a is [string, string] => !!a[1]).map(([trait_type, value]) => ({ trait_type, value }))

  const handle = row.handle
  return {
    def: { indices: [0, 1, 2, 3], label: handle },
    handle,
    locked: true,
    total_cost: row.cost ?? null,
    ...flags,
    nodeA: EMPTY_NODE, nodeB: EMPTY_NODE, nodeC: EMPTY_NODE, nodeD: EMPTY_NODE,
    nodeL1a: EMPTY_NODE, nodeL1b: EMPTY_NODE,
    nodeAbcd: {
      name: 'Final Composite',
      attributes,
      loading: false,
      error: '',
      get svg() { return svgForHandle(handle) },
    },
  }
}

// ─── Art ──────────────────────────────────────────────────────────────────────
//
// One store for every card. Requests made in the same moment go out together:
// a screenful of cards coming into view is one call, not sixty.

const ART_BATCH = 48
const ART_PARALLEL = 2
const ART_ATTEMPTS = 3

const arts = new Map<string, CheckArt | 'failed'>()
const svgs = new Map<string, string>()
const wanted = new Set<string>()
const asked = new Set<string>()
const attempts = new Map<string, number>()
const artListeners = new Set<() => void>()
let artTimer: ReturnType<typeof setTimeout> | undefined
let artInFlight = 0

function subscribeArt(listener: () => void): () => void {
  artListeners.add(listener)
  return () => artListeners.delete(listener)
}

function svgForHandle(handle: string): string {
  const cached = svgs.get(handle)
  if (cached !== undefined) return cached
  const art = arts.get(handle)
  if (!art || art === 'failed') return ''
  let svg = ''
  try { svg = svgFromArt(art) } catch { /* drawn as a failed card */ }
  svgs.set(handle, svg)
  return svg
}

function requestArt(handle: string): void {
  if (arts.has(handle) || asked.has(handle)) return
  wanted.add(handle)
  if (artTimer === undefined) artTimer = setTimeout(flushArt, 40)
}

function flushArt(): void {
  artTimer = undefined
  while (wanted.size > 0 && artInFlight < ART_PARALLEL) {
    const batch = [...wanted].slice(0, ART_BATCH)
    for (const h of batch) { wanted.delete(h); asked.add(h) }
    artInFlight++
    void callRecipes<Reply & { art?: Record<string, CheckArt | null> }>({ action: 'art', handles: batch })
      .then(res => {
        for (const h of batch) {
          asked.delete(h)
          if (res?.success && res.art && h in res.art) {
            // null is the server saying it cannot draw this one; that is final.
            arts.set(h, res.art[h] ?? 'failed')
            continue
          }
          // The call itself failed. Try again a couple of times before giving
          // the card up, so one dropped request is not sixty broken cards.
          const n = (attempts.get(h) ?? 0) + 1
          attempts.set(h, n)
          if (n >= ART_ATTEMPTS) arts.set(h, 'failed'); else wanted.add(h)
        }
        for (const l of artListeners) l()
      })
      .finally(() => {
        artInFlight--
        if (wanted.size > 0 && artTimer === undefined) artTimer = setTimeout(flushArt, artInFlight > 0 ? 40 : 600)
      })
  }
}

/**
 * A locked card's art. Asks for it once the card is wanted on screen, and
 * re-renders that one card when it arrives.
 */
export function useRecipeArt(handle: string | undefined, want: boolean): { svg: string; failed: boolean } {
  const art = useSyncExternalStore(subscribeArt, () => (handle ? arts.get(handle) : undefined))
  useEffect(() => { if (handle && want) requestArt(handle) }, [handle, want])
  if (!handle || !art) return { svg: '', failed: false }
  if (art === 'failed') return { svg: '', failed: true }
  const svg = svgForHandle(handle)
  return { svg, failed: svg === '' }
}

// ─── Opening ──────────────────────────────────────────────────────────────────

export interface RecipeAuth { walletAddress: string; sessionToken: string }

export type Opened =
  | { ok: true; result: PermutationResult; newBalance: number | null }
  | { ok: false; message: string }

type OpenReply = Reply & { newBalance?: number | null; recipe?: [number, number, number, number] }

/** The full recipe behind a locked card, built the way every open card is. */
async function resultFromIds(locked: PermutationResult, ids: [number, number, number, number]): Promise<PermutationResult | null> {
  const [row] = await attachChecks([{
    keeper_1_id: ids[0], burner_1_id: ids[1], keeper_2_id: ids[2], burner_2_id: ids[3],
    abcd_checks: null, abcd_color_band: null, abcd_gradient: null, abcd_speed: null, abcd_shift: null,
    total_cost: locked.total_cost ?? null,
  }])
  if (!row) return null
  return {
    ...rowToPermutationResult(row),
    handle: locked.handle,
    // Where it can be bought was decided by the server along with the card.
    ...(locked.fromTokenWorks !== undefined ? { fromTokenWorks: locked.fromTokenWorks } : {}),
    ...(locked.marketMintable !== undefined ? { marketMintable: locked.marketMintable } : {}),
  }
}

async function unlock(action: 'open' | 'mint', locked: PermutationResult, auth: RecipeAuth): Promise<Opened> {
  if (!locked.handle) return { ok: false, message: 'not_a_recipe' }
  const res = await callRecipes<OpenReply>({
    action, handle: locked.handle,
    walletAddress: auth.walletAddress.toLowerCase(), sessionToken: auth.sessionToken,
  })
  if (!res) return { ok: false, message: 'unavailable' }
  if (!res.success || !res.recipe) return { ok: false, message: res.message ?? 'unavailable' }
  const result = await resultFromIds(locked, res.recipe)
  if (!result) return { ok: false, message: 'tokens_unavailable' }
  return { ok: true, result, newBalance: res.newBalance ?? null }
}

/** Charges recipe_view and returns the recipe. Reopening the same one the same day is free. */
export const openRecipe = (locked: PermutationResult, auth: RecipeAuth) => unlock('open', locked, auth)

/** The recipe for a blind mint: free, signed-in, and limited per wallet per day. */
export const recipeForMint = (locked: PermutationResult, auth: RecipeAuth) => unlock('mint', locked, auth)

/** A sentence for the messages `openRecipe` and `recipeForMint` can fail with. */
export function describeUnlockFailure(message: string): string {
  switch (message) {
    case 'invalid_session': return 'Your sign-in expired. Reconnect your wallet and try again.'
    case 'mint_limit_reached': return 'That is the limit of composites you can buy unseen today. Unlock the recipe to mint this one.'
    case 'unknown_recipe': return 'This recipe is no longer available. Refresh the feed and try again.'
    case 'tokens_unavailable': return "This recipe's tokens could not be loaded. Try again in a moment."
    default: return `That didn't go through (${message}).`
  }
}

// ─── Feeds ────────────────────────────────────────────────────────────────────

export async function fetchMarketFeed(limit: number): Promise<LockedRow[]> {
  const res = await callRecipes<Reply & { rows?: LockedRow[] }>({ action: 'feed', source: 'market', limit })
  if (!res?.success || !res.rows) throw new Error(`The OpenSea feed is unavailable (${res?.message ?? 'no response'}).`)
  return res.rows
}

export interface CuratedRow extends LockedRow {
  likeCount: number
  userLiked: boolean
  firstCurator: string | null
  fromTokenWorks: boolean
  marketMintable: boolean
}

export async function fetchCurated(args: {
  wallet?: string
  walletOnly: boolean
  filters: { checks?: string; colorBand?: string; gradient?: string; speed?: string; shift?: string }
}): Promise<CuratedRow[]> {
  const res = await callRecipes<Reply & { rows?: CuratedRow[] }>({ action: 'curated', ...args })
  if (!res?.success || !res.rows) throw new Error(`Curated is unavailable (${res?.message ?? 'no response'}).`)
  return res.rows
}

// ─── Likes ────────────────────────────────────────────────────────────────────

export interface LikeSummary {
  likeCount: number
  /** Lowercased wallet of the earliest remaining liker. */
  firstCurator?: string
}

export async function fetchLikes(wallet: string | undefined): Promise<{ summaries: Map<string, LikeSummary>; mine: Set<string> } | null> {
  const res = await callRecipes<Reply & {
    summaries?: { handle: string; likeCount: number; firstCurator: string | null }[]
    mine?: string[]
  }>({ action: 'likes', wallet })
  if (!res?.success) return null
  return {
    summaries: new Map((res.summaries ?? []).map(s =>
      [s.handle, { likeCount: s.likeCount, firstCurator: s.firstCurator?.toLowerCase() }])),
    mine: new Set(res.mine ?? []),
  }
}

/** Toggles a like. Pass the handle, or the ids when the card was built from them. */
export async function toggleLike(args: {
  result: PermutationResult
  wallet: string
  source: string
}): Promise<{ handle: string; liked: boolean; likeCount: number } | null> {
  const { result, wallet, source } = args
  const recipe = result.def.tokenIds?.map(Number)
  const res = await callRecipes<Reply & { handle?: string; liked?: boolean; likeCount?: number }>({
    action: 'like', wallet, source,
    ...(result.handle ? { handle: result.handle } : { recipe }),
  })
  if (!res?.success || !res.handle) return null
  return { handle: res.handle, liked: !!res.liked, likeCount: res.likeCount ?? 0 }
}

// ─── Handles for cards the browser built itself ───────────────────────────────
//
// The Token Works feed and the ID and wallet searches hold their tokens, so
// their cards have ids and no handle. To show a like count such a card has to
// know its handle, and only the server can seal one. Asked for lazily and in
// batches, the same way art is.

const HANDLE_BATCH = 3000
const handles = new Map<string, string>()
const handleWanted = new Set<string>()
const handleAsked = new Set<string>()
const handleListeners = new Set<() => void>()
let handleTimer: ReturnType<typeof setTimeout> | undefined
let handleVersion = 0

function flushHandles(): void {
  handleTimer = undefined
  const batch = [...handleWanted].slice(0, HANDLE_BATCH)
  if (batch.length === 0) return
  for (const k of batch) { handleWanted.delete(k); handleAsked.add(k) }
  void callRecipes<Reply & { handles?: string[] }>({
    action: 'handles', recipes: batch.map(k => k.split(',').map(Number)),
  }).then(res => {
    // On failure the keys stay in handleAsked: a card without its like count
    // is not worth a retry loop.
    if (res?.success && res.handles?.length === batch.length) {
      batch.forEach((k, i) => { handles.set(k, res.handles![i]); handleAsked.delete(k) })
      handleVersion++
      for (const l of handleListeners) l()
    }
    if (handleWanted.size > 0 && handleTimer === undefined) handleTimer = setTimeout(flushHandles, 60)
  })
}

/** A result's handle if it is known, asking for it if it is not. */
export function handleOf(result: PermutationResult): string | undefined {
  if (result.handle) return result.handle
  const ids = result.def.tokenIds
  if (!ids || ids.length !== 4) return undefined
  const key = ids.join(',')
  const known = handles.get(key)
  if (known) return known
  if (!handleAsked.has(key)) {
    handleWanted.add(key)
    if (handleTimer === undefined) handleTimer = setTimeout(flushHandles, 60)
  }
  return undefined
}

/** Re-renders the caller when handles asked for through handleOf arrive. */
export function useHandleVersion(): number {
  return useSyncExternalStore(
    listener => { handleListeners.add(listener); return () => handleListeners.delete(listener) },
    () => handleVersion,
  )
}
