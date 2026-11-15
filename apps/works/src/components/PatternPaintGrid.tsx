// apps/works/src/components/PatternPaintGrid.tsx
// Pure, controlled 20-cell paint grid — shared between the narrow landing
// card (before a search starts) and the wide composer sidebar (once it has).
import type { ReactNode } from 'react'
// The Checks badge path. Its second subpath is the tick, cut out of the badge
// by fill-rule: evenodd — omit that and the browser fills the tick in solid.
import { CHECKS_PATH } from '../checksArtJS'

const GRID_CELLS = 20
// Matches the actual range every minority cluster found so far falls
// into — searching below 2 would be querying for something that can't
// exist yet anyway.
export const MIN_CELLS_FOR_RESULTS = 2
export const MAX_CELLS_FOR_RESULTS = 10

interface PatternPaintGridProps {
  selected: number[]
  onToggle: (cell: number) => void
  onClear: () => void
  // Rendered above Clear when the visitor has no wallet connected — the
  // connect gate, passed in so this grid stays pure and knows nothing about
  // wagmi or pricing.
  connectSlot?: ReactNode
}

export function PatternPaintGrid({ selected, onToggle, onClear, connectSlot }: PatternPaintGridProps) {
  const statusText = (() => {
    const n = selected.length
    if (n === 0) return `Select between ${MIN_CELLS_FOR_RESULTS}–${MAX_CELLS_FOR_RESULTS} cells to query pattern results.`
    if (n < MIN_CELLS_FOR_RESULTS) return `${n} cell${n === 1 ? '' : 's'} selected — need at least ${MIN_CELLS_FOR_RESULTS} to search.`
    if (n > MAX_CELLS_FOR_RESULTS) return `${n} cells selected — clusters found so far top out at ${MAX_CELLS_FOR_RESULTS}.`
    return `${n} cells selected.`
  })()

  return (
    <div className="pattern-composer-paint">
      <p className="pattern-status">{statusText}</p>
      <div className="paint-grid">
        {Array.from({ length: GRID_CELLS }, (_, i) => (
          <button
            key={i}
            type="button"
            className={`paint-cell${selected.includes(i) ? ' paint-cell--on' : ''}`}
            aria-label={`cell ${i}`}
            aria-pressed={selected.includes(i)}
            onClick={() => onToggle(i)}
          >
            <svg viewBox="0 0 36 36" className="paint-cell-icon" aria-hidden="true">
              <path d={CHECKS_PATH} fill="currentColor" fillRule="evenodd" />
            </svg>
          </button>
        ))}
      </div>
      {connectSlot}
      {selected.length > 0 && (
        <button type="button" className="pattern-clear-btn" onClick={onClear}>Clear</button>
      )}
    </div>
  )
}
