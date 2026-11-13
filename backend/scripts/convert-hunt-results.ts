/**
 * convert-hunt-results.ts — one-off, 2026-11-13.
 *
 * Moves the legacy hunt-diversity-results.json (10M samples, 488 MB) into the
 * append-only hunt log (lib/huntLog.ts) and sets the checkpoint to its sample
 * count, so hunt-diversity.ts continues from 10M instead of 0 and
 * build-pattern-library.ts reads one source instead of two. Each legacy entry
 * becomes one line carrying its full hit count (w) and its ≤10 kept recipes.
 *
 * Refuses to run if the log already has lines, so it can't double-count.
 *
 * Usage: npm run convert-hunt-results   (needs a large heap for the parse)
 */

import { readFileSync } from 'node:fs'
import { appendHuntLines, huntLogBytes, readCheckpoint, writeCheckpoint, type HuntLine } from '../lib/huntLog.ts'

interface LegacyRecipe { keeper_1_id: number; burner_1_id: number; keeper_2_id: number; burner_2_id: number }
interface LegacyEntry { patternKey: string; recipeCount: number; recipes: LegacyRecipe[] }

const SRC = new URL('../hunt-diversity-results.json', import.meta.url).pathname

if (huntLogBytes() > 0 || readCheckpoint().sampled > 0) {
  console.error('hunt-log/ already has data — refusing to convert twice.')
  process.exit(1)
}

console.log('Parsing hunt-diversity-results.json…')
const legacy = JSON.parse(readFileSync(SRC, 'utf8')) as { sampled: number; entries: LegacyEntry[] }
console.log(`  ${legacy.entries.length} patterns from ${legacy.sampled} samples.`)

let batch: HuntLine[] = []
let recipes = 0
for (const e of legacy.entries) {
  // patternKey: "<cells>|maj:<hex>|min:<hex>|third:<hex|none>"
  const [cells, maj, min, third] = e.patternKey.split('|')
  const r = e.recipes.flatMap(x => [x.keeper_1_id, x.burner_1_id, x.keeper_2_id, x.burner_2_id])
  recipes += e.recipes.length
  batch.push({ k: `${cells}|${maj.slice(4)}|${min.slice(4)}|${third.slice(6)}`, w: e.recipeCount, r })
  if (batch.length >= 50_000) { appendHuntLines(batch); batch = [] }
}
appendHuntLines(batch)
writeCheckpoint(legacy.sampled)
console.log(`Wrote ${legacy.entries.length} lines (${recipes} recipes), ${(huntLogBytes() / 1e6).toFixed(0)} MB; checkpoint = ${legacy.sampled}.`)
