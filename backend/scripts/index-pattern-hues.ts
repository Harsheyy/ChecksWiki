/**
 * index-pattern-hues.ts — fills pattern_layouts.hue_pairs (migration 085) for
 * the library that is live now, reading each layout's colour pairs from the
 * current Storage shards. Rebuilds compute it themselves
 * (build-pattern-library.ts); this exists for the library already published.
 *
 * Safe to re-run. Afterwards run VACUUM (FULL) public.pattern_layouts — every
 * row is rewritten once, so the table briefly doubles (~18 MB) until then.
 *
 * Usage: npm run index-pattern-hues
 */

import { createClient } from '@supabase/supabase-js'
import {
  PATTERN_BUCKET, PATTERN_MANIFEST_PATH, patternShardPath,
  type PatternManifest, type PatternShard,
} from '../../supabase/functions/_shared/patternShards.mts'
import { huePairBit, huePairsToPg } from '../../supabase/functions/_shared/patternHues.mts'

const SUPABASE_URL         = process.env.SUPABASE_URL!
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY!
if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) { console.error('Missing env vars.'); process.exit(1) }
const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)

const PAGE = 1000
const WORKERS = 16
const UPSERT_BATCH = 2000

async function inParallel<T>(items: T[], workers: number, fn: (item: T) => Promise<void>) {
  let next = 0
  await Promise.all(Array.from({ length: workers }, async () => {
    for (;;) { const i = next++; if (i >= items.length) return; await fn(items[i]) }
  }))
}

async function download<T>(path: string): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const { data, error } = await supabase.storage.from(PATTERN_BUCKET).download(path)
    if (data) return JSON.parse(await data.text()) as T
    if (attempt >= 3) throw new Error(`download ${path}: ${error?.message}`)
  }
}

async function main() {
  const manifest = await download<PatternManifest>(PATTERN_MANIFEST_PATH)
  console.log(`Library version ${manifest.version}, ${manifest.shardCount} shards.`)

  const hues = new Map<string, bigint>()
  let done = 0
  await inParallel([...Array(manifest.shardCount).keys()], WORKERS, async shardNo => {
    const shard = await download<PatternShard>(patternShardPath(manifest.version, shardNo))
    for (const [key, variations] of Object.entries(shard)) {
      let mask = 0n
      for (const [maj, min] of variations) mask |= huePairBit(maj, min)
      hues.set(key, mask)
    }
    if (++done % 512 === 0) console.log(`  ${done}/${manifest.shardCount} shards`)
  })
  console.log(`  ${hues.size} layouts have colour pairs.`)

  const rows: Record<string, unknown>[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.from('pattern_layouts')
      .select('cells_mask, cells_key, minority_size, variety, total_recipes')
      .order('cells_mask').range(from, from + PAGE - 1)
    if (error) throw error
    rows.push(...data)
    if (data.length < PAGE) break
  }
  const missing = rows.filter(r => !hues.has(r.cells_key as string)).length
  console.log(`${rows.length} layout rows; ${missing} without shard data (left at 0).`)
  if (missing > rows.length * 0.001) throw new Error('too many layouts missing from shards — wrong library version?')

  const batches: Record<string, unknown>[][] = []
  for (let i = 0; i < rows.length; i += UPSERT_BATCH)
    batches.push(rows.slice(i, i + UPSERT_BATCH).map(r => ({
      ...r, hue_pairs: huePairsToPg(hues.get(r.cells_key as string) ?? 0n),
    })))
  let written = 0
  await inParallel(batches, 4, async batch => {
    const { error } = await supabase.from('pattern_layouts').upsert(batch, { onConflict: 'cells_mask' })
    if (error) throw error
    written += batch.length
  })
  console.log(`Wrote hue_pairs for ${written} layouts.`)
}

main().catch(e => { console.error('index-pattern-hues failed:', e); process.exit(1) })
