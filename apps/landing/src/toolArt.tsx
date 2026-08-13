/* The three figures in the tool table.
 *
 * Each one is a small loop that shows what its tool does, drawn from the same
 * check glyph the contract renders. Motion is CSS only (see index.css) and all
 * of it stops under prefers-reduced-motion, so every figure has to be legible
 * standing still — that's why nothing here starts from opacity 0.
 *
 * Every animated <use> carries .art-merge, which sets transform-box: fill-box.
 * Without it a scale() on a <use> pivots on the SVG origin instead of the
 * element, and the checks slide off toward the top-left corner.
 */
import { useEffect, useState } from 'react'
import type { CSSProperties } from 'react'
import type { ClipSpec } from './CheckGlyph'
import type { CuratedRender } from './useCuratedRenders'
import type { LivePrices } from './useLivePrices'

/** Clip regions the art needs, declared where the numbers that must match live. */
export const ART_CLIPS: ClipSpec[] = [
  { id: 'clip-pool', size: 32, left: 10, top: 10 },
]

/* Calculator geometry, in viewBox units. Derived rather than hardcoded so the
 * merge always lands dead centre of the pan it's merging inside. */
const QUARTER = 12
const MERGED = 16
const PAN_CENTRE = { x: 110, y: 58 }
const QUARTERS = [
  { x: 97, y: 45 },
  { x: 111, y: 45 },
  { x: 97, y: 59 },
  { x: 111, y: 59 },
]

/**
 * Buy vs. compose. Four cheap checks merge into one on the right pan, then the
 * beam tips toward whichever side costs less and that price turns accent.
 *
 * The prices are live when the snapshot is reachable, and the tip direction is
 * driven by them — the figure states a verdict, so it must not state the wrong
 * one. With no data it draws no numbers and holds level.
 */
export function CalculatorArt({ prices }: { prices: LivePrices }) {
  const { verdict } = prices

  return (
    <svg
      /* Remount when the verdict lands. The beam and the merge start animating
       * at page load, but the colour flip can only start once the prices have
       * been fetched — so without this the two run permanently out of phase and
       * the check lights at some arbitrary point in the beam's swing. Changing
       * the key restarts every animation in the figure from one origin. */
      key={verdict ?? 'pending'}
      className={`art art-calc${verdict ? ` art-calc--${verdict}-wins` : ''}`}
      viewBox="0 0 140 96"
      aria-hidden="true"
      focusable="false"
    >
      <path className="art-fulcrum" d="M64 84 L70 68 L76 84 Z" />
      <line className="art-line" x1="56" y1="84" x2="84" y2="84" />
      <line className="art-post" x1="70" y1="68" x2="70" y2="30" />

      <g className="art-beam">
        <line x1="24" y1="26" x2="116" y2="26" />
        <circle cx="70" cy="26" r="2" />
      </g>

      {/* left pan — buy one outright */}
      <g className="art-pan art-pan-buy">
        <line className="art-cord" x1="30" y1="28" x2="30" y2="40" />
        <rect className="art-tile" x="12" y="40" width="36" height="36" rx="1" />
        <use href="#check-glyph" x="22" y="50" width="16" height="16" />
        <text className="art-label" x="30" y="90" textAnchor="middle">Buy</text>
      </g>

      {/* right pan — build from four, which merge into one */}
      <g className="art-pan art-pan-build">
        <line className="art-cord" x1="110" y1="28" x2="110" y2="40" />
        <rect className="art-tile" x="92" y="40" width="36" height="36" rx="1" />
        {QUARTERS.map(({ x, y }) => (
          <g
            key={`${x}-${y}`}
            className="art-quarter"
            /* Each check shrinks into its own centre and travels to the pan's,
             * so the group's origin is its own middle in viewBox units and the
             * offset is the gap between the two. Wrapping the <use> in a <g> is
             * what makes that reliable: transform-origin on a <g> resolves in
             * user space, where a bare <use> would need transform-box support
             * and pivots on the SVG origin without it — which is what sent the
             * checks off toward the top-left corner. */
            style={{
              transformOrigin: `${x + QUARTER / 2}px ${y + QUARTER / 2}px`,
              '--tx': `${PAN_CENTRE.x - (x + QUARTER / 2)}px`,
              '--ty': `${PAN_CENTRE.y - (y + QUARTER / 2)}px`,
            } as CSSProperties}
          >
            <use href="#check-glyph" x={x} y={y} width={QUARTER} height={QUARTER} />
          </g>
        ))}
        <g className="art-merged" style={{ transformOrigin: `${PAN_CENTRE.x}px ${PAN_CENTRE.y}px` }}>
          <use href="#check-glyph" x={PAN_CENTRE.x - MERGED / 2} y={PAN_CENTRE.y - MERGED / 2}
            width={MERGED} height={MERGED} />
        </g>
        <text className="art-label" x="110" y="90" textAnchor="middle">Compose</text>
      </g>
    </svg>
  )
}

/* ─── permutations ─────────────────────────────────────────────
 *
 * The row's figure is two real outputs, fanned like a pair of prints dropped on
 * a desk: the two most-liked composites on the site, drawn by the same port of
 * the contract's art the browser itself runs. While the row is hovered or
 * focused the pair walks the rest of the curated set.
 *
 * With no curated data reachable it falls back to the abstract four-check tile
 * below, which is what this figure used to be. A tool row without a figure
 * would leave a hole in the column the other two rows keep.
 */

/* Slower than an abstract loop would run. These are real compositions with real
 * detail in them; at a hundred-odd milliseconds a frame the eye reads a flicker
 * rather than a sequence of distinct pieces. */
const CYCLE_MS = 420

export function PermutationArt({
  active,
  renders,
}: {
  active: boolean
  renders: CuratedRender[]
}) {
  const [frame, setFrame] = useState(0)

  useEffect(() => {
    if (!active || renders.length < 2) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    const id = window.setInterval(() => setFrame(f => f + 1), CYCLE_MS)
    return () => window.clearInterval(id)
  }, [active, renders.length])

  if (renders.length === 0) return <PermutationGlyphArt />

  /* Adjacent, not spread across the set: the list arrives ordered by likes, so
   * at rest the pair is the two most-liked composites on the site, which is the
   * point of showing them at all. Cycling then walks the pair down the list. */
  const back = renders[frame % renders.length]
  const front = renders[(frame + 1) % renders.length]

  /* The back card is drawn first and the front one overlaps it, so a single
   * curated output shows one card rather than the same piece twice. */
  return (
    <span className="art art-perm-stack" aria-hidden="true">
      {front.id !== back.id && <CompositeCard render={back} position="back" />}
      <CompositeCard render={front} position="front" />
    </span>
  )
}

function CompositeCard({ render, position }: { render: CuratedRender; position: 'back' | 'front' }) {
  const svg = render.svg()
  if (!svg) return null

  /* The markup is built by generateSVGJS out of numbers — seeds, colour
   * indexes, divisors — not out of anything a user ever typed. There is no
   * string from the database that reaches the DOM through this path. */
  return (
    <span
      className={`perm-card perm-card--${position}`}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  )
}

/**
 * The permutation space as a diagram — four checks on the contract's own
 * 2-per-row grid, each cycling through real EightyColors values on a stagger.
 * Only reached when the curated set can't be fetched.
 */
function PermutationGlyphArt() {
  return (
    <svg className="art art-perm" viewBox="0 0 52 52" aria-hidden="true" focusable="false">
      <rect className="art-tile" x="2" y="2" width="48" height="48" rx="1" />
      <use href="#check-glyph" x="7" y="7" width="18" height="18" />
      <use href="#check-glyph" x="27" y="7" width="18" height="18" />
      <use href="#check-glyph" x="7" y="27" width="18" height="18" />
      <use href="#check-glyph" x="27" y="27" width="18" height="18" />
    </svg>
  )
}

/**
 * The pool. Contributions fall in, the level climbs the glyph's real silhouette
 * — the tick stays hollow, so the fill flows around it — and at full the tile
 * resolves to the Black Check.
 */
export function AcceleratorArt() {
  return (
    <svg className="art art-accel" viewBox="0 0 52 52" aria-hidden="true" focusable="false">
      <rect className="art-tile" x="2" y="2" width="48" height="48" rx="1" />
      <use className="art-vessel" href="#check-glyph" x="10" y="10" width="32" height="32" />

      <g clipPath="url(#clip-pool)">
        <rect className="art-level" x="8" y="10" width="36" height="32" />
      </g>

      <circle className="art-drop" style={{ '--ty': '16px' } as CSSProperties} cx="18" cy="6" r="1.5" />
      <circle className="art-drop art-drop-2" style={{ '--ty': '18px' } as CSSProperties} cx="26" cy="4" r="1.5" />
      <circle className="art-drop art-drop-3" style={{ '--ty': '16px' } as CSSProperties} cx="34" cy="6" r="1.5" />

      {/* the ending: black fill, accent outline */}
      <g className="art-black">
        <rect x="2" y="2" width="48" height="48" rx="1" />
        <use href="#check-glyph" x="10" y="10" width="32" height="32" />
      </g>
      <rect className="art-ring" x="2" y="2" width="48" height="48" rx="1" />
    </svg>
  )
}
