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
const PAN_CENTRE = { x: 110, y: 58 }
const BUY_GLYPH = 18
const MERGED = 16
const STAGE_2 = 11

/* The compose pan's pile. Five across on a 7-unit pitch overflows the 36-unit
 * tile deliberately: the tile clips it, so the eye reads "a heap of cheap
 * pieces" and can't arrive at a number. That matters, because the real recipe
 * is whatever the knapsack picked — 46 tokens the day this was written, not the
 * four the old figure showed. */
const PILE_PITCH = 7
const PILE_COLS = 6
const PILE_ROWS = 6
const PILE_SIZE = 6
/* Half a pitch outside the tile on every side, so the outer ring is cut by the
 * clip. Sized to fit exactly inside, the heap became a tidy grid you could
 * count — and any number it lets you reach is the wrong one. */
const PILE_ORIGIN = { x: 88.5, y: 36.5 }
const PILE = Array.from({ length: PILE_COLS * PILE_ROWS }, (_, i) => ({
  x: PILE_ORIGIN.x + (i % PILE_COLS) * PILE_PITCH,
  y: PILE_ORIGIN.y + Math.floor(i / PILE_COLS) * PILE_PITCH,
  /* Staggered by distance from the centre so the heap collapses inward rather
   * than in reading order, which looked like a list being ticked off. */
  delay: Math.hypot(i % PILE_COLS - (PILE_COLS - 1) / 2, Math.floor(i / PILE_COLS) - (PILE_ROWS - 1) / 2),
}))

/* The four survivors of the first collapse, on the way to one. */
const STAGE_2_CELLS = [
  { x: 101, y: 49 },
  { x: 112, y: 49 },
  { x: 101, y: 60 },
  { x: 112, y: 60 },
]

/** Beam travel at full lean, and the arm length the pans hang from. */
const MAX_TIP_DEG = 9
const ARM = 40

/**
 * Buy vs. compose, as a balance.
 *
 * Three things here are driven by the live snapshot rather than by the
 * stylesheet, because the figure states a verdict and must not state a wrong
 * one:
 *
 *  - which way the beam tips, from the prices themselves;
 *  - how far it tips, in proportion to the ratio between them. A fixed angle
 *    said the same thing about a 2.54× gap and a 1.01× one, which disagreed
 *    with the sentence underneath it;
 *  - the Buy pan's colour, which is the actual cheapest token on the market.
 *
 * With no data the beam holds level and the pan keeps its default grey.
 */
export function CalculatorArt({ prices }: { prices: LivePrices }) {
  const { buy, build, verdict, buyColor } = prices

  /* Straight-line in the ratio and clamped: a 2× gap leans most of the way over
   * and anything past ~2.6× pins, because past that the extra lean says nothing
   * the number below isn't already saying, and the beam starts fouling the
   * pans. */
  const ratio = buy !== null && build !== null ? Math.max(buy, build) / Math.min(buy, build) : 1
  const tipDeg = Math.min((ratio - 1) * 6, MAX_TIP_DEG)
  /* The pans hang off the beam ends, so their travel is the arc the tip
   * describes — computed, not guessed, or they drift off the cords. */
  const panTravel = ARM * Math.sin((tipDeg * Math.PI) / 180)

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
      style={{ '--tip': `${tipDeg.toFixed(2)}deg`, '--pan': `${panTravel.toFixed(2)}px` } as CSSProperties}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        {/* The pan tile, as a clip. The pile is drawn larger than the tile so
            its edges run off — this is what crops them. */}
        <clipPath id="clip-compose-pan">
          <rect x="92" y="40" width="36" height="36" rx="1" />
        </clipPath>
      </defs>

      <path className="art-fulcrum" d="M64 84 L70 68 L76 84 Z" />
      <line className="art-line" x1="56" y1="84" x2="84" y2="84" />
      <line className="art-post" x1="70" y1="68" x2="70" y2="30" />

      <g className="art-beam">
        <line x1="24" y1="26" x2="116" y2="26" />
        <circle cx="70" cy="26" r="2" />
      </g>

      {/* left pan — buy one outright, in the real token's colour */}
      <g className="art-pan art-pan-buy">
        <line className="art-cord" x1="30" y1="28" x2="30" y2="40" />
        <rect className="art-tile" x="12" y="40" width="36" height="36" rx="1" />
        <use
          className="art-buy-check"
          href="#check-glyph"
          x={30 - BUY_GLYPH / 2}
          y={58 - BUY_GLYPH / 2}
          width={BUY_GLYPH}
          height={BUY_GLYPH}
          style={buyColor ? { color: buyColor } : undefined}
        />
        <text className="art-label" x="30" y="90" textAnchor="middle">Buy</text>
      </g>

      {/* right pan — a heap of cheap checks reducing, by halves, to one */}
      <g className="art-pan art-pan-build">
        <line className="art-cord" x1="110" y1="28" x2="110" y2="40" />
        <rect className="art-tile" x="92" y="40" width="36" height="36" rx="1" />

        <g clipPath="url(#clip-compose-pan)">
          {PILE.map(({ x, y, delay }) => (
            <g
              key={`${x}-${y}`}
              className="art-heap"
              /* Same trick the old four-check merge used: the group's origin is
               * its own centre in user space, so the shrink pulls each piece
               * into itself before it travels. A bare <use> would pivot on the
               * SVG origin and throw the pieces at the corner. */
              style={{
                transformOrigin: `${x + PILE_SIZE / 2}px ${y + PILE_SIZE / 2}px`,
                '--tx': `${PAN_CENTRE.x - (x + PILE_SIZE / 2)}px`,
                '--ty': `${PAN_CENTRE.y - (y + PILE_SIZE / 2)}px`,
                animationDelay: `${(delay * 0.08).toFixed(2)}s`,
              } as CSSProperties}
            >
              <use href="#check-glyph" x={x} y={y} width={PILE_SIZE} height={PILE_SIZE} />
            </g>
          ))}
        </g>

        {STAGE_2_CELLS.map(({ x, y }) => (
          <g
            key={`s2-${x}-${y}`}
            className="art-stage2"
            style={{
              transformOrigin: `${x + STAGE_2 / 2}px ${y + STAGE_2 / 2}px`,
              '--tx': `${PAN_CENTRE.x - (x + STAGE_2 / 2)}px`,
              '--ty': `${PAN_CENTRE.y - (y + STAGE_2 / 2)}px`,
            } as CSSProperties}
          >
            <use href="#check-glyph" x={x} y={y} width={STAGE_2} height={STAGE_2} />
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
  loading,
}: {
  active: boolean
  renders: CuratedRender[]
  loading: boolean
}) {
  const [frame, setFrame] = useState(0)

  useEffect(() => {
    if (!active || renders.length < 2) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    const id = window.setInterval(() => setFrame(f => f + 1), CYCLE_MS)
    return () => window.clearInterval(id)
  }, [active, renders.length])

  if (renders.length === 0) return loading ? <PermutationSkeleton /> : <PermutationGlyphArt />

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
 * The fan, waiting. Two cards in the loaded positions, each a greyscale grid of
 * check silhouettes — the same idea as the search page's placeholder wall, so
 * the figure reads as composites-in-waiting and the row doesn't reflow when the
 * real markup lands.
 *
 * Twenty checks at four per row, which is the contract's own layout for a
 * 20-check token and the count the top curated composites actually carry. Four
 * per row makes the grid taller than it is wide, exactly as the cropped real
 * render is, so the swap doesn't change the shape inside the card either.
 *
 * Shown only while the fetch is in flight; the abstract tile below is still what
 * a failed or empty fetch settles on.
 */
const SKELETON_CHECKS = 20
const SKELETON_PER_ROW = 4
/* Size and pitch chosen so the 4×5 grid lands on even 2-unit gutters inside the
 * card's 52-unit box: 4·8 + 3·2 = 38 wide at x=7, 5·8 + 4·2 = 48 tall at y=2. */
const SKELETON_GLYPH = 8
const SKELETON_PITCH = 10

function PermutationSkeleton() {
  return (
    <span className="art art-perm-stack" aria-hidden="true">
      {(['back', 'front'] as const).map(position => (
        <span key={position} className={`perm-card perm-card--${position} perm-card--skeleton`}>
          <svg viewBox="0 0 52 52" focusable="false">
            {Array.from({ length: SKELETON_CHECKS }, (_, i) => (
              <use
                key={i}
                href="#check-glyph"
                x={7 + (i % SKELETON_PER_ROW) * SKELETON_PITCH}
                y={2 + Math.floor(i / SKELETON_PER_ROW) * SKELETON_PITCH}
                width={SKELETON_GLYPH}
                height={SKELETON_GLYPH}
              />
            ))}
          </svg>
        </span>
      ))}
    </span>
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
