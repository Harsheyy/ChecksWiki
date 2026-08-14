/**
 * populate-market-permutations.ts
 *
 * Nightly refresh of the market half of `permutations` (tokenstr_count = 0) — up to 100K permutations built
 * from market checks (is_tokenstr = false) that are LISTED ON OPENSEA.
 *
 * Eligibility: the token must carry an eth_price (i.e. be listed), and must
 *              have a low color band (Twenty/Ten/Five/One) OR a gradient —
 *              the same quality rule populate-ranked-permutations.ts applies.
 *
 * Why listed-only: a permutation is only servable when all four of its tokens
 * are listed, which is what is_all_listed marks. Sampling blind to price meant
 * 207,103 of 250,000 rows (83%) could never be shown to anyone — the entire
 * servable feed came from just 25 distinct tokens. Building from the listed
 * pool costs nothing in variety and stores a fraction of the rows.
 *
 * Because every row is now built from four listed tokens, is_all_listed starts
 * true for all of them. It still earns its keep: sync-market-prices flips it
 * false hourly as sellers withdraw listings, between nightly rebuilds.
 *
 * Sampling strategy:
 *   - Group eligible listed tokens by checks_count (need ≥ 4 to compute)
 *   - Process groups ascending by checks_count so the rarest bands fill first
 *   - Within each group, weighted shuffle so rare/gradient tokens appear early
 *   - Iterate P(n,4) ordered permutations until the total cap is hit
 *
 * Weight map: One→10, Five→8, Ten→6, Twenty→4, Forty→3, Sixty→2, Eighty/null→1
 * Gradient bonus: +3 if gradient is set and not 'None'
 *
 * Usage:
 *   npm run populate-market
 *   npm run populate-market -- --dry-run   (plan only, touches nothing)
 */

import { createClient } from '@supabase/supabase-js'
import {
  simulateCompositeJS,
  mapCheckAttributes,
  computeL2,
  buildL2RenderMap,
  colorIndexes,
  checkStructFromJSON,
  type CheckStruct,
  type CheckStructJSON,
} from '../lib/engine.js'
import { computeRankScore, isEligibleCheck } from '../lib/rankScore.js'

// ─── Config ───────────────────────────────────────────────────────────────────

const SUPABASE_URL         = process.env.SUPABASE_URL!
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY!
const BATCH_SIZE           = 500
const MAX_TOTAL            = 100_000
const DRY_RUN              = process.argv.includes('--dry-run')

if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
  console.error('Missing env vars. Set SUPABASE_URL, SUPABASE_SERVICE_KEY in backend/.env')
  process.exit(1)
}

// ─── Client ───────────────────────────────────────────────────────────────────

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)

// ─── Types ────────────────────────────────────────────────────────────────────

interface CheckRow {
  token_id:     number
  checks_count: number
  color_band:   string | null
  gradient:     string | null
  check_struct: CheckStructJSON
  eth_price:    number | null
}

interface AllPermRow {
  keeper_1_id:     number
  burner_1_id:     number
  keeper_2_id:     number
  burner_2_id:     number
  abcd_checks:     number | null
  abcd_color_band: string | null
  abcd_gradient:   string | null
  abcd_speed:      string | null
  abcd_shift:      string | null
  color_family:    number | null
  total_cost:      number | null
  is_all_listed:   boolean
  rank_score:      number
  tokenstr_count:  number
}

// ─── Rarity weight for weighted shuffle ───────────────────────────────────────

const BAND_WEIGHT: Record<string, number> = {
  One:    10,
  Five:   8,
  Ten:    6,
  Twenty: 4,
  Forty:  3,
  Sixty:  2,
  Eighty: 1,
}

function tokenWeight(row: CheckRow): number {
  const base    = BAND_WEIGHT[row.color_band ?? ''] ?? 1
  const gradBonus = (row.gradient && row.gradient !== 'None') ? 3 : 0
  return base + gradBonus
}

/** Weighted random sort: each token gets key = -log(rand) / weight.
 *  Sorting ascending by key gives a weighted random permutation where
 *  high-weight tokens appear earlier in expectation. */
function weightedShuffle<T>(items: T[], weight: (t: T) => number): T[] {
  return items
    .map(t => ({ t, key: -Math.log(Math.random()) / weight(t) }))
    .sort((a, b) => a.key - b.key)
    .map(({ t }) => t)
}

// ─── Compute one permutation row ─────────────────────────────────────────────

function computePermutation(
  s0: CheckStruct, id0: number, price0: number | null,
  s1: CheckStruct, id1: number, price1: number | null,
  s2: CheckStruct, id2: number, price2: number | null,
  s3: CheckStruct, id3: number, price3: number | null,
): AllPermRow {
  const l1aStruct  = simulateCompositeJS(s0, s1, id1)
  const l1bStruct  = simulateCompositeJS(s2, s3, id3)
  const abcdStruct = computeL2(l1aStruct, l1bStruct)
  const virtualMap = buildL2RenderMap(l1aStruct, l1bStruct, s1, s3)

  const abcdAttrs = mapCheckAttributes(abcdStruct)
  const getAttr   = (name: string) => abcdAttrs.find(a => a.trait_type === name)?.value ?? null

  let colorFamily: number | null = null
  try {
    const colors = colorIndexes(abcdStruct.stored.divisorIndex, abcdStruct, virtualMap)
    if (colors.length > 0) colorFamily = Math.floor(colors[0] / 10)
  } catch {
    // non-critical — bucket remains null
  }

  const allListed = price0 !== null && price1 !== null && price2 !== null && price3 !== null
  const total_cost = allListed ? price0 + price1 + price2 + price3 : null

  return {
    keeper_1_id:     id0,
    burner_1_id:     id1,
    keeper_2_id:     id2,
    burner_2_id:     id3,
    abcd_checks:     getAttr('Checks') !== null ? Number(getAttr('Checks')) : null,
    abcd_color_band: getAttr('Color Band') as string | null,
    abcd_gradient:   getAttr('Gradient')   as string | null,
    abcd_speed:      getAttr('Speed')      as string | null,
    abcd_shift:      getAttr('Shift')      as string | null,
    color_family:    colorFamily,
    total_cost,
    is_all_listed:   allListed,
    rank_score:      computeRankScore([s0, s1, s2, s3]),
    // 0 = every token came from the open market. The merged table (064) keys
    // both feeds off this; the market view selects tokenstr_count = 0.
    tokenstr_count:  0,
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Rows go to staging, never straight to `permutations` — the live market rows
 * keep serving the old set for the whole run and are replaced in one
 * transaction by swap_permutation_source(0, 0) only after a full run succeeds.
 * Mirrors populate-ranked-permutations.ts (migrations 054 / 061).
 */
async function flushBatch(batch: AllPermRow[]) {
  const { error } = await supabase.from('permutations_staging').insert(batch)
  if (error) throw error
}

function perm4(n: number): number {
  return n * (n - 1) * (n - 2) * (n - 3)
}

/** The engine needs a decoded check_struct; rows written as `{ _raw: "0x…" }`
 *  blow up checkStructFromJSON. Mirrors populate-ranked-permutations.ts. */
function hasUsableStruct(row: CheckRow): boolean {
  const s = row.check_struct as { stored?: unknown } | null
  return !!s && typeof s === 'object' && s.stored !== undefined
}

async function startLog(): Promise<number> {
  const { data } = await supabase
    .from('sync_log')
    .insert({ job: 'populate-market-permutations', status: 'running' })
    .select('id')
    .single()
  return data?.id ?? 0
}

async function finishLog(id: number, status: 'done' | 'error', permsComputed: number, errorMessage?: string) {
  await supabase
    .from('sync_log')
    .update({
      status,
      perms_computed:  permsComputed,
      error_message:   errorMessage ?? null,
      finished_at:     new Date().toISOString(),
    })
    .eq('id', id)
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  const logId = await startLog()
  let totalPerms = 0

  try {
    // 1. Load listed, non-tokenstr, non-burned checks.
    //    Loading happens BEFORE the truncate: this script used to wipe the live
    //    table first and insert into it directly, so a run that found nothing
    //    usable left the OpenSea feed empty. Nothing is destroyed until we know
    //    there is a replacement set worth publishing.
    console.log('Loading listed market checks from Supabase…')
    const { data: rawRows, error } = await supabase
      .from('all_checks')
      .select('token_id, checks_count, color_band, gradient, check_struct, eth_price')
      .eq('is_burned', false)
      .eq('is_tokenstr', false)
      .not('eth_price', 'is', null)
      .order('checks_count', { ascending: false })

    if (error) throw error

    const allRows = rawRows as CheckRow[]

    // The engine needs a decoded check_struct. Edge functions have written
    // `{ _raw: "0x…" }` in the past, and checkStructFromJSON throws on those.
    // populate-ranked-permutations.ts guards this; this script did not, and the
    // throw happens outside the per-permutation try/catch, so one bad token
    // would take down the whole run.
    const usable  = allRows.filter(hasUsableStruct)
    const skipped = allRows.filter(row => !hasUsableStruct(row))
    const rows    = usable.filter(row => isEligibleCheck(row.color_band, row.gradient))

    if (skipped.length > 0) {
      console.warn(
        `WARNING: skipping ${skipped.length} token(s) with an undecoded check_struct — ` +
        `these need decodeGetCheck() fixed and a backfill: ` +
        skipped.map(r => r.token_id).join(', '),
      )
    }

    console.log(
      `${allRows.length} listed market tokens → ${rows.length} eligible (low-band or gradient).`,
    )

    if (rows.length === 0) {
      // Not a legitimate "today there is nothing" — every market check being
      // unlisted or ineligible means an upstream fault (a failed price sync,
      // bad structs). Fail loudly with the live table untouched.
      throw new Error('no eligible listed market tokens; refusing to truncate the live feed')
    }

    // 2. Group by checks_count — a composite pairs four tokens of equal depth.
    //    Ascending, so the rarest bands (1 → 5 → 10 → 20 → 80) fill the budget
    //    before the plentiful 80-check group consumes it.
    const byCount = new Map<number, CheckRow[]>()
    for (const row of rows) {
      const group = byCount.get(row.checks_count) ?? []
      group.push(row)
      byCount.set(row.checks_count, group)
    }

    const groups   = [...byCount.entries()].sort((a, b) => a[0] - b[0]) // ASC
    const viable   = groups.filter(([, tokens]) => tokens.length >= 4)
    const reachable = viable.reduce((sum, [, tokens]) => sum + perm4(tokens.length), 0)

    console.log(
      `Groups: ${groups.map(([c, t]) => `${c}×${t.length}`).join(', ') || 'none'}`,
    )
    console.log(
      `${viable.length} group(s) with ≥4 tokens → ${reachable.toLocaleString()} reachable ` +
      `permutations, capped at ${MAX_TOTAL.toLocaleString()}.`,
    )

    if (viable.length === 0) {
      throw new Error(
        'no checks_count group has ≥4 eligible listed tokens; ' +
        'refusing to truncate the live feed',
      )
    }

    if (DRY_RUN) {
      // Delete the log row rather than finishing it: a 'done' run reporting 0
      // permutations is indistinguishable from the empty-run failure the
      // staging swap exists to catch, and it would sit in the health history
      // looking like an outage.
      console.log('\n--dry-run: nothing truncated, nothing written.')
      await supabase.from('sync_log').delete().eq('id', logId)
      return
    }

    // 3. Clear staging only (market range). The live market rows keep serving
    //    the old set for the whole run and are replaced by
    //    swap_permutation_source(0, 0) at the end, so the OpenSea feed never
    //    goes blank mid-run.
    console.log('\nClearing staging table…')
    const { error: truncErr } = await supabase.rpc('truncate_permutations_staging_source', { p_min: 0, p_max: 0 })
    if (truncErr) throw truncErr
    console.log('Staging cleared.')

    // 3. Helper: iterate one group of tokens until cap or exhaustion
    async function processGroup(
      checksCount: number,
      tokens: CheckRow[],
      label: string,
      batch: AllPermRow[],
    ): Promise<void> {
      const n = tokens.length
      if (n < 4) {
        console.log(`  [${label}] checks_count=${checksCount}: only ${n} tokens, skipping (need ≥4).`)
        return
      }

      const remaining = MAX_TOTAL - totalPerms
      if (remaining <= 0) return

      const perGroup = Math.min(perm4(n), remaining)
      console.log(`\n[${label}] checks_count=${checksCount}: ${n} tokens → up to ${perGroup.toLocaleString()} perms`)

      const shuffled = weightedShuffle(tokens, tokenWeight)
      const structs  = shuffled.map(t => checkStructFromJSON(t.check_struct))

      let computed = 0
      let lastPct  = -1

      outer:
      for (let i0 = 0; i0 < n; i0++) {
        for (let i1 = 0; i1 < n; i1++) {
          if (i1 === i0) continue
          for (let i2 = 0; i2 < n; i2++) {
            if (i2 === i0 || i2 === i1) continue
            for (let i3 = 0; i3 < n; i3++) {
              if (i3 === i0 || i3 === i1 || i3 === i2) continue

              try {
                batch.push(computePermutation(
                  structs[i0], shuffled[i0].token_id, shuffled[i0].eth_price,
                  structs[i1], shuffled[i1].token_id, shuffled[i1].eth_price,
                  structs[i2], shuffled[i2].token_id, shuffled[i2].eth_price,
                  structs[i3], shuffled[i3].token_id, shuffled[i3].eth_price,
                ))
                computed++
              } catch (err) {
                console.warn(`  Skip (...): ${String(err)}`)
                continue
              }

              if (batch.length >= BATCH_SIZE) {
                await flushBatch(batch)
                totalPerms += batch.length
                batch.length = 0

                const pct = Math.floor((computed / perGroup) * 10) * 10
                if (pct !== lastPct) {
                  lastPct = pct
                  const filled = Math.floor(pct * 30 / 100)
                  const bar = '█'.repeat(filled) + '░'.repeat(30 - filled)
                  console.log(`  [${bar}] ${pct}% (${computed.toLocaleString()} / ${perGroup.toLocaleString()})`)
                }
              }

              if (computed >= perGroup || totalPerms + batch.length >= MAX_TOTAL) break outer
            }
          }
        }
      }

      if (batch.length > 0) {
        await flushBatch(batch)
        totalPerms += batch.length
        batch.length = 0
      }
      console.log(`  Done: ${computed.toLocaleString()} perms stored (total: ${totalPerms.toLocaleString()})`)
    }

    const batch: AllPermRow[] = []

    // 4. One pass. There is no unlisted pass any more: a permutation containing
    //    an unlisted token can never satisfy is_all_listed, so it could never be
    //    served, and storing it was the source of the 83% dead weight.
    console.log('\n=== Eligible listed token groups (OpenSea-purchasable) ===')
    for (const [checksCount, tokens] of viable) {
      if (totalPerms >= MAX_TOTAL) break
      await processGroup(checksCount, tokens, 'listed', batch)
    }

    // 5. Publish. Everything above touched staging only; this is the first and
    //    only moment the live feed changes, and it changes atomically.
    console.log('\nSwapping staging into permutations (market rows)…')
    const { data: swapped, error: swapErr } = await supabase.rpc('swap_permutation_source', { p_min: 0, p_max: 0 })
    if (swapErr) throw swapErr
    console.log(`Swapped. ${Number(swapped).toLocaleString()} rows now live.`)

    await finishLog(logId, 'done', totalPerms)
    console.log(`\nFinished. ${totalPerms.toLocaleString()} total permutations stored.`)
  } catch (err) {
    await finishLog(logId, 'error', totalPerms, String(err))
    console.error('Script failed:', err)
    process.exit(1)
  }
}

main()
