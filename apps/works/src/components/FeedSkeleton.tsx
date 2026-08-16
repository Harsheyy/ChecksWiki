// apps/works/src/components/FeedSkeleton.tsx
//
// Stands in for the grid while a feed loads. Before this, the first seconds of
// Token Works / OpenSea were a flat black rectangle with a "Loading…" chip in
// the corner — indistinguishable from an empty result or a broken page.
//
// The tiles reproduce the rendered card exactly — same 680×680 canvas, same
// inner panel, same grid, same glyph placement — and differ only in that the
// checks are grey instead of coloured. Anything cropped or rescaled here would
// show as a jump when the real art replaces it.
import { useMemo, useRef, useState, useLayoutEffect } from 'react'
import { CHECKS_PATH, checkOrigins, glyphScale } from '@checks-wiki/shared/checksArt'

const CARD = 160
const GAP  = 12

// The counts a composite feed actually produces.
const COUNTS = [20, 10, 5, 4] as const

/**
 * Which count tile `i` draws. Deterministic — a re-render mid-load must not
 * reshuffle the field under the viewer — but hashed rather than cycled: the
 * column count comes from `auto-fill` and varies with viewport width, so a
 * plain `i % 4` lines the same count into vertical stripes at every width
 * that happens to be a multiple of four columns.
 */
function countFor(i: number): number {
  let h = Math.imul(i + 1, 2654435761)
  h ^= h >>> 15
  h = Math.imul(h, 2246822519)
  h ^= h >>> 13
  return COUNTS[(h >>> 0) % COUNTS.length]
}

// Origins and scale are pure functions of the count, and there are four of
// them across 120 tiles — resolve each once here instead of per tile.
const LAYOUTS = new Map<number, { origins: Array<{ x: number; y: number }>; scale: number }>(
  COUNTS.map(count => [count, { origins: checkOrigins(count), scale: glyphScale(count) }])
)

const STEP = CARD + GAP  // 172px — distance between tile origins

// Ceiling, not floor: the real grid is a 3×-tiled torus that always runs past
// both edges, so a skeleton that stopped at the last *whole* column left a bare
// strip down the right of the screen that the feed never has. The partial
// column/row is clipped by the viewport's overflow, matching the real thing.
function tracksFor(px: number): number {
  return Math.max(1, Math.ceil((px - GAP) / STEP))
}

// Ceiling of what a very large window asks for. ~100 SVG nodes per tile, so
// this is the point past which the placeholder costs more than it's worth.
const MAX_TILES = 300

// Canvas constants lifted from generateSVGJS so the stand-in lines up with the
// real thing. The contract draws every check into a fixed 680×680 box.
const CANVAS = 680
const PANEL  = { x: 188, y: 152, w: 304, h: 376 }
const GRID   = { x: 196, y: 160, cell: 36, cols: 8, rows: 10 }

interface Props {
  /** Matches InfiniteGrid's wrapper so the skeleton sits where the grid will. */
  viewportClass: string
  topPx?: number
}

function SkeletonTile({ index, count }: { index: number; count: number }) {
  const { origins, scale } = LAYOUTS.get(count)!

  return (
    <div className="feed-skeleton__tile">
      <svg viewBox={`0 0 ${CANVAS} ${CANVAS}`} fill="none" width="100%" height="100%" aria-hidden="true">
        <rect width={CANVAS} height={CANVAS} fill="black" />
        <rect x={PANEL.x} y={PANEL.y} width={PANEL.w} height={PANEL.h} fill="#111" />
        {Array.from({ length: GRID.rows }, (_, r) =>
          Array.from({ length: GRID.cols }, (_, c) => (
            <rect
              key={`${r}-${c}`}
              x={GRID.x + c * GRID.cell}
              y={GRID.y + r * GRID.cell}
              width={GRID.cell}
              height={GRID.cell}
              stroke="#191919"
            />
          ))
        )}
        {/* Only the glyphs pulse. Fading the whole tile would fade its black
            canvas against the viewport and read as the card itself blinking. */}
        <g
          className="feed-skeleton__checks"
          // Staggered so the field breathes instead of blinking in lockstep,
          // which reads as one flashing object rather than many waiting ones.
          style={{ animationDelay: `${-((index * 137) % 2400)}ms` }}
        >
          {origins.map((o, i) => (
            <path
              key={i}
              d={CHECKS_PATH}
              fillRule="evenodd"
              transform={`translate(${o.x} ${o.y}) scale(${scale})`}
            />
          ))}
        </g>
      </svg>
    </div>
  )
}

export function FeedSkeleton({ viewportClass, topPx }: Props) {
  const viewportRef = useRef<HTMLDivElement>(null)
  // First paint uses the window as the estimate; the measurement below corrects
  // it in the same frame, before the browser paints.
  const [size, setSize] = useState(() => ({
    w: window.innerWidth,
    h: window.innerHeight - (topPx ?? 48),
  }))

  useLayoutEffect(() => {
    const el = viewportRef.current
    if (!el) return
    const measure = () => setSize(prev => {
      const w = el.clientWidth, h = el.clientHeight
      return prev.w === w && prev.h === h ? prev : { w, h }
    })
    measure()
    // The viewport is fixed to the window, so it resizes with it — and its top
    // also moves when a filter bar above it grows.
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const cols = tracksFor(size.w)
  const rows = tracksFor(size.h)

  const tiles = useMemo(
    () => Array.from({ length: Math.min(cols * rows, MAX_TILES) }, (_, i) => countFor(i)),
    [cols, rows]
  )

  return (
    <div
      ref={viewportRef}
      className={viewportClass}
      // overflow:hidden, unlike the real viewport's overflow:auto — the last
      // column and row deliberately run past the edge, and there's nothing to
      // scroll to while the feed is still loading.
      style={{ ...(topPx !== undefined ? { top: topPx } : null), overflow: 'hidden' }}
      aria-busy="true"
      aria-label="Loading permutations"
    >
      <div
        className="feed-skeleton"
        style={{
          display: 'grid',
          gridTemplateColumns: `repeat(${cols}, ${CARD}px)`,
          gap: GAP,
          padding: GAP,
        }}
      >
        {tiles.map((count, i) => <SkeletonTile key={i} index={i} count={count} />)}
      </div>
    </div>
  )
}
