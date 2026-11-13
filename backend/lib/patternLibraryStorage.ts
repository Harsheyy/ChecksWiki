// backend/lib/patternLibraryStorage.ts
//
// Publishes the pattern library's recipes to Supabase Storage as sharded JSON.
// Format and hashing live in packages/shared/src/patternShards.ts, which the
// works app reads with.

import type { SupabaseClient } from '@supabase/supabase-js'
import {
  PATTERN_BUCKET, PATTERN_MANIFEST_PATH, PATTERN_SHARD_COUNT,
  patternShardOf, patternShardPath,
  type PatternManifest, type PatternShard, type PatternVariation,
} from '../../packages/shared/src/patternShards.ts'

export interface VariationRow {
  cells_key: string
  maj_hex: string
  min_hex: string
  recipe_count: number
  recipes: number[]
}

const UPLOAD_WORKERS = 16
const IMMUTABLE = '31536000'  // version folders never change once written
const MANIFEST_TTL = '60'

async function inParallel<T>(items: T[], workers: number, fn: (item: T, i: number) => Promise<void>) {
  let next = 0
  await Promise.all(Array.from({ length: workers }, async () => {
    for (;;) {
      const i = next++
      if (i >= items.length) return
      await fn(items[i], i)
    }
  }))
}

async function withRetry<T>(label: string, fn: () => Promise<T>, attempts = 4): Promise<T> {
  for (let a = 1; ; a++) {
    try { return await fn() } catch (e) {
      if (a >= attempts) throw new Error(`${label}: ${(e as Error).message}`)
      await new Promise(r => setTimeout(r, 500 * 2 ** a))
    }
  }
}

export function buildShards(rows: VariationRow[], shardCount = PATTERN_SHARD_COUNT): PatternShard[] {
  const shards: PatternShard[] = Array.from({ length: shardCount }, () => ({}))
  for (const r of rows) {
    const shard = shards[patternShardOf(r.cells_key, shardCount)]
    ;(shard[r.cells_key] ??= []).push([r.maj_hex, r.min_hex, r.recipe_count, r.recipes])
  }
  // Same order the dropped get_pattern_layout_recipes RPC returned.
  const cmp = (a: PatternVariation, b: PatternVariation) =>
    b[2] - a[2] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0) || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)
  for (const shard of shards) for (const k in shard) shard[k].sort(cmp)
  return shards
}

async function ensureBucket(supabase: SupabaseClient) {
  const { data } = await supabase.storage.getBucket(PATTERN_BUCKET)
  if (data) return
  const { error } = await supabase.storage.createBucket(PATTERN_BUCKET, {
    public: true,
    fileSizeLimit: '5MB',
    allowedMimeTypes: ['application/json'],
  })
  if (error) throw new Error(`createBucket: ${error.message}`)
}

async function readManifest(supabase: SupabaseClient): Promise<PatternManifest | null> {
  const { data, error } = await supabase.storage.from(PATTERN_BUCKET).download(PATTERN_MANIFEST_PATH)
  if (error || !data) return null
  return JSON.parse(await data.text()) as PatternManifest
}

/**
 * Uploads every shard into a fresh version folder, then repoints current.json.
 * Keeps the version it replaced (readers may hold a 60 s-cached manifest) and
 * deletes anything older.
 */
export async function publishPatternShards(supabase: SupabaseClient, rows: VariationRow[]) {
  await ensureBucket(supabase)
  const previous = await readManifest(supabase)

  const version = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, 'Z')
  const shards = buildShards(rows)
  const bucket = supabase.storage.from(PATTERN_BUCKET)

  let done = 0, bytes = 0
  await inParallel(shards, UPLOAD_WORKERS, async (shard, i) => {
    const body = JSON.stringify(shard)
    bytes += body.length
    await withRetry(`upload shard ${i}`, async () => {
      const { error } = await bucket.upload(patternShardPath(version, i), body, {
        contentType: 'application/json', cacheControl: IMMUTABLE, upsert: true,
      })
      if (error) throw error
    })
    if (++done % 512 === 0) console.log(`  shards: ${done}/${shards.length}`)
  })
  console.log(`  uploaded ${shards.length} shards, ${(bytes / 1e6).toFixed(1)} MB, version ${version}`)

  const manifest: PatternManifest = { version, shardCount: shards.length }
  await withRetry('upload manifest', async () => {
    const { error } = await bucket.upload(PATTERN_MANIFEST_PATH, JSON.stringify(manifest), {
      contentType: 'application/json', cacheControl: MANIFEST_TTL, upsert: true,
    })
    if (error) throw error
  })

  // Prune versions older than the one just replaced.
  const { data: versions } = await bucket.list('v', { limit: 1000 })
  const keep = new Set([version, previous?.version])
  for (const v of versions ?? []) {
    if (keep.has(v.name)) continue
    const { data: files } = await bucket.list(`v/${v.name}`, { limit: 10000 })
    const paths = (files ?? []).map(f => `v/${v.name}/${f.name}`)
    for (let i = 0; i < paths.length; i += 1000) await bucket.remove(paths.slice(i, i + 1000))
    console.log(`  pruned old version ${v.name} (${paths.length} files)`)
  }

  return manifest
}
