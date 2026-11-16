// supabase/functions/mcp/index.ts
//
// Checks Wiki MCP server: remote, Streamable HTTP, added by URL — nothing to
// install. Two endpoints, same server:
//
//   …/functions/v1/mcp          free tools, no sign-in
//   …/functions/v1/mcp/wallet   free + paid tools; the client signs in once
//                               (OAuth 2.1 via Supabase Auth, approved with the
//                               person's wallet on checks.wiki/explore/connect)
//
// Free:  checkmath_current, checkmath_history, get_check, list_curated, find_pattern
// Paid:  get_pattern_recipes, search_composites, get_composite, my_credits (paid.ts)
//
// Paid tools spend the same credits, at the same prices, as the site. Credits
// are only bought on the site; a short balance answers with the one top-up link.
//
// Deploy: supabase functions deploy mcp --no-verify-jwt
//   (config.toml also sets verify_jwt = false: the free endpoint takes no JWT,
//   and the wallet endpoint validates its OAuth token itself.)

import { createClient } from 'npm:@supabase/supabase-js@2'
import { createMcpHandler, McpServer } from 'npm:@modelcontextprotocol/server@2.4.0'
import { z } from 'npm:zod@^4.2.0'
import { HUE_FAMILIES, hueFamilyOf, type HueFamily } from '../_shared/patternHues.mts'
import {
  buildL2RenderMap, computeL2, fromJSON, resolveCheckColors, simulateCompositeJS, type CheckStructJSON,
} from '../_shared/checksArt.ts'
import { registerPaidTools } from './paid.ts'
import { clientFromUserAgent, withUsage, type UsageCtx } from './usage.ts'
import {
  GRID_CELLS, TOKEN_WORKS_URL, cellsToMask, checkTraitsLine, colourGridArt, familyMix, textResult, decodeHuePairs, eth, gridArt, orderPairs, pairLabel,
} from './format.ts'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!
const supabase = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } })
const service = createClient(SUPABASE_URL, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })

// Public URLs. Inside the function the path arrives as /mcp/…, without the
// /functions/v1 prefix the outside world uses.
const CURATED_URL = 'https://checks.wiki/explore/curated'

const PUBLIC_BASE = `${SUPABASE_URL}/functions/v1/mcp`
const WALLET_RESOURCE = `${PUBLIC_BASE}/wallet`
const RESOURCE_METADATA_URL = `${WALLET_RESOURCE}/.well-known/oauth-protected-resource`
// The same wallet endpoint as checks.wiki publishes it: Vercel rewrites
// checks.wiki/api/mcp → …/functions/v1/mcp/site (apps/landing/vercel.json), so
// the URL people install never names the Supabase project. A token's resource
// must match the URL the client connected to, so each entry point advertises
// its own; the direct Supabase URL keeps working for existing installs.
const SITE_RESOURCE = 'https://checks.wiki/api/mcp'
const SITE_METADATA_URL = 'https://checks.wiki/.well-known/oauth-protected-resource/api/mcp'
// The authorization server clients are pointed at. checks.wiki publishes
// Supabase Auth's metadata with two fields swapped (apps/landing/public/
// .well-known/oauth-authorization-server): issuer, and an authorize URL on
// checks.wiki that redirects to Supabase. So the sign-in link people see is
// checks.wiki's; registration and tokens still go straight to Supabase.
const AUTH_SERVER = 'https://checks.wiki'

const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const

type Content = { type: 'text'; text: string }
function result(text: string, structured: Record<string, unknown>) {
  return textResult(text, structured)
}
function failure(text: string) {
  return { content: [{ type: 'text', text } as Content], isError: true }
}

// ── Checkmath ────────────────────────────────────────────────────────────────

interface CombinationItem {
  tokenId: number; ethPrice: number; checksCount: number
  collection: 'checks-vv' | 'editions'; tokenWorks?: boolean
}

function tierLines(items: CombinationItem[]): string[] {
  const tiers = new Map<string, CombinationItem[]>()
  for (const it of items) {
    const label = it.collection === 'editions'
      ? 'Editions'
      : `${it.checksCount}-checks${it.tokenWorks ? ' (Token Works)' : ''}`
    tiers.set(label, [...(tiers.get(label) ?? []), it])
  }
  return [...tiers.entries()]
    .sort((a, b) => b[1][0].checksCount - a[1][0].checksCount)
    .map(([label, list]) => {
      const ids = [...list].sort((a, b) => a.ethPrice - b.ethPrice).map(i => `#${i.tokenId}`).join(', ')
      return `  ${label} × ${list.length} — ${eth(list.reduce((s, i) => s + i.ethPrice, 0))}: ${ids}`
    })
}

async function checkmathCurrent() {
  const { data, error } = await supabase
    .from('checkmath_snapshots')
    .select('computed_at, cheapest_single_price, cheapest_single_token_id, cheapest_single_is_tokenworks, ' +
            'optimal_combination, optimal_combination_cost, ' +
            'optimal_combination_no_editions, optimal_combination_no_editions_cost')
    .order('computed_at', { ascending: false }).limit(1).single()
  if (error || !data) return failure(`Checkmath is unavailable right now (${error?.message ?? 'no snapshot'}).`)
  const s = data as Record<string, any>

  const buy: number | null = s.cheapest_single_price
  // The no-Editions bag is the executable one: an Edition must be minted into
  // a Checks Original before it can merge, so the with-Editions total is a
  // price signal, not something you can buy and compose as listed.
  const compose: number | null = s.optimal_combination_no_editions_cost
  const items: CombinationItem[] = s.optimal_combination_no_editions?.items ?? []
  const withEditions: number | null = s.optimal_combination_cost

  const lines: string[] = []
  if (buy === null || compose === null) {
    lines.push('Not enough is listed right now to compare buying a single check against composing one.')
  } else {
    const buyWins = buy <= compose
    lines.push(`${buyWins ? 'Buying one outright' : 'Composing one'} is cheaper right now — ` +
      `${eth(Math.abs(compose - buy))} less, a ${(Math.max(buy, compose) / Math.min(buy, compose)).toFixed(2)}× gap.`)
  }
  lines.push('')
  lines.push(`Buy: cheapest single check ${eth(buy)}` +
    (s.cheapest_single_token_id ? ` (#${s.cheapest_single_token_id}${s.cheapest_single_is_tokenworks ? ', Token Works' : ''})` : ''))
  lines.push(`Compose: cheapest set of listed Checks that merges into one, ${eth(compose)} across ${items.length} tokens:`)
  lines.push(...tierLines(items))
  if (withEditions !== null) lines.push(`(Counting Editions as 80-checks it would be ${eth(withEditions)}, but Editions must be minted into Originals first.)`)
  if (items.some(i => i.tokenWorks)) lines.push(`Token Works tokens are bought from the TokenStrategy vault, not OpenSea: ${TOKEN_WORKS_URL}`)
  lines.push(`As of ${new Date(s.computed_at).toISOString().slice(0, 16).replace('T', ' ')} UTC (updates hourly).`)

  return result(lines.join('\n'), {
    computedAt: s.computed_at,
    buy: { price: buy, tokenId: s.cheapest_single_token_id, tokenWorks: s.cheapest_single_is_tokenworks },
    compose: { price: compose, items },
    composeWithEditions: withEditions,
  })
}

async function checkmathHistory({ days }: { days: number }) {
  const { data, error } = await supabase.rpc('get_checkmath_daily_history', { p_days: days })
  if (error) return failure(`History is unavailable right now (${error.message}).`)
  const rows = (data ?? []) as Record<string, any>[]
  if (!rows.length) return failure('No history in that range.')
  // Rows are already daily MINs, and compose_premium_low is the per-snapshot
  // compose/buy ratio's daily low — never recompute it from the two lows.
  const lines = [`Daily lows since ${rows[0].day} (ETH). Compose here counts Editions, as the Checkmath chart does.`,
    'day         buy     compose  compose÷buy  sales  composites']
  for (const r of rows) {
    lines.push(`${r.day}  ${(r.buy_low ?? NaN).toFixed(2).padStart(6)}  ${(r.compose_low ?? NaN).toFixed(2).padStart(7)}` +
      `  ${(r.compose_premium_low ?? NaN).toFixed(2).padStart(11)}  ${String(r.sales).padStart(5)}  ${String(r.composites).padStart(10)}`)
  }
  return result(lines.join('\n'), { days: rows })
}

// ── Explore ──────────────────────────────────────────────────────────────────

async function getCheck({ tokenId }: { tokenId: number }) {
  const { data, error } = await supabase
    .from('all_checks')
    .select('token_id, owner, is_burned, checks_count, color_band, gradient, speed, shift, eth_price, is_tokenstr, is_listed')
    .eq('token_id', tokenId).maybeSingle()
  if (error) return failure(`Lookup failed (${error.message}).`)
  if (!data) return failure(`Checks VV #${tokenId} isn't in the index.`)
  const c = data as Record<string, any>
  const where = c.is_burned ? 'Burned (composited away).'
    : c.is_tokenstr ? `Held by Token Works${c.eth_price ? `, buyable for ${eth(c.eth_price)} from the vault` : ''}.`
    : c.is_listed ? `Listed on OpenSea for ${eth(c.eth_price)}.`
    : 'Held, not listed.'
  const text = [
    `Checks VV #${c.token_id} — ${checkTraitsLine(c as Parameters<typeof checkTraitsLine>[0])}`,
    where,
  ].join('\n')
  return result(text, {
    tokenId: c.token_id, checks: c.checks_count, colorBand: c.color_band, gradient: c.gradient,
    speed: c.speed, shift: c.shift, burned: c.is_burned, tokenWorks: c.is_tokenstr,
    listed: c.is_listed, ethPrice: c.eth_price, owner: c.owner,
  })
}

/**
 * The hex colour of each check in a curated composite, in drawing order. The
 * same four steps the recipes function runs (compose there); null if a row's
 * structs are missing, so one bad row costs its grid rather than the list.
 */
// deno-lint-ignore no-explicit-any
function compositeColours(r: Record<string, any>): string[] | null {
  try {
    const k1 = fromJSON(r.k1_struct as CheckStructJSON), b1 = fromJSON(r.b1_struct as CheckStructJSON)
    const k2 = fromJSON(r.k2_struct as CheckStructJSON), b2 = fromJSON(r.b2_struct as CheckStructJSON)
    const l1a = simulateCompositeJS(k1, b1, Number(r.burner_1_id))
    const l1b = simulateCompositeJS(k2, b2, Number(r.burner_2_id))
    const abcd = computeL2(l1a, l1b)
    return resolveCheckColors(abcd, buildL2RenderMap(l1a, l1b, b1, b2)).checkColors.map(c => c === '000' ? '000000' : c)
  } catch {
    return null
  }
}

async function listCurated(args: { checks?: number; colorBand?: string; gradient?: string; limit: number; offset: number }) {
  // Service role: the function is closed to anon (migration 095), because its
  // rows carry the recipes. Only traits and like counts leave this handler.
  const { data, error } = await service.rpc('get_curated_outputs', {
    p_checks: args.checks ?? null, p_color_band: args.colorBand ?? null, p_gradient: args.gradient ?? null,
    p_limit: args.limit, p_offset: args.offset,
  })
  if (error) return failure(`Curated list is unavailable (${error.message}).`)
  const rows = (data ?? []) as Record<string, any>[]
  if (!rows.length) return result('No curated composites match.', { items: [] })
  // What a curated composite looks like and who liked it, but not the four
  // tokens that make it: the site charges credits to open a curated recipe, and
  // a free tool that printed them was a way round that. Its colours are
  // worked out here from the recipe, the way the recipes function draws the
  // site's art, and only the colours leave.
  const items = rows.map(r => {
    const colours = compositeColours(r)
    return {
      checks: r.abcd_checks, colorBand: r.abcd_color_band, gradient: r.abcd_gradient,
      speed: r.abcd_speed, shift: r.abcd_shift, likes: Number(r.like_count), curator: r.first_curator,
      colours,
    }
  })
  const lines = [`${items.length} curated composites. Each grid is the composite's checks in order, one colour per check.`]
  items.forEach((it, i) => {
    lines.push('')
    lines.push(`${args.offset + i + 1}. ${it.checks} checks, ${it.colorBand}, ${it.gradient} gradient` +
      ` · ♥ ${it.likes}${it.curator ? ` · curated by ${it.curator}` : ''}`)
    if (it.colours) {
      lines.push('```', colourGridArt(it.colours), '```')
      lines.push(`Colours: ${familyMix(it.colours, hueFamilyOf)}`)
    }
  })
  lines.push('')
  lines.push(`See them, and open a recipe for credits, at ${CURATED_URL}`)
  return result(lines.join('\n'), { items })
}

const hueEnum = z.enum(HUE_FAMILIES)

async function findPattern(args: {
  cells?: number[]; majorityColors?: HueFamily[]; minorityColors?: HueFamily[]
  minSize: number; maxSize: number; limit: number
}) {
  const cells = [...new Set(args.cells ?? [])].sort((a, b) => a - b)
  if (!cells.length && !args.majorityColors?.length && !args.minorityColors?.length)
    return failure('Give a shape (cells), colours, or both.')
  const { data, error } = await supabase.rpc('find_pattern_layouts', {
    p_mask: cellsToMask(cells),
    p_majority: args.majorityColors ?? null,
    p_minority: args.minorityColors ?? null,
    p_min_size: args.minSize, p_max_size: args.maxSize, p_limit: args.limit,
  })
  if (error) return failure(`Pattern search failed (${error.message}).`)
  const rows = (data ?? []) as Record<string, any>[]
  if (!rows.length) return result('No known layouts match. Try fewer cells or more colour families.', { layouts: [] })

  const layouts = rows.map(r => {
    const layoutCells = (r.cells_key as string).split(',').map(Number)
    const pairs = orderPairs(decodeHuePairs(r.hue_pairs), args.majorityColors, args.minorityColors)
    return {
      cellsKey: r.cells_key as string, cells: layoutCells, minoritySize: r.minority_size as number,
      exact: r.is_exact as boolean, overlap: r.overlap as number,
      colourPairs: r.variety as number, recipes: r.total_recipes as number,
      colourFamilies: pairs.map(pairLabel),
    }
  })
  const blocks = layouts.map((l, i) => [
    `${i + 1}. Layout ${l.cellsKey}${l.exact ? ' (exact match)' : cells.length ? ` (${l.overlap}/${cells.length} of your cells)` : ''}`,
    '```', gridArt(l.cells), '```',
    `${l.minoritySize}-check shape · ${l.recipes} known recipes · ${l.colourPairs} colour pairs: ` +
      l.colourFamilies.slice(0, 4).join(', ') + (l.colourFamilies.length > 4 ? ', …' : ''),
  ].join('\n'))
  const text = [
    `${layouts.length} ${layouts.length === 1 ? 'layout' : 'layouts'}. ■ = the shape (minority colour), · = the background (majority colour).`,
    '', blocks.join('\n\n'), '',
    'Recipes for a layout cost 0.5 credits (get_pattern_recipes, on the signed-in Checks Wiki connection).',
  ].join('\n')
  return result(text, { layouts })
}

// ── Server ───────────────────────────────────────────────────────────────────

// deno-lint-ignore no-explicit-any
function buildServer(paid: { user: any } | null, usage: UsageCtx) {
  const server = new McpServer({ name: 'checks-wiki', version: '0.2.0' })
  // Every tool, free and paid, is wrapped once here so none can be added
  // without being logged to mcp_tool_calls.
  const register = server.registerTool.bind(server)
  // deno-lint-ignore no-explicit-any
  server.registerTool = ((name: string, config: any, handler: any) =>
    register(name, config, withUsage(name, usage, handler) as any)) as typeof server.registerTool

  server.registerTool('checkmath_current', {
    title: 'Single check: buy or compose?',
    description: 'Whether it is cheaper right now to buy a single check (a Checks VV token with 1 check; 64 of them make a Black Check) ' +
      'outright or to buy the cheapest set of listed Checks VV tokens that merge into one, with the exact tokens. ' +
      'Updates hourly.',
    inputSchema: z.object({}),
    annotations: READ_ONLY,
  }, checkmathCurrent)

  server.registerTool('checkmath_history', {
    title: 'Single check price history',
    description: 'Daily lows for buying vs composing a single check, plus sales and composites per day.',
    inputSchema: z.object({ days: z.number().int().min(1).max(365).default(30) }),
    annotations: READ_ONLY,
  }, checkmathHistory)

  server.registerTool('get_check', {
    title: 'Look up a Checks VV token',
    description: 'Traits (checks count, colour band, gradient, speed, shift), price and holder class for one Checks VV token id.',
    inputSchema: z.object({ tokenId: z.number().int().min(0).max(20000) }),
    annotations: READ_ONLY,
  }, getCheck)

  server.registerTool('list_curated', {
    title: 'Community-curated composites',
    description: 'Composites the Checks Wiki community has hearted: what each looks like (its traits, and the colour of every check ' +
      'as a grid of hex codes in drawing order) and how many likes it has. ' +
      'The four-token recipe behind one is opened on the site, for credits. Filter by resulting checks count, colour band ' +
      '(e.g. "Eighty", "Sixty", "Forty", "Twenty", "Ten", "Five", "One") or gradient (e.g. "None", "Linear", "Linear Z", "Double Angled", "Reflected").',
    inputSchema: z.object({
      checks: z.number().int().optional(),
      colorBand: z.string().max(20).optional(),
      gradient: z.string().max(20).optional(),
      limit: z.number().int().min(1).max(50).default(10),
      offset: z.number().int().min(0).default(0),
    }),
    annotations: READ_ONLY,
  }, listCurated)

  server.registerTool('find_pattern', {
    title: 'Find composite patterns by shape and colour',
    description: [
      'Searches the library of 20-check composite patterns that recipes are known to produce.',
      'A 20-check composite is a grid 4 columns wide and 5 rows tall. Cells are numbered row by row from the top-left:',
      'row 1 = 0 1 2 3, row 2 = 4 5 6 7, row 3 = 8 9 10 11, row 4 = 12 13 14 15, row 5 = 16 17 18 19.',
      'A pattern is a two-colour composite: a SHAPE of 2–10 cells in the minority colour on a BACKGROUND of the majority colour.',
      'Colours are matched by family: ' + HUE_FAMILIES.join(', ') + '.',
      'For a descriptive request, translate it into cells and colours yourself, e.g.',
      '"ocean" → majority blue or teal, a wave-like band in the lower rows (cells 12–19) as the shape;',
      '"sunset" → majority orange or red with a yellow shape low in the grid; "a cross" → cells 1,5,9,13,17 plus 8,10.',
      'Leave cells out to search by colour alone, or colours out to search by shape alone. Close matches are returned',
      'when there is no exact layout, ranked by how many of the given cells they share.',
    ].join(' '),
    inputSchema: z.object({
      cells: z.array(z.number().int().min(0).max(GRID_CELLS - 1)).max(GRID_CELLS).optional()
        .describe('Cells of the shape (minority colour), 0–19.'),
      majorityColors: z.array(hueEnum).max(8).optional().describe('Background colour families; any one may match.'),
      minorityColors: z.array(hueEnum).max(8).optional().describe('Shape colour families; any one may match.'),
      minSize: z.number().int().min(2).max(10).default(2),
      maxSize: z.number().int().min(2).max(10).default(10),
      limit: z.number().int().min(1).max(20).default(5),
    }),
    annotations: READ_ONLY,
  }, findPattern)

  if (paid) registerPaidTools(server, { user: paid.user, service })
  return server
}

// The insert runs after the response: EdgeRuntime.waitUntil keeps the
// isolate alive for it, and a failure is only logged.
function background(p: Promise<unknown>) {
  const p2 = p.catch(e => console.error('mcp usage insert:', e instanceof Error ? e.message : e))
  // deno-lint-ignore no-explicit-any
  const rt = (globalThis as any).EdgeRuntime
  if (rt?.waitUntil) rt.waitUntil(p2)
}

// deno-lint-ignore no-explicit-any
function usageFor(req: Request, user: any | null): UsageCtx {
  // The paid wallet is resolved lazily, inside the background insert, so it
  // never adds latency to a call.
  let wallet: Promise<string | null> | undefined
  const resolveWallet = () =>
    (wallet ??= user
      ? user.rpc('oauth_wallet_address').then(
        (r: { data: string | null }) => (r.data ? String(r.data).toLowerCase() : null),
        () => null,
      )
      : Promise.resolve(null))
  return {
    tier: user ? 'paid' : 'free',
    wallet: null,
    client: clientFromUserAgent(req.headers.get('user-agent')),
    log: row => background(resolveWallet().then(async (w: string | null) => {
      const { error } = await service.from('mcp_tool_calls').insert({ ...row, wallet_address: w })
      if (error) throw new Error(error.message)
    })),
  }
}

function freeRequest(req: Request): Promise<Response> {
  const handler = createMcpHandler(() => buildServer(null, usageFor(req, null)), {
    responseMode: 'json',
    onerror: e => console.error('mcp:', e.message),
  })
  return handler.fetch(req)
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type, mcp-protocol-version, mcp-session-id',
  'Access-Control-Expose-Headers': 'www-authenticate',
}

// RFC 9728: tells the client which authorization server issues tokens for
// the wallet endpoint: checks.wiki, whose AS metadata fronts Supabase Auth
// (see AUTH_SERVER above), with dynamic registration.
function protectedResourceMetadata(site: boolean) {
  return Response.json({
    resource: site ? SITE_RESOURCE : WALLET_RESOURCE,
    authorization_servers: [AUTH_SERVER],
    bearer_methods_supported: ['header'],
    resource_name: 'Checks Wiki',
  }, { headers: CORS })
}

function unauthorized(site: boolean, error?: string) {
  const params = [`resource_metadata="${site ? SITE_METADATA_URL : RESOURCE_METADATA_URL}"`]
  if (error) params.push(`error="${error}"`)
  return new Response(JSON.stringify({ error: error ?? 'unauthorized' }), {
    status: 401,
    headers: { ...CORS, 'Content-Type': 'application/json', 'WWW-Authenticate': `Bearer ${params.join(', ')}` },
  })
}

async function walletRequest(req: Request, site: boolean): Promise<Response> {
  const token = req.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]
  if (!token) return unauthorized(site)
  // A Supabase Auth access token issued through the OAuth server (or any
  // session for that user). getUser verifies it with Auth; the wallet is
  // derived from the user's web3 identity inside charge_credits_oauth.
  const { data, error } = await service.auth.getUser(token)
  if (error || !data?.user) return unauthorized(site, 'invalid_token')
  const user = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  })
  const handler = createMcpHandler(() => buildServer({ user }, usageFor(req, user)), {
    responseMode: 'json',
    onerror: e => console.error('mcp/wallet:', e.message),
  })
  return handler.fetch(req)
}

Deno.serve(req => {
  const { pathname } = new URL(req.url)
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
  const site = /\/mcp\/site(\/|$)/.test(pathname)
  if (pathname.endsWith('/.well-known/oauth-protected-resource')) return protectedResourceMetadata(site)
  if (/\/mcp\/(wallet|site)\/?$/.test(pathname)) return walletRequest(req, site)
  return freeRequest(req)
})
