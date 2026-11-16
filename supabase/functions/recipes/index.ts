// supabase/functions/recipes/index.ts
//
// Everything the site knows about a recipe that a visitor has not paid to open.
//
// A recipe is four token ids, and on the OpenSea feed, in Curated, in trait
// search and in pattern results those ids are what credits buy. Until 2026-11
// they reached the browser with every card, because the browser drew each
// card's art from its four tokens, and the charge was a client-side check
// made after the fact. This function is what replaces that: cards arrive as an
// opaque handle (see _shared/recipeHandle.ts) with their traits and cost, the
// art is drawn here and sent without the tokens, and the ids are released by
// exactly two actions.
//
// POST { action, ... }
//
//   feed      random page of the OpenSea feed, as handles
//   curated   the curated list, as handles
//   art       what up to 48 handles look like
//   handles   seal ids the caller already holds (so their cards can find likes)
//   likes     like counts by handle, and which the given wallet liked
//   like      toggle a like
//   open      PAID  charge recipe_view, return the four ids
//   mint      FREE  return the four ids for a blind mint; signed-in, capped/day
//
// Token Works recipes are free to open, so that feed still reads ids directly
// (get_feed_page) and never calls `open`.
//
// Secrets: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RECIPE_HANDLE_KEY
// Deploy:  supabase functions deploy recipes

import { createClient } from 'npm:@supabase/supabase-js@2'
import {
  buildL2RenderMap, checkArt, computeL2, fromJSON, simulateCompositeJS,
  type CheckArt, type CheckStruct, type CheckStructJSON,
} from '../_shared/checksArt.ts'
import { isHandleShaped, isRecipeIds, openHandle, sealRecipe, type RecipeIds } from '../_shared/recipeHandle.ts'
import { handleKeys, sealAll } from '../_shared/recipes.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

const FEED_LIMIT = 900
/** Drawing a card is ~5ms of hashing; this keeps one call well inside the CPU budget. */
const ART_BATCH = 48
const HANDLES_BATCH = 3000
/** Blind mints a wallet may start per day without paying to see the recipe. */
const MINT_UNLOCKS_PER_DAY = 10
const WALLET_RE = /^0x[0-9a-f]{40}$/
const LIKE_SOURCES = new Set(['token-works', 'my-checks', 'opensea', 'search', 'patterns'])

// ─── Token structs ────────────────────────────────────────────────────────────

/**
 * Kept per isolate. A struct only changes when its token survives a merge,
 * which is rare, so ten minutes of staleness costs at most a card drawn from
 * the token as it was a few minutes ago.
 */
const STRUCT_TTL_MS = 10 * 60 * 1000
const structCache = new Map<number, { json: CheckStructJSON; at: number }>()

async function loadStructs(ids: number[]): Promise<Map<number, CheckStructJSON>> {
  const now = Date.now()
  const wanted = [...new Set(ids)]
  const missing = wanted.filter(id => {
    const hit = structCache.get(id)
    return !hit || now - hit.at > STRUCT_TTL_MS
  })
  // Batched: the ids ride in the query string.
  for (let i = 0; i < missing.length; i += 300) {
    const { data, error } = await db
      .from('all_checks')
      .select('token_id, check_struct')
      .in('token_id', missing.slice(i, i + 300))
    if (error) throw error
    for (const row of (data ?? []) as { token_id: number; check_struct: CheckStructJSON | null }[]) {
      // Rows written before 2026-08-06 may hold an undecoded struct.
      if (row.check_struct?.stored) structCache.set(row.token_id, { json: row.check_struct, at: now })
    }
  }
  const out = new Map<number, CheckStructJSON>()
  for (const id of wanted) {
    const hit = structCache.get(id)
    if (hit) out.set(id, hit.json)
  }
  return out
}

// ─── Curated rows ─────────────────────────────────────────────────────────────

/**
 * A curated recipe is drawn from the structs saved when it was first liked,
 * not from the tokens as they are now: that is what the people who liked it
 * were looking at.
 */
interface CuratedStructs { k1: CheckStructJSON; b1: CheckStructJSON; k2: CheckStructJSON; b2: CheckStructJSON }
let curatedStructs: { at: number; byKey: Map<string, CuratedStructs> } | null = null

async function loadCuratedStructs(): Promise<Map<string, CuratedStructs>> {
  if (curatedStructs && Date.now() - curatedStructs.at < 60_000) return curatedStructs.byKey
  const { data, error } = await db
    .from('curated_outputs')
    .select('keeper_1_id, burner_1_id, keeper_2_id, burner_2_id, k1_struct, b1_struct, k2_struct, b2_struct')
  if (error) throw error
  const byKey = new Map<string, CuratedStructs>()
  // deno-lint-ignore no-explicit-any
  for (const r of (data ?? []) as any[]) {
    if (!r.k1_struct?.stored || !r.b1_struct?.stored || !r.k2_struct?.stored || !r.b2_struct?.stored) continue
    byKey.set([r.keeper_1_id, r.burner_1_id, r.keeper_2_id, r.burner_2_id].join('-'),
      { k1: r.k1_struct, b1: r.b1_struct, k2: r.k2_struct, b2: r.b2_struct })
  }
  curatedStructs = { at: Date.now(), byKey }
  return byKey
}

// ─── Drawing ──────────────────────────────────────────────────────────────────

const COLOR_BAND_NAMES = ['Eighty', 'Sixty', 'Forty', 'Twenty', 'Ten', 'Five', 'One']
const GRADIENT_NAMES = ['None', 'Linear', 'Double Linear', 'Reflected', 'Double Angled', 'Angled', 'Linear Z']

interface Traits { checks: number; colorBand: string; gradient: string; speed: string; shift: string | null }

/** Mirrors mapCheckAttributes in apps/works/src/utils.ts. */
function traitsOf(c: CheckStruct): Traits {
  const many = c.isRevealed && c.hasManyChecks
  const any = c.isRevealed && c.checksCount > 0
  return {
    checks: c.checksCount,
    colorBand: many ? COLOR_BAND_NAMES[c.colorBand] ?? 'Unknown' : '',
    gradient: many ? GRADIENT_NAMES[c.gradient] ?? 'Unknown' : '',
    speed: any ? (c.speed === 4 ? '2x' : c.speed === 2 ? '1x' : '0.5x') : '',
    shift: any ? (c.direction === 0 ? 'IR' : 'UV') : null,
  }
}

/** The same four steps the browser runs for a recipe it holds the tokens of. */
function compose(ids: RecipeIds, s: CuratedStructs): { art: CheckArt; traits: Traits } {
  const k1 = fromJSON(s.k1), b1 = fromJSON(s.b1), k2 = fromJSON(s.k2), b2 = fromJSON(s.b2)
  const l1a = simulateCompositeJS(k1, b1, ids[1])
  const l1b = simulateCompositeJS(k2, b2, ids[3])
  const abcd = computeL2(l1a, l1b)
  return { art: checkArt(abcd, buildL2RenderMap(l1a, l1b, b1, b2)), traits: traitsOf(abcd) }
}

/** Art by handle. Bounded, and safe to keep: a handle always means the same recipe. */
const artCache = new Map<string, CheckArt>()
const ART_CACHE_MAX = 5000
function rememberArt(handle: string, art: CheckArt) {
  if (artCache.size >= ART_CACHE_MAX) artCache.delete(artCache.keys().next().value!)
  artCache.set(handle, art)
}

async function structsFor(recipes: RecipeIds[]): Promise<(CuratedStructs | null)[]> {
  const curated = await loadCuratedStructs()
  const need = recipes.filter(ids => !curated.has(ids.join('-')))
  const live = await loadStructs(need.flat())
  return recipes.map(ids => {
    const saved = curated.get(ids.join('-'))
    if (saved) return saved
    const [k1, b1, k2, b2] = ids.map(id => live.get(id))
    return k1 && b1 && k2 && b2 ? { k1, b1, k2, b2 } : null
  })
}

// ─── Actions ──────────────────────────────────────────────────────────────────

type Body = Record<string, unknown>

async function feed(body: Body) {
  if (body.source !== 'market') return json({ success: false, message: 'bad_request' }, 400)
  const limit = Math.min(Math.max(Number(body.limit) || FEED_LIMIT, 1), FEED_LIMIT)
  const { data, error } = await db.rpc('get_feed_page', { p_source: 'market', p_limit: limit })
  if (error) throw error
  // deno-lint-ignore no-explicit-any
  const rows = (data ?? []) as any[]
  const handles = await sealAll(rows.map(r => [r.keeper_1_id, r.burner_1_id, r.keeper_2_id, r.burner_2_id] as RecipeIds))
  return json({
    success: true,
    rows: rows.map((r, i) => ({
      handle: handles[i],
      checks: r.abcd_checks, colorBand: r.abcd_color_band, gradient: r.abcd_gradient,
      speed: r.abcd_speed, shift: r.abcd_shift, cost: r.total_cost,
    })),
  })
}

async function curated(body: Body) {
  const wallet = typeof body.wallet === 'string' && WALLET_RE.test(body.wallet.toLowerCase())
    ? body.wallet.toLowerCase() : null
  const f = (body.filters ?? {}) as Record<string, unknown>
  const text = (v: unknown) => (typeof v === 'string' && v.length > 0 && v.length <= 32 ? v : null)
  const checks = Number(f.checks)
  const params = {
    p_wallet: wallet,
    p_wallet_only: body.walletOnly === true && wallet !== null,
    p_checks: Number.isInteger(checks) && checks > 0 && checks <= 80 ? checks : null,
    p_color_band: text(f.colorBand), p_gradient: text(f.gradient),
    p_speed: text(f.speed), p_shift: text(f.shift),
    p_limit: 200,
  }

  // The home page asks for the top few with their art in the same call; the
  // Explore app asks for everything and fetches art as cards come into view.
  const withArt = body.withArt === true
  const cap = Math.min(Math.max(Number(body.limit) || 2000, 1), withArt ? 24 : 2000)

  // deno-lint-ignore no-explicit-any
  const rows: any[] = []
  for (let offset = 0; rows.length < cap; offset += 200) {
    const { data, error } = await db.rpc('get_curated_outputs', { ...params, p_limit: Math.min(200, cap), p_offset: offset })
    if (error) throw error
    rows.push(...(data ?? []))
    if ((data ?? []).length < 200) break
  }
  rows.length = Math.min(rows.length, cap)
  // A row without all four saved structs cannot be drawn, as before.
  const drawable = rows.filter(r => r.k1_struct && r.b1_struct && r.k2_struct && r.b2_struct)

  // Where each token can be bought decides whether the recipe can be minted
  // and what it costs. price_source is the signal, not presence in all_checks:
  // that table is the whole collection.
  const ids = [...new Set(drawable.flatMap(r => [r.keeper_1_id, r.burner_1_id, r.keeper_2_id, r.burner_2_id] as number[]))]
  const meta = new Map<number, { is_listed: boolean | null; price_source: string | null; eth_price: number | null }>()
  for (let i = 0; i < ids.length; i += 300) {
    const { data, error } = await db
      .from('all_checks')
      .select('token_id, is_listed, price_source, eth_price')
      .in('token_id', ids.slice(i, i + 300))
    if (error) throw error
    // deno-lint-ignore no-explicit-any
    for (const r of (data ?? []) as any[]) meta.set(r.token_id, r)
  }

  const handles = await sealAll(drawable.map(r => [r.keeper_1_id, r.burner_1_id, r.keeper_2_id, r.burner_2_id] as RecipeIds))
  return json({
    success: true,
    rows: drawable.map((r, i) => {
      const four = [r.keeper_1_id, r.burner_1_id, r.keeper_2_id, r.burner_2_id] as number[]
      const allMarket = four.every(id => { const m = meta.get(id); return !!m?.is_listed && m.price_source === 'opensea' })
      const prices = four.map(id => meta.get(id)?.eth_price ?? null)
      let drawn: CheckArt | null = null
      if (withArt) {
        try {
          drawn = compose(four as RecipeIds, { k1: r.k1_struct, b1: r.b1_struct, k2: r.k2_struct, b2: r.b2_struct }).art
        } catch (e) { console.error('compose failed', e) }
      }
      return {
        handle: handles[i],
        ...(withArt ? { art: drawn } : {}),
        checks: r.abcd_checks, colorBand: r.abcd_color_band, gradient: r.abcd_gradient,
        speed: r.abcd_speed, shift: r.abcd_shift,
        likeCount: Number(r.like_count), userLiked: !!r.user_liked,
        firstCurator: r.first_curator ?? null,
        fromTokenWorks: four.every(id => meta.get(id)?.price_source === 'contract'),
        marketMintable: allMarket,
        cost: allMarket && prices.every(p => p != null) ? (prices as number[]).reduce((a, b) => a + b, 0) : null,
      }
    }),
  })
}

async function art(body: Body) {
  const asked = Array.isArray(body.handles) ? [...new Set(body.handles.filter(isHandleShaped))].slice(0, ART_BATCH) : []
  const out: Record<string, CheckArt | null> = {}
  const keys = await handleKeys()

  const todo: { handle: string; ids: RecipeIds }[] = []
  for (const handle of asked) {
    const cached = artCache.get(handle)
    if (cached) { out[handle] = cached; continue }
    const ids = await openHandle(keys, handle)
    if (ids) todo.push({ handle, ids }); else out[handle] = null
  }

  const structs = await structsFor(todo.map(t => t.ids))
  todo.forEach((t, i) => {
    const s = structs[i]
    if (!s) { out[t.handle] = null; return }
    try {
      const drawn = compose(t.ids, s).art
      rememberArt(t.handle, drawn)
      out[t.handle] = drawn
    } catch (e) {
      console.error('compose failed', e)
      out[t.handle] = null
    }
  })
  return json({ success: true, art: out })
}

async function handles(body: Body) {
  const recipes = Array.isArray(body.recipes) ? body.recipes.slice(0, HANDLES_BATCH) : []
  if (!recipes.every(isRecipeIds)) return json({ success: false, message: 'bad_request' }, 400)
  return json({ success: true, handles: await sealAll(recipes as RecipeIds[]) })
}

async function likes(body: Body) {
  const wallet = typeof body.wallet === 'string' && WALLET_RE.test(body.wallet.toLowerCase())
    ? body.wallet.toLowerCase() : null
  const [summaries, mine] = await Promise.all([
    db.rpc('get_like_summaries'),
    wallet ? db.rpc('get_my_liked_keys', { p_wallet: wallet }) : Promise.resolve({ data: [], error: null }),
  ])
  if (summaries.error) throw summaries.error
  if (mine.error) throw mine.error
  // deno-lint-ignore no-explicit-any
  const four = (r: any) => [r.keeper_1_id, r.burner_1_id, r.keeper_2_id, r.burner_2_id] as RecipeIds
  // deno-lint-ignore no-explicit-any
  const rows = (summaries.data ?? []) as any[]
  const [summaryHandles, myHandles] = await Promise.all([
    sealAll(rows.map(four)),
    // deno-lint-ignore no-explicit-any
    sealAll(((mine.data ?? []) as any[]).map(four)),
  ])
  return json({
    success: true,
    summaries: rows.map((r, i) => ({
      handle: summaryHandles[i], likeCount: Number(r.like_count), firstCurator: r.first_curator ?? null,
    })),
    mine: myHandles,
  })
}

/** A handle, or ids the caller already holds: Token Works and the client-side searches have them. */
async function recipeOf(body: Body): Promise<RecipeIds | null> {
  if (isRecipeIds(body.recipe)) return body.recipe
  return openHandle(await handleKeys(), body.handle)
}

async function like(body: Body) {
  const wallet = typeof body.wallet === 'string' ? body.wallet.toLowerCase() : ''
  const source = typeof body.source === 'string' ? body.source : ''
  const ids = await recipeOf(body)
  if (!ids || !WALLET_RE.test(wallet) || !LIKE_SOURCES.has(source)) {
    return json({ success: false, message: 'bad_request' }, 400)
  }

  // Traits and structs are worked out here, from the tokens, rather than taken
  // from the caller: a card that has not been opened cannot supply them, and
  // one that has should not be trusted to.
  const [structs] = await structsFor([ids])
  if (!structs) return json({ success: false, message: 'unknown_tokens' }, 404)
  const { traits } = compose(ids, structs)

  const { data, error } = await db.rpc('toggle_like', {
    p_keeper_1_id: ids[0], p_burner_1_id: ids[1], p_keeper_2_id: ids[2], p_burner_2_id: ids[3],
    p_wallet: wallet, p_source: source,
    p_abcd_checks: traits.checks, p_abcd_color_band: traits.colorBand, p_abcd_gradient: traits.gradient,
    p_abcd_speed: traits.speed, p_abcd_shift: traits.shift,
    p_k1_struct: structs.k1, p_b1_struct: structs.b1, p_k2_struct: structs.k2, p_b2_struct: structs.b2,
  }).single()
  if (error) throw error
  curatedStructs = null
  const r = data as { like_count: number; user_liked: boolean }
  return json({
    success: true,
    handle: await sealRecipe(await handleKeys(), ids),
    liked: r.user_liked, likeCount: Number(r.like_count),
  })
}

/** The paid door. Charged once per wallet, recipe and UTC day; reopening is free. */
async function open(body: Body) {
  const { walletAddress, sessionToken } = body as Record<string, string | undefined>
  if (typeof walletAddress !== 'string' || typeof sessionToken !== 'string' || !isHandleShaped(body.handle)) {
    return json({ success: false, message: 'bad_request' }, 400)
  }
  // Before the charge: nobody pays for a handle this server cannot read.
  const ids = await openHandle(await handleKeys(), body.handle)
  if (!ids) return json({ success: false, message: 'unknown_recipe' }, 404)

  const day = new Date().toISOString().slice(0, 10)
  const { data: charge, error } = await db
    .rpc('charge_credits', {
      p_wallet_address: walletAddress.toLowerCase(),
      p_action_type: 'recipe_view',
      p_session_token: sessionToken,
      p_idempotency_key: `recipe:${body.handle}:${day}`,
    })
    .single()
  if (error || !charge) {
    console.error(error)
    return json({ success: false, newBalance: null, message: 'charge_failed' }, 500)
  }
  const c = charge as { success: boolean; new_balance: number | null; message: string }
  if (!c.success) return json({ success: false, newBalance: c.new_balance, message: c.message })
  return json({ success: true, newBalance: c.new_balance, message: 'ok', recipe: ids })
}

/**
 * The free door, for buying a composite without paying to see its recipe.
 *
 * A mint has to name its four tokens, so they reach the wallet either way and
 * the buyer can read them off the prompt. That was already true. What must not
 * also be true is that this is a way to read every recipe for nothing, so it
 * wants a signed-in wallet and stops at a handful of different recipes a day.
 */
async function mint(body: Body) {
  const { walletAddress, sessionToken } = body as Record<string, string | undefined>
  if (typeof walletAddress !== 'string' || typeof sessionToken !== 'string' || !isHandleShaped(body.handle)) {
    return json({ success: false, message: 'bad_request' }, 400)
  }
  const wallet = walletAddress.toLowerCase()
  const ids = await openHandle(await handleKeys(), body.handle)
  if (!ids) return json({ success: false, message: 'unknown_recipe' }, 404)

  const { data: session } = await db
    .from('wallet_sessions')
    .select('session_token')
    .eq('session_token', sessionToken)
    .eq('wallet_address', wallet)
    .gt('expires_at', new Date().toISOString())
    .maybeSingle()
  if (!session) return json({ success: false, message: 'invalid_session' })

  const day = new Date().toISOString().slice(0, 10)
  const { data: today, error: readErr } = await db
    .from('recipe_mint_unlocks')
    .select('handle')
    .eq('wallet_address', wallet)
    .eq('day', day)
  if (readErr) throw readErr
  const seen = new Set((today ?? []).map(r => r.handle as string))
  if (!seen.has(body.handle as string)) {
    if (seen.size >= MINT_UNLOCKS_PER_DAY) return json({ success: false, message: 'mint_limit_reached' })
    const { error: writeErr } = await db
      .from('recipe_mint_unlocks')
      .upsert({ wallet_address: wallet, handle: body.handle, day }, { ignoreDuplicates: true })
    if (writeErr) throw writeErr
  }
  return json({ success: true, message: 'ok', recipe: ids })
}

const ACTIONS: Record<string, (body: Body) => Promise<Response>> = {
  feed, curated, art, handles, likes, like, open, mint,
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ success: false, message: 'method_not_allowed' }, 405)

  let body: Body
  try { body = await req.json() } catch { return json({ success: false, message: 'bad_request' }, 400) }
  const action = typeof body.action === 'string' ? ACTIONS[body.action] : undefined
  if (!action) return json({ success: false, message: 'unknown_action' }, 400)

  try {
    return await action(body)
  } catch (e) {
    console.error(`recipes.${body.action}:`, e)
    return json({ success: false, message: 'unavailable' }, 503)
  }
})
