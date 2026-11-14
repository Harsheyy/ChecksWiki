import { describe, expect, it } from 'vitest'
import { binaryPieces, layoutBlocks } from '../apps/checkmath/src/boardLayout'

const piece = (weight: number, key = `w${weight}`) => ({ key, weight, kind: 'tier' as const })

describe('layoutBlocks', () => {
  it('places the largest pieces first, each aligned to its own size', () => {
    const blocks = layoutBlocks([piece(1, 'a'), piece(32, 'b'), piece(4, 'c')]).filter(b => b.kind !== 'empty')
    expect(blocks.map(b => [b.key, b.row, b.col, b.rows, b.cols])).toEqual([
      ['b', 0, 0, 4, 8],
      ['c', 4, 0, 1, 4],
      ['a', 4, 4, 1, 1],
    ])
  })

  it('pads with single empty cells up to 64 units', () => {
    const blocks = layoutBlocks([piece(16)])
    const empty = blocks.filter(b => b.kind === 'empty')
    expect(empty).toHaveLength(48)
    expect(empty.every(b => b.rows === 1 && b.cols === 1)).toBe(true)
  })

  it('a 64-unit piece fills the whole board', () => {
    expect(layoutBlocks([piece(64)])).toEqual([
      expect.objectContaining({ row: 0, col: 0, rows: 8, cols: 8 }),
    ])
  })

  it('never exceeds 64 units', () => {
    const blocks = layoutBlocks([piece(32), piece(32), piece(16)])
    expect(blocks.reduce((s, b) => s + b.rows * b.cols, 0)).toBe(64)
  })

  it('puts owned before buy at the same weight', () => {
    const blocks = layoutBlocks([
      { key: 'x', weight: 8, kind: 'buy' as const },
      { key: 'y', weight: 8, kind: 'owned' as const },
    ])
    expect(blocks[0].kind).toBe('owned')
  })
})

describe('binaryPieces', () => {
  it('splits units into powers of two, largest first', () => {
    expect(binaryPieces(6)).toEqual([4, 2])
    expect(binaryPieces(63)).toEqual([32, 16, 8, 4, 2, 1])
    expect(binaryPieces(0)).toEqual([])
  })
})
