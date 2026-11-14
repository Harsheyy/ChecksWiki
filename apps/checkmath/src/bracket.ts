/**
 * The merge plan as a bracket: every piece a leaf in the column of its own
 * weight (80-check = column 0 … single = column 6), paired with its neighbour
 * of the same weight, each pair merging one column to the right, until one
 * single is left.
 *
 * Pieces are powers of two summing to 64, so every column holds an even
 * count and the pairing never strands a piece (binary carry). Leaves take
 * one row each, largest first; a merge sits halfway between its two inputs.
 */

export interface BracketPiece {
  key: string
  weight: number
  kind: 'tier' | 'owned' | 'buy'
  tokenId?: number
  price?: number
}

export interface BracketNode {
  level: number
  weight: number
  y: number
}
export interface BracketLeaf extends BracketNode, BracketPiece {}
export interface BracketMerge extends BracketNode {
  a: BracketNode
  b: BracketNode
  /** A group key when both inputs share one, so a hovered tier lights its merges too. */
  key: string | null
}

export interface Bracket {
  leaves: BracketLeaf[]
  merges: BracketMerge[]
  root: BracketNode
  rows: number
}

const LEVEL: Record<number, number> = { 1: 0, 2: 1, 4: 2, 8: 3, 16: 4, 32: 5, 64: 6 }

export function buildBracket(pieces: BracketPiece[]): Bracket | null {
  if (pieces.reduce((s, p) => s + p.weight, 0) !== 64 || pieces.some(p => !(p.weight in LEVEL))) return null

  const leaves: BracketLeaf[] = [...pieces]
    .sort((a, b) => b.weight - a.weight)
    .map((p, i) => ({ ...p, level: LEVEL[p.weight], y: i }))

  if (leaves.length === 1) return { leaves, merges: [], root: leaves[0], rows: 1 }

  const merges: BracketMerge[] = []
  let carry: (BracketNode & { key?: string | null })[] = []
  for (let level = 0; level < 6; level++) {
    const here = [...leaves.filter(l => l.level === level), ...carry].sort((a, b) => a.y - b.y)
    carry = []
    for (let i = 0; i + 1 < here.length; i += 2) {
      const a = here[i]
      const b = here[i + 1]
      const ka = (a as { key?: string | null }).key ?? null
      const kb = (b as { key?: string | null }).key ?? null
      const m: BracketMerge = { level: level + 1, weight: 2 ** (level + 1), y: (a.y + b.y) / 2, a, b, key: ka !== null && ka === kb ? ka : null }
      merges.push(m)
      carry.push(m)
    }
  }
  const root = carry[0] ?? leaves.find(l => l.level === 6)!
  return { leaves, merges, root, rows: leaves.length }
}
