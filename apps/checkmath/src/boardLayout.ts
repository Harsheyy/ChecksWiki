/**
 * Lays merge pieces out on the 8×8 "unit board": 64 cells, one per
 * 80-check unit, which is exactly what one single costs.
 *
 * Every piece weighs a power of two (80-check = 1 … 4-check = 32), so placing
 * them largest-first keeps each one aligned to its own size, and every piece
 * lands as a clean rectangle: 1×1, 1×2, 1×4, a full row, 2 rows, 4 rows, or
 * the whole board. That is what lets the board read as "these pieces add up
 * to one single" at a glance.
 */

export const BOARD_COLS = 8
export const BOARD_UNITS = 64

export type PieceKind = 'tier' | 'owned' | 'buy' | 'single'

export interface Piece {
  /** Highlight group — a tier key, 'owned', etc. Shared by every piece in the group. */
  key: string
  weight: number
  kind: PieceKind
  tokenId?: number
}

export interface Block {
  key: string
  kind: PieceKind | 'empty'
  tokenId?: number
  weight: number
  row: number
  col: number
  rows: number
  cols: number
}

const KIND_ORDER: Record<PieceKind, number> = { single: 0, owned: 1, tier: 2, buy: 3 }

export function layoutBlocks(pieces: Piece[]): Block[] {
  const sorted = [...pieces].sort((a, b) => b.weight - a.weight || KIND_ORDER[a.kind] - KIND_ORDER[b.kind])
  const blocks: Block[] = []
  let at = 0
  for (const p of sorted) {
    if (at + p.weight > BOARD_UNITS) continue
    blocks.push({
      key: p.key,
      kind: p.kind,
      ...(p.tokenId !== undefined ? { tokenId: p.tokenId } : {}),
      weight: p.weight,
      row: Math.floor(at / BOARD_COLS),
      col: at % BOARD_COLS,
      rows: p.weight >= BOARD_COLS ? p.weight / BOARD_COLS : 1,
      cols: p.weight >= BOARD_COLS ? BOARD_COLS : p.weight,
    })
    at += p.weight
  }
  for (; at < BOARD_UNITS; at++) {
    blocks.push({ key: 'empty', kind: 'empty', weight: 1, row: Math.floor(at / BOARD_COLS), col: at % BOARD_COLS, rows: 1, cols: 1 })
  }
  return blocks
}

/** Units as powers of two, largest first — how a remainder is drawn when no single token stands for it. */
export function binaryPieces(units: number): number[] {
  const out: number[] = []
  for (let w = BOARD_UNITS; w >= 1; w /= 2) if (units & w) out.push(w)
  return out
}
