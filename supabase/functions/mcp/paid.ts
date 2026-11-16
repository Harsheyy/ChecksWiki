// supabase/functions/mcp/paid.ts
//
// The MCP server's PAID tools, registered only on the signed-in endpoint
// (/mcp/wallet). Same credits and prices as checks.wiki/explore:
//
//   get_pattern_recipes   pattern_query  (0.5)   a layout's recipes, 10 a page
//   search_composites     search_query   (0.5)   global trait search
//   get_composite         recipe_view    (0.25)  one recipe in full
//   my_credits            free                   balance + where to top up
//
// Charging: `charge_credits_oauth` (088) runs as the signed-in user, so the
// wallet charged is the one that approved this connection — never a wallet
// the client names. The paid data is then read with the service role (the
// shards and permutation views are closed to anon).
//
// Idempotency keys are per (what was bought, UTC day). Paging through a
// layout's recipes is free until midnight UTC, like the site's free paging
// within an opened layout. A search buys its first sample plus FREE_REROLLS
// more of the same filters that day (mcp_search_rolls, 096); the next ask
// charges again, so one charge cannot be re-rolled into the whole result set.

import type { McpServer } from 'npm:@modelcontextprotocol/server@2.4.0'
import { z } from 'npm:zod@^4.2.0'
import { getRecipes } from '../_shared/patternLibrary.mts'
import { hueFamilyOf } from '../_shared/patternHues.mts'
import { filtersHash, runTraitSearch, type TraitFilters } from '../_shared/traitSearch.mts'
import { TOKEN_WORKS_URL, eth, textResult } from './format.ts'

// deno-lint-ignore no-explicit-any
type Db = any

export const TOP_UP_URL = 'https://checks.wiki/explore'
const RECIPES_PER_LAYOUT = 500
const RECIPES_PER_PAGE = 10
const CELLS_KEY_RE = /^\d{1,2}(,\d{1,2}){0,19}$/

type Content = { type: 'text'; text: string }
const result = (text: string, structured: Record<string, unknown>) => textResult(text, structured)
const failure = (text: string) => ({ content: [{ type: 'text', text } as Content], isError: true })

const PAID = { readOnlyHint: true, openWorldHint: false, idempotentHint: true } as const
const utcDay = () => new Date().toISOString().slice(0, 10)
/** Free re-rolls of one search per charge. */
export const FREE_REROLLS = 3

/**
 * Which charge a search's next sample falls under, given how many samples of
 * it were served today: samples 1–4 share the first charge, 5–8 the second…
 * Bucket 0 keeps the original key, so charges made before the cap still count.
 */
export function rerollBucket(served: number): { bucket: number; freeLeftAfter: number } {
  const per = FREE_REROLLS + 1
  return { bucket: Math.floor(served / per), freeLeftAfter: FREE_REROLLS - (served % per) }
}

type ActionType = 'pattern_query' | 'search_query' | 'recipe_view'

interface Ctx {
  user: Db      // anon key + the user's access token: runs charge_credits_oauth as them
  service: Db   // service role: reads the paid data
}

type Charged = { ok: true; balance: number; replayed: boolean; credits: number } | { ok: false; reply: ReturnType<typeof failure> }

async function price(ctx: Ctx, action: ActionType): Promise<number | null> {
  const { data } = await ctx.service.from('pricing_config').select('price_credits').eq('action_type', action).maybeSingle()
  return data ? Number(data.price_credits) : null
}

async function charge(ctx: Ctx, action: ActionType, key: string): Promise<Charged> {
  // The price is read alongside the charge, not after it, so reporting what a
  // call cost (for mcp_tool_calls) adds no round trip to the response.
  const [{ data, error }, unitPrice] = await Promise.all([
    ctx.user.rpc('charge_credits_oauth', { p_action_type: action, p_idempotency_key: key }).single(),
    price(ctx, action),
  ])
  if (error || !data) {
    console.error('charge_credits_oauth', error)
    return { ok: false, reply: failure('Could not charge credits right now. Nothing was charged; try again shortly.') }
  }
  const c = data as { success: boolean; new_balance: number | null; message: string }
  if (c.success) {
    const replayed = c.message === 'replayed'
    // What this call cost, for the usage log (mcp_tool_calls.credits_charged).
    const credits = replayed ? 0 : unitPrice ?? 0
    return { ok: true, balance: Number(c.new_balance), replayed, credits }
  }
  if (c.message === 'insufficient_balance') {
    const p = unitPrice
    return { ok: false, reply: failure(
      `This needs ${p ?? '?'} credits and the connected wallet has ${Number(c.new_balance ?? 0)}. ` +
      `Top up at ${TOP_UP_URL}, then ask again.`) }
  }
  if (c.message === 'no_wallet')
    return { ok: false, reply: failure('This connection has no wallet attached. Reconnect Checks Wiki and sign in with your wallet.') }
  return { ok: false, reply: failure(`Could not charge credits (${c.message}).`) }
}

interface TokenInfo {
  token_id: number; checks_count: number; color_band: string; gradient: string; speed: string; shift: string
  eth_price: number | null; is_tokenstr: boolean; is_listed: boolean; is_burned: boolean
}

async function tokens(ctx: Ctx, ids: number[]): Promise<Map<number, TokenInfo>> {
  if (!ids.length) return new Map()
  const { data } = await ctx.service.from('all_checks')
    .select('token_id, checks_count, color_band, gradient, speed, shift, eth_price, is_tokenstr, is_listed, is_burned')
    .in('token_id', [...new Set(ids)])
  return new Map(((data ?? []) as TokenInfo[]).map(t => [t.token_id, t]))
}

/** "listed 2 of 4 · 0.41 ETH" — what it would cost to buy the four today. */
function buyable(ids: number[], info: Map<number, TokenInfo>): { text: string; listed: number; cost: number | null } {
  const listed = ids.filter(id => { const t = info.get(id); return t && !t.is_burned && (t.is_listed || t.is_tokenstr) && t.eth_price })
  const cost = listed.reduce((s, id) => s + (info.get(id)!.eth_price ?? 0), 0)
  return { listed: listed.length, cost: listed.length ? cost : null,
    text: listed.length ? `${listed.length} of 4 buyable · ${eth(cost)}` : 'none listed' }
}

const recipeText = (ids: number[]) => `(#${ids[0]} + #${ids[1]}) + (#${ids[2]} + #${ids[3]})`

// ── get_pattern_recipes ─────────────────────────────────────────────────────

async function patternRecipes(ctx: Ctx, { cellsKey, page }: { cellsKey: string; page: number }) {
  if (!CELLS_KEY_RE.test(cellsKey)) return failure('cellsKey must look like "3,7,12,18" (from find_pattern).')
  // Look the layout up first, free, so an unknown key is never charged.
  const { data: layout } = await ctx.service.from('pattern_layouts')
    .select('cells_key, minority_size, variety, total_recipes').eq('cells_key', cellsKey).maybeSingle()
  if (!layout) return failure(`No known layout ${cellsKey}. Use find_pattern to get a layout's cellsKey.`)

  const charged = await charge(ctx, 'pattern_query', `mcp:pattern:${cellsKey}:${utcDay()}`)
  if (!charged.ok) return charged.reply

  let recipes
  try { recipes = await getRecipes(ctx.service, cellsKey, RECIPES_PER_LAYOUT) } catch (e) {
    console.error(e)
    // Charged but not served: the same call today replays the charge.
    return failure('The pattern library is unavailable right now. You were charged once; asking again today is free.')
  }
  const pages = Math.max(1, Math.ceil(recipes.length / RECIPES_PER_PAGE))
  const p = Math.min(Math.max(page, 1), pages)
  const slice = recipes.slice((p - 1) * RECIPES_PER_PAGE, p * RECIPES_PER_PAGE)
  const info = await tokens(ctx, slice.flatMap(r => r.ids))

  const rows = slice.map((r, i) => {
    const b = buyable(r.ids, info)
    return {
      n: (p - 1) * RECIPES_PER_PAGE + i + 1, recipe: r.ids,
      colours: { minority: hueFamilyOf(r.minHex), majority: hueFamilyOf(r.majHex), minorityHex: r.minHex, majorityHex: r.majHex },
      buyable: b.listed, buyCost: b.cost, _text: b.text,
    }
  })
  const text = [
    `Layout ${cellsKey} · ${layout.minority_size}-check shape · ${layout.variety} colour pairs · ${layout.total_recipes} recipes`,
    (charged.replayed ? 'Already paid for this layout today' : `Charged ${charged.credits} credits for this layout`) + ` · ${charged.balance} left. Its other pages are free until midnight UTC.`,
    '',
    ...rows.map(r => `${String(r.n).padStart(3)}. ${recipeText(r.recipe)} · ${r.colours.minority} on ${r.colours.majority} · ${r._text}`),
    '',
    p < pages ? `Page ${p} of ${pages}. Ask for page ${p + 1} for more.` : `Page ${p} of ${pages}.`,
  ].join('\n')
  return result(text, { cellsKey, page: p, pages, balance: charged.balance, charged: charged.credits,
    recipes: rows.map(({ _text, ...r }) => r) })
}

// ── search_composites ───────────────────────────────────────────────────────

async function searchComposites(ctx: Ctx, args: {
  checks?: number[]; colorBand?: string[]; gradient?: string[]; speed?: string[]; shift?: string[]
  priceMin?: number; priceMax?: number; limit: number
}) {
  const f: TraitFilters = {
    checks: args.checks ?? [], colorBand: args.colorBand ?? [], gradient: args.gradient ?? [],
    speed: args.speed ?? [], shift: args.shift ?? [], priceMin: args.priceMin ?? null, priceMax: args.priceMax ?? null,
  }
  if (!f.checks.length && !f.colorBand.length && !f.gradient.length && !f.speed.length && !f.shift.length &&
      f.priceMin === null && f.priceMax === null) return failure('Give at least one trait or price filter.')

  const searchKey = `mcp:search:${await filtersHash(f)}`
  // Reserve this sample first: the bump is atomic, so concurrent asks each get
  // their own slot instead of all reading the same count and riding one charge.
  const { data: served, error: rollErr } = await ctx.user.rpc('mcp_search_roll', { p_search_key: searchKey, p_bump: true })
  if (rollErr) {
    console.error('mcp_search_roll', rollErr)
    return failure('Search is unavailable right now. Nothing was charged; try again shortly.')
  }
  const release = () => ctx.user.rpc('mcp_search_unroll', { p_search_key: searchKey })
  const { bucket, freeLeftAfter } = rerollBucket(Number(served) - 1)
  const charged = await charge(ctx, 'search_query', `${searchKey}:${utcDay()}${bucket ? `:${bucket}` : ''}`)
  if (!charged.ok) { await release(); return charged.reply }

  let found
  try { found = await runTraitSearch(ctx.service, f, args.limit) } catch (e) {
    console.error(e)
    await release()
    return failure('Search is unavailable right now. You were charged once; the same search again today is free.')
  }
  const rerollNote = freeLeftAfter > 0
    ? `${freeLeftAfter} free re-roll${freeLeftAfter === 1 ? '' : 's'} of this search left today, each a new sample.`
    : `That was the last free re-roll; asking this search again today costs ${await price(ctx, 'search_query') ?? 'the search price in'} credits.`
  const rows = found.rows.map(r => ({
    recipe: [r.keeper_1_id, r.burner_1_id, r.keeper_2_id, r.burner_2_id],
    checks: r.abcd_checks, colorBand: r.abcd_color_band, gradient: r.abcd_gradient,
    speed: r.abcd_speed, shift: r.abcd_shift, totalCost: r.total_cost,
    source: r.tokenstr_count === 4 ? 'Token Works' : 'OpenSea',
  }))
  const text = [
    `${found.total} composites match · showing a random ${rows.length}.`,
    (charged.replayed ? 'Free re-roll' : `Charged ${charged.credits} credits`) + ` · ${charged.balance} left. ${rerollNote}`,
    '',
    ...rows.map((r, i) => `${String(i + 1).padStart(3)}. ${recipeText(r.recipe)} → ${r.checks} checks, ${r.colorBand}, ` +
      `${r.gradient} gradient, ${r.speed}, ${r.shift} · ${eth(r.totalCost)} via ${r.source}`),
    ...(rows.some(r => r.source === 'Token Works') ? ['', `Token Works tokens are bought from the TokenStrategy vault: ${TOKEN_WORKS_URL}`] : []),
  ].join('\n')
  return result(text, { total: found.total, balance: charged.balance, charged: charged.credits, composites: rows })
}

// ── get_composite ───────────────────────────────────────────────────────────

async function getComposite(ctx: Ctx, a: { keeper1: number; burner1: number; keeper2: number; burner2: number }) {
  const ids = [a.keeper1, a.burner1, a.keeper2, a.burner2]
  if (new Set(ids).size !== 4) return failure('A recipe uses four different tokens.')
  const info = await tokens(ctx, ids)
  const missing = ids.filter(id => !info.has(id))
  if (missing.length) return failure(`Not in the index: ${missing.map(m => `#${m}`).join(', ')}.`)
  const burned = ids.filter(id => info.get(id)!.is_burned)
  if (burned.length) return failure(`Already burned, so this recipe can't be made: ${burned.map(b => `#${b}`).join(', ')}.`)

  const charged = await charge(ctx, 'recipe_view', `mcp:recipe:${ids.join(',')}:${utcDay()}`)
  if (!charged.ok) return charged.reply

  const { data: perm } = await ctx.service.from('permutations')
    .select('abcd_checks, abcd_color_band, abcd_gradient, abcd_speed, abcd_shift, total_cost')
    .eq('keeper_1_id', a.keeper1).eq('burner_1_id', a.burner1).eq('keeper_2_id', a.keeper2).eq('burner_2_id', a.burner2)
    .maybeSingle()
  const role = ['keeper 1', 'burner 1', 'keeper 2', 'burner 2']
  const where = (t: TokenInfo) => t.is_tokenstr ? `Token Works ${eth(t.eth_price)}`
    : t.is_listed ? `OpenSea ${eth(t.eth_price)}` : 'not listed'
  const b = buyable(ids, info)
  const lines = [
    `Recipe ${recipeText(ids)}`,
    perm ? `Result: ${perm.abcd_checks} checks, colour band ${perm.abcd_color_band}, gradient ${perm.abcd_gradient}, ` +
           `speed ${perm.abcd_speed}, shift ${perm.abcd_shift}.`
         : 'Result traits: not in the precomputed feeds (it is still a valid recipe if the checks counts match).',
    '',
    ...ids.map((id, i) => { const t = info.get(id)!
      return `  ${role[i].padEnd(8)} #${id} — ${t.checks_count} checks, ${t.color_band}, ${t.gradient} gradient · ${where(t)}` }),
    '',
    `To make it today: ${b.text}.` + (b.listed < 4 ? ' The rest are held and would have to be bought privately.' : ''),
    (charged.replayed ? 'Already paid for this recipe today' : `Charged ${charged.credits} credits`) + ` · ${charged.balance} left.`,
    ...(ids.some(id => info.get(id)!.is_tokenstr) ? [`Token Works tokens are bought from the TokenStrategy vault: ${TOKEN_WORKS_URL}`] : []),
  ]
  return result(lines.join('\n'), {
    recipe: ids, result: perm ?? null, buyable: b.listed, buyCost: b.cost, balance: charged.balance, charged: charged.credits,
    tokens: ids.map(id => info.get(id)),
  })
}

// ── my_credits ──────────────────────────────────────────────────────────────

async function myCredits(ctx: Ctx) {
  const { data, error } = await ctx.user.rpc('my_credit_balance').maybeSingle()
  if (error) return failure(`Could not read the balance (${error.message}).`)
  if (!data) return failure('This connection has no wallet attached. Reconnect Checks Wiki and sign in with your wallet.')
  const { data: prices } = await ctx.service.from('pricing_config').select('action_type, price_credits')
  const p = Object.fromEntries(((prices ?? []) as { action_type: string; price_credits: string }[])
    .map(r => [r.action_type, Number(r.price_credits)]))
  const w = data.wallet_address as string
  const text = [
    `Wallet ${w.slice(0, 6)}…${w.slice(-4)} has ${Number(data.balance_credits)} credits.`,
    `Prices: pattern recipes ${p.pattern_query}, trait search ${p.search_query}, recipe detail ${p.recipe_view}. ` +
      'Everything else is free.',
    `Buy more at ${TOP_UP_URL}.`,
  ].join('\n')
  return result(text, { wallet: w, balance: Number(data.balance_credits), prices: p })
}

// ── Registration ────────────────────────────────────────────────────────────

const traitList = z.array(z.string().max(32)).max(8).optional()

export function registerPaidTools(server: McpServer, ctx: Ctx) {
  server.registerTool('get_pattern_recipes', {
    title: 'Recipes for a pattern layout (0.5 credits)',
    description: 'The four-token recipes known to produce a pattern layout from find_pattern, best colour pair first, ' +
      '10 per page, with how many of each recipe\'s tokens can be bought today. Costs 0.5 credits per layout per day; ' +
      'further pages of the same layout that day are free. Tell the person the price before the first call.',
    inputSchema: z.object({
      cellsKey: z.string().max(60).describe('The layout\'s cellsKey from find_pattern, e.g. "3,7,12,18".'),
      page: z.number().int().min(1).max(50).default(1),
    }),
    annotations: PAID,
  }, args => patternRecipes(ctx, args))

  server.registerTool('search_composites', {
    title: 'Search composites by trait (0.5 credits)',
    description: 'Every Token Works and fully-listed OpenSea composite whose resulting traits match, as a random sample ' +
      'with the total count and what each costs. OR within a trait, AND across traits. Values as on Checks: checks ' +
      '(20, 5 or 4), colorBand ("Eighty", "Sixty", "Forty", "Twenty", "Ten", "Five", "One"), gradient ' +
      '("None", "Linear", "Double Linear", "Reflected", "Double Angled", "Angled", "Linear Z"), speed ("2x", "1x", "0.5x"), ' +
      'shift ("IR", "UV"). Costs 0.5 credits per distinct search per day, which includes 3 free re-rolls (the same search again, a new sample); ' +
      'after those, asking it again charges again. Tell the person the price before the first call.',
    inputSchema: z.object({
      checks: z.array(z.number().int().min(1).max(80)).max(8).optional(),
      colorBand: traitList, gradient: traitList, speed: traitList, shift: traitList,
      priceMin: z.number().min(0).optional().describe('ETH, total cost of the four tokens.'),
      priceMax: z.number().min(0).optional(),
      limit: z.number().int().min(1).max(25).default(10),
    }),
    annotations: PAID,
  }, args => searchComposites(ctx, args))

  server.registerTool('get_composite', {
    title: 'One recipe in full (0.25 credits)',
    description: 'Full detail for one recipe — keeper 1 + burner 1, then keeper 2 + burner 2: each token\'s traits and ' +
      'price, the resulting composite\'s traits, and what it costs to buy the four today. 0.25 credits per recipe per day.',
    inputSchema: z.object({
      keeper1: z.number().int().min(0).max(20000), burner1: z.number().int().min(0).max(20000),
      keeper2: z.number().int().min(0).max(20000), burner2: z.number().int().min(0).max(20000),
    }),
    annotations: PAID,
  }, args => getComposite(ctx, args))

  server.registerTool('my_credits', {
    title: 'Credit balance',
    description: 'The connected wallet\'s Checks Wiki credit balance, the prices, and where to buy more. Free.',
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, () => myCredits(ctx))
}
