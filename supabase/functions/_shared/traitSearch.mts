// supabase/functions/_shared/traitSearch.mts
//
// The global trait search: every Token Works and fully-listed market composite
// whose resulting traits match. Paid (`search_query` credits), so it is only
// ever run server-side with the service role — by the `trait-search` edge
// function for explore.checks.wiki, and by the MCP server's paid tool. Since
// migration 087 the views it reads are not readable by anon.

// deno-lint-ignore no-explicit-any
type Db = any

export const TRAIT_SEARCH_LIMIT = 500

export interface TraitFilters {
  checks: number[]
  colorBand: string[]
  gradient: string[]
  speed: string[]
  shift: string[]
  priceMin: number | null
  priceMax: number | null
}

export interface TraitSearchRow {
  keeper_1_id: number; burner_1_id: number; keeper_2_id: number; burner_2_id: number
  abcd_checks: number; abcd_color_band: string; abcd_gradient: string
  abcd_speed: string; abcd_shift: string; total_cost: number | null; tokenstr_count: number
}

const COLUMNS =
  'keeper_1_id, burner_1_id, keeper_2_id, burner_2_id, abcd_checks, abcd_color_band, ' +
  'abcd_gradient, abcd_speed, abcd_shift, total_cost, tokenstr_count'

const str = (v: unknown, max = 8) =>
  Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string' && s.length <= 32).slice(0, max) : []
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v
  : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null)

/** Accepts the site's SearchFilters shape (strings) or numbers; drops anything else. */
export function parseTraitFilters(raw: unknown): TraitFilters | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const checks = (Array.isArray(r.checks) ? r.checks : []).map(num)
    .filter((n): n is number => n !== null && Number.isInteger(n) && n > 0 && n <= 80).slice(0, 8)
  const f: TraitFilters = {
    checks, colorBand: str(r.colorBand), gradient: str(r.gradient), speed: str(r.speed), shift: str(r.shift),
    priceMin: num(r.priceMin), priceMax: num(r.priceMax),
  }
  return hasFilters(f) ? f : null
}

export function hasFilters(f: TraitFilters): boolean {
  return f.checks.length > 0 || f.colorBand.length > 0 || f.gradient.length > 0 ||
    f.speed.length > 0 || f.shift.length > 0 || f.priceMin !== null || f.priceMax !== null
}

/** Order-independent identity of a filter set, for idempotency keys. */
export async function filtersHash(f: TraitFilters): Promise<string> {
  const canon = JSON.stringify({
    c: [...f.checks].sort(), b: [...f.colorBand].sort(), g: [...f.gradient].sort(),
    s: [...f.speed].sort(), h: [...f.shift].sort(), lo: f.priceMin, hi: f.priceMax,
  })
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canon))
  return [...new Uint8Array(digest)].slice(0, 8).map(b => b.toString(16).padStart(2, '0')).join('')
}

// deno-lint-ignore no-explicit-any
function apply(q: any, f: TraitFilters): any {
  if (f.checks.length)    q = q.in('abcd_checks', f.checks)
  if (f.colorBand.length) q = q.in('abcd_color_band', f.colorBand)
  if (f.gradient.length)  q = q.in('abcd_gradient', f.gradient)
  if (f.speed.length)     q = q.in('abcd_speed', f.speed)
  if (f.shift.length)     q = q.in('abcd_shift', f.shift)
  if (f.priceMin !== null) q = q.gte('total_cost', f.priceMin)
  if (f.priceMax !== null) q = q.lte('total_cost', f.priceMax)
  return q
}

/**
 * Up to `limit` matches from a random window (so a repeat call reshuffles),
 * plus the total match count. Same semantics the client-side search had.
 */
export async function runTraitSearch(db: Db, f: TraitFilters, limit = TRAIT_SEARCH_LIMIT):
  Promise<{ total: number; rows: TraitSearchRow[] }> {
  const { count, error: countErr } = await apply(
    db.from('searchable_permutations').select('*', { count: 'exact', head: true }), f)
  if (countErr) throw countErr
  const total = count ?? 0
  const lim = Math.min(Math.max(limit, 1), TRAIT_SEARCH_LIMIT)
  const offset = total > lim ? Math.floor(Math.random() * (total - lim)) : 0
  const { data, error } = await apply(db.from('searchable_permutations').select(COLUMNS), f)
    .order('rand_key').range(offset, offset + lim - 1)
  if (error) throw error
  return { total, rows: (data ?? []) as TraitSearchRow[] }
}
