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
import type { CSSProperties } from 'react'
import type { ClipSpec } from './CheckGlyph'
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

/**
 * The permutation space. Four checks on the contract's own 2-per-row grid,
 * each cycling through real EightyColors values on a stagger.
 */
export function PermutationArt() {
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
