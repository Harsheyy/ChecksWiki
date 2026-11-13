/**
 * huntLog.ts — the diversity hunt's on-disk results, as an append-only log.
 *
 * Until 2026-11 the hunt kept every pattern in memory and rewrote ONE
 * pretty-printed JSON file (hunt-diversity-results.json) every 20k samples,
 * and resumed by parsing all of it. At 10M samples that file was 488 MB —
 * right at V8's ~512 MB maximum string length — so the hunt could not run
 * any longer, and it also kept at most 10 recipes per pattern to stay that
 * small. This log has neither limit:
 *
 *   backend/hunt-log/checkpoint.json    { sampled }            (rewritten, tiny)
 *   backend/hunt-log/part-00000.ndjson  one HuntLine per line   (append-only,
 *   backend/hunt-log/part-00001.ndjson  …                       rotated at 128 MB)
 *
 * Lines are never deduplicated here; build-pattern-library.ts merges them
 * (patterns by key, recipes by their four ids), streaming, so no file is ever
 * read whole. Gitignored, like the JSON it replaces.
 */

import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync, createReadStream } from 'node:fs'
import { createInterface } from 'node:readline'
import { join } from 'node:path'

export const HUNT_LOG_DIR = new URL('../hunt-log/', import.meta.url).pathname
const CHECKPOINT = join(HUNT_LOG_DIR, 'checkpoint.json')
const PART_MAX_BYTES = 128 * 1024 * 1024

/**
 * One observation. `k` is "<minority cells>|<majority hex>|<minority hex>|<third hex or none>",
 * `w` the number of hunt hits it stands for (1 from the hunt; a legacy entry's
 * recipeCount when converted), `r` flat recipe ids k1,b1,k2,b2[,k1,b1,…].
 */
export interface HuntLine { k: string; w: number; r: number[] }

export function readCheckpoint(): { sampled: number } {
  try { return JSON.parse(readFileSync(CHECKPOINT, 'utf8')) } catch { return { sampled: 0 } }
}

export function writeCheckpoint(sampled: number) {
  mkdirSync(HUNT_LOG_DIR, { recursive: true })
  writeFileSync(CHECKPOINT, JSON.stringify({ sampled, updatedAt: new Date().toISOString() }))
}

function parts(): string[] {
  if (!existsSync(HUNT_LOG_DIR)) return []
  return readdirSync(HUNT_LOG_DIR).filter(f => /^part-\d{5}\.ndjson$/.test(f)).sort()
}

/** Appends lines to the newest part, starting a new one past PART_MAX_BYTES. */
export function appendHuntLines(lines: HuntLine[]) {
  if (!lines.length) return
  mkdirSync(HUNT_LOG_DIR, { recursive: true })
  const existing = parts()
  let file = existing.at(-1)
  if (!file || statSync(join(HUNT_LOG_DIR, file)).size > PART_MAX_BYTES)
    file = `part-${String(existing.length).padStart(5, '0')}.ndjson`
  appendFileSync(join(HUNT_LOG_DIR, file), lines.map(l => JSON.stringify(l)).join('\n') + '\n')
}

/** Every line of every part, in order, one at a time. A torn last line (crash mid-append) is skipped. */
export async function* readHuntLines(): AsyncGenerator<HuntLine> {
  for (const file of parts()) {
    const rl = createInterface({ input: createReadStream(join(HUNT_LOG_DIR, file)), crlfDelay: Infinity })
    for await (const line of rl) {
      if (!line) continue
      try { yield JSON.parse(line) as HuntLine } catch { /* torn write */ }
    }
  }
}

export function huntLogBytes(): number {
  return parts().reduce((s, f) => s + statSync(join(HUNT_LOG_DIR, f)).size, 0)
}
