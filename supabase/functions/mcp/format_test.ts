import { assertEquals } from 'jsr:@std/assert@1'
import { cellsToMask, colourGridArt, decodeHuePairs, familyMix, gridArt, orderPairs } from './format.ts'
import { huePairBit, huePairsToPg } from '../_shared/patternHues.mts'

Deno.test('gridArt is 4 wide, row-major from the top-left', () => {
  assertEquals(gridArt([0, 7, 19]), '■ · · ·\n· · · ■\n· · · ·\n· · · ·\n· · · ■')
})

Deno.test('cellsToMask sets bit i for cell i', () => {
  assertEquals(cellsToMask([0, 3, 19]), 1 + 8 + (1 << 19))
})

Deno.test('hue pairs round-trip through Postgres signed bigint text, incl. bit 63', () => {
  const mask = huePairBit('2480BD', 'F9DA4D') | huePairBit('E84AA9', 'F2399D') // blue/yellow, pink/pink
  const text = huePairsToPg(mask)
  assertEquals(text.startsWith('-'), true) // pink/pink is bit 63
  assertEquals(decodeHuePairs(text), [
    { majority: 'blue', minority: 'yellow' },
    { majority: 'pink', minority: 'pink' },
  ])
})

Deno.test('orderPairs puts requested combinations first', () => {
  const pairs = decodeHuePairs(huePairsToPg(huePairBit('D41515', '2480BD') | huePairBit('2480BD', 'F9DA4D')))
  assertEquals(orderPairs(pairs, ['blue']).map(p => p.majority), ['blue', 'red'])
})

Deno.test('colourGridArt lays checks out in the rows the art draws', () => {
  const h = (n: number) => Array.from({ length: n }, (_, i) => `00000${i}`.slice(-6))
  assertEquals(colourGridArt(h(20)).split('\n').map(r => r.split(' ').length), [4, 4, 4, 4, 4])
  assertEquals(colourGridArt(h(10)).split('\n').length, 5)
  assertEquals(colourGridArt(h(5)).split('\n').length, 5)
  assertEquals(colourGridArt(['000000']), '000000')
})

Deno.test('familyMix counts families, most first', () => {
  assertEquals(familyMix(['E84AA9', '2480BD', 'F2399D'], hex => hex === '2480BD' ? 'blue' : 'pink'), 'pink ×2, blue ×1')
})

Deno.test('search re-rolls: first sample + 3 free, then the next charge', async () => {
  const { rerollBucket } = await import('./paid.ts')
  const seen = [0, 1, 2, 3, 4, 5, 7, 8].map(n => [n, rerollBucket(n).bucket, rerollBucket(n).freeLeftAfter])
  assertEquals(seen, [[0, 0, 3], [1, 0, 2], [2, 0, 1], [3, 0, 0], [4, 1, 3], [5, 1, 2], [7, 1, 0], [8, 2, 3]])
})
