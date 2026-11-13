/**
 * export-pattern-variations.ts — one-off, 2026-11-13.
 *
 * Copies the live `pattern_variations` table into Storage shards exactly as it
 * stands (so it stays consistent with the `pattern_layouts` rows already
 * served), then checks the shards against the get_pattern_layout_recipes RPC
 * for a sample of layouts, reading them back from the bucket.
 *
 * Run before migration 084 drops the table. Future rebuilds go through
 * build-pattern-library.ts, which publishes shards directly.
 *
 * Usage: npm run export-pattern-variations
 */

import { createClient } from '@supabase/supabase-js'
import { publishPatternShards, type VariationRow } from '../lib/patternLibraryStorage.ts'
import {
  PATTERN_BUCKET, patternShardOf, patternShardPath, type PatternShard,
} from '../../supabase/functions/_shared/patternShards.mts'

const SUPABASE_URL         = process.env.SUPABASE_URL!
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY!
if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) { console.error('Missing env vars.'); process.exit(1) }
const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)

const KEYS_PER_BATCH = 100
const PAGE = 1000  // PostgREST max-rows
const WORKERS = 8
const VERIFY_SAMPLE = 300

async function inParallel<T>(items: T[], workers: number, fn: (item: T) => Promise<void>) {
  let next = 0
  await Promise.all(Array.from({ length: workers }, async () => {
    for (;;) { const i = next++; if (i >= items.length) return; await fn(items[i]) }
  }))
}

async function allLayoutKeys(): Promise<string[]> {
  const keys: string[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.from('pattern_layouts')
      .select('cells_key').order('cells_key').range(from, from + PAGE - 1)
    if (error) throw error
    keys.push(...data.map(r => r.cells_key as string))
    if (data.length < PAGE) return keys
  }
}

async function main() {
  console.log('Listing layouts…')
  const keys = await allLayoutKeys()
  console.log(`  ${keys.length} layouts.`)

  const batches: string[][] = []
  for (let i = 0; i < keys.length; i += KEYS_PER_BATCH) batches.push(keys.slice(i, i + KEYS_PER_BATCH))

  console.log('Reading pattern_variations…')
  const rows: VariationRow[] = []
  let done = 0
  await inParallel(batches, WORKERS, async batch => {
    // Paged within a batch: one layout alone has 1.7k variations.
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase.from('pattern_variations')
        .select('cells_key, maj_hex, min_hex, recipe_count, recipes')
        .in('cells_key', batch)
        .order('cells_key').order('maj_hex').order('min_hex')
        .range(from, from + PAGE - 1)
      if (error) throw error
      rows.push(...(data as VariationRow[]))
      if (data.length < PAGE) break
    }
    if (++done % 200 === 0) console.log(`  ${done}/${batches.length} batches, ${rows.length} rows`)
  })

  const { count, error: countErr } = await supabase
    .from('pattern_variations').select('*', { count: 'exact', head: true })
  if (countErr) throw countErr
  console.log(`  read ${rows.length} rows; table has ${count}.`)
  if (rows.length !== count) throw new Error('row count mismatch — refusing to publish')

  console.log('\nPublishing shards…')
  const manifest = await publishPatternShards(supabase, rows)

  console.log(`\nVerifying ${VERIFY_SAMPLE} layouts against get_pattern_layout_recipes…`)
  // Always include the busiest layout, which hits the RPC's 2000 cap.
  const counts = new Map<string, number>()
  for (const r of rows) counts.set(r.cells_key, (counts.get(r.cells_key) ?? 0) + 1)
  const busiest = [...counts].sort((a, b) => b[1] - a[1])[0][0]
  const sample = [busiest, ...Array.from({ length: VERIFY_SAMPLE - 1 }, () => keys[Math.floor(Math.random() * keys.length)])]

  const shardCache = new Map<number, PatternShard>()
  let mismatches = 0
  await inParallel(sample, WORKERS, async key => {
    const { data: rpc, error } = await supabase.rpc('get_pattern_layout_recipes', { p_cells_key: key, p_limit: 2000 })
    if (error) throw error
    const shardNo = patternShardOf(key, manifest.shardCount)
    let shard = shardCache.get(shardNo)
    if (!shard) {
      const path = patternShardPath(manifest.version, shardNo)
      const { data, error: dlErr } = await supabase.storage.from(PATTERN_BUCKET).download(path)
      if (dlErr || !data) throw new Error(`download ${path}: ${dlErr?.message}`)
      shard = JSON.parse(await data.text()) as PatternShard
      shardCache.set(shardNo, shard)
    }
    const fromShard: string[] = []
    for (const [maj, min, , ids] of shard[key] ?? [])
      for (let i = 0; i < ids.length; i += 4) fromShard.push([maj, min, ids[i], ids[i + 1], ids[i + 2], ids[i + 3]].join(','))
    const fromRpc = (rpc as Record<string, unknown>[]).map(r =>
      [r.maj_hex, r.min_hex, r.keeper_1_id, r.burner_1_id, r.keeper_2_id, r.burner_2_id].join(','))
    const got = fromShard.slice(0, fromRpc.length)
    if (got.length !== fromRpc.length || got.some((v, i) => v !== fromRpc[i])) {
      mismatches++
      console.error(`  MISMATCH ${key}: rpc ${fromRpc.length} rows, shard ${fromShard.length}`)
    }
  })
  console.log(mismatches === 0 ? `  all ${sample.length} match.` : `  ${mismatches} mismatches.`)
  if (mismatches) process.exit(1)
}

main().catch(e => { console.error('export-pattern-variations failed:', e); process.exit(1) })
