// supabase/functions/_shared/patternLibrary.mts
//
// Reads the pattern library's recipe shards from the PRIVATE `pattern-library`
// bucket (format: patternShards.mts). Callers must hold the service role and
// must have charged `pattern_query` first — pattern-recipes (the site) and the
// MCP server's get_pattern_recipes are the only two.

import {
  PATTERN_BUCKET, PATTERN_MANIFEST_PATH, patternShardOf, patternShardPath,
  type PatternManifest, type PatternShard, type PatternVariation,
} from './patternShards.mts'

// deno-lint-ignore no-explicit-any
type Db = any

const MANIFEST_TTL_MS = 60_000
const SHARD_CACHE_MAX = 256

// Per-instance caches. Shards under a version are immutable, so only the
// manifest can go stale, and it is re-read every minute.
let manifest: { at: number; value: PatternManifest } | null = null
const shards = new Map<string, PatternShard>()

async function download<T>(db: Db, path: string): Promise<T> {
  const { data, error } = await db.storage.from(PATTERN_BUCKET).download(path)
  if (error || !data) throw new Error(`storage ${path}: ${error?.message ?? 'empty'}`)
  return JSON.parse(await data.text()) as T
}

export async function getManifest(db: Db): Promise<PatternManifest> {
  if (manifest && Date.now() - manifest.at < MANIFEST_TTL_MS) return manifest.value
  const value = await download<PatternManifest>(db, PATTERN_MANIFEST_PATH)
  manifest = { at: Date.now(), value }
  return value
}

/** A layout's colour variations, most-hit pair first (empty if unknown). */
export async function getVariations(db: Db, cellsKey: string): Promise<PatternVariation[]> {
  const { version, shardCount } = await getManifest(db)
  const path = patternShardPath(version, patternShardOf(cellsKey, shardCount))
  let shard = shards.get(path)
  if (!shard) {
    shard = await download<PatternShard>(db, path)
    if (shards.size >= SHARD_CACHE_MAX) shards.delete(shards.keys().next().value!)
    shards.set(path, shard)
  }
  return shard[cellsKey] ?? []
}

export interface PatternRecipe {
  ids: [number, number, number, number]  // keeper 1, burner 1, keeper 2, burner 2
  majHex: string
  minHex: string
}

/** Recipes in library order (best colour pair first), capped at `limit`. */
export async function getRecipes(db: Db, cellsKey: string, limit: number): Promise<PatternRecipe[]> {
  const out: PatternRecipe[] = []
  for (const [majHex, minHex, , ids] of await getVariations(db, cellsKey)) {
    for (let i = 0; i < ids.length; i += 4) {
      out.push({ ids: [ids[i], ids[i + 1], ids[i + 2], ids[i + 3]], majHex, minHex })
      if (out.length >= limit) return out
    }
  }
  return out
}
