// supabase/functions/_shared/patternShards.mts
//
// Layout of the pattern library's recipe half in Supabase Storage. Shared by
// the writer (backend/lib/patternLibraryStorage.ts) and the only reader, the
// `pattern-recipes` edge function — both MUST hash and path the same way.
// Pure TS, no imports: Deno and the Node backend both load it.
//
// Until 2026-11 the recipes lived in the `pattern_variations` table: 1.28M
// rows, 153 MB, 37% of the free-plan database, and only ever read by exact
// `cells_key`. That access pattern is a key-value lookup, so it moved to
// static JSON in Storage (its own 1 GB quota). `pattern_layouts` — which the
// paint grid searches by bitmask — stays in Postgres.
//
// The bucket is PRIVATE. Recipes are paid content (`pattern_query` credits);
// pattern-recipes charges and reads in one server-side call, so there is no
// path to them that skips the charge.
//
//   pattern-library/current.json              { version, shardCount }
//   pattern-library/v/<version>/<shard>.json  PatternShard             (immutable)
//
// A rebuild uploads a whole new version folder, then repoints current.json,
// so readers never see a half-written library.

export const PATTERN_BUCKET = 'pattern-library'
export const PATTERN_MANIFEST_PATH = 'current.json'
export const PATTERN_SHARD_COUNT = 4096

export interface PatternManifest {
  version: string
  shardCount: number
}

/** [majHex, minHex, huntHits, flat recipe ids k1,b1,k2,b2,k1,b1,…] */
export type PatternVariation = [string, string, number, number[]]

/**
 * cells_key → its colour variations, pre-sorted the way the old
 * get_pattern_layout_recipes RPC ordered them: huntHits desc, majHex, minHex.
 */
export type PatternShard = Record<string, PatternVariation[]>

/** FNV-1a 32-bit over the key's UTF-16 code units (keys are ASCII digits and commas). */
export function patternShardOf(cellsKey: string, shardCount: number): number {
  let h = 0x811c9dc5
  for (let i = 0; i < cellsKey.length; i++) {
    h ^= cellsKey.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0) % shardCount
}

export function patternShardPath(version: string, shard: number): string {
  return `v/${version}/${shard.toString(16).padStart(3, '0')}.json`
}
