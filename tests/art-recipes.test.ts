import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  buildL2RenderMap, checkArt, computeL2, fromJSON, generateSVGJS, simulateCompositeJS, svgFromArt,
  type CheckStructJSON,
} from '../packages/shared/src/checksArt'

/**
 * Real recipes, and the SVG this engine drew for each of them on 2026-11-15,
 * before the drawing step was split out of generateSVGJS. A change to how a
 * check is drawn has to be a decision, not a side effect.
 */
interface Fixture {
  ids: number[]
  structs: CheckStructJSON[]
  sha: { singles: string[]; l1a: string; l1b: string; abcd: string }
}
const fixtures = JSON.parse(readFileSync(new URL('./fixtures/art-recipes.json', import.meta.url), 'utf8')) as Fixture[]
const sha = (s: string) => createHash('sha256').update(s).digest('hex')

function build(f: Fixture) {
  const [k1, b1, k2, b2] = f.structs.map(fromJSON)
  const l1a = simulateCompositeJS(k1, b1, f.ids[1])
  const l1b = simulateCompositeJS(k2, b2, f.ids[3])
  const abcd = computeL2(l1a, l1b)
  return { k1, b1, k2, b2, l1a, l1b, abcd, abcdMap: buildL2RenderMap(l1a, l1b, b1, b2) }
}

describe('check art', () => {
  it('has fixtures to check', () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(3)
  })

  it.each(fixtures.map(f => [f.ids.join('/'), f] as const))('draws recipe %s as it always has', (_, f) => {
    const r = build(f)
    expect([r.k1, r.b1, r.k2, r.b2].map(c => sha(generateSVGJS(c, new Map())))).toEqual(f.sha.singles)
    expect(sha(generateSVGJS(r.l1a, new Map([[f.ids[1], r.b1]])))).toBe(f.sha.l1a)
    expect(sha(generateSVGJS(r.l1b, new Map([[f.ids[3], r.b2]])))).toBe(f.sha.l1b)
    expect(sha(generateSVGJS(r.abcd, r.abcdMap))).toBe(f.sha.abcd)
  })

  // The server sends checkArt() as JSON and the browser draws it. If that round
  // trip lost anything, a locked card would not match the recipe once opened.
  it.each(fixtures.map(f => [f.ids.join('/'), f] as const))('draws recipe %s identically from art sent as JSON', (_, f) => {
    const r = build(f)
    const sent = JSON.parse(JSON.stringify(checkArt(r.abcd, r.abcdMap)))
    expect(sha(svgFromArt(sent))).toBe(f.sha.abcd)
  })

  it('carries no token id in the art it sends', () => {
    for (const f of fixtures) {
      const r = build(f)
      const keys = Object.keys(checkArt(r.abcd, r.abcdMap)).sort()
      expect(keys).toEqual(['colorIdxs', 'direction', 'divisorIndex', 'isRevealed', 'speed'])
    }
  })
})
