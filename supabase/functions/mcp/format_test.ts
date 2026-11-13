import { assertEquals } from 'jsr:@std/assert@1'
import { cellsToMask, decodeHuePairs, gridArt, orderPairs } from './format.ts'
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
