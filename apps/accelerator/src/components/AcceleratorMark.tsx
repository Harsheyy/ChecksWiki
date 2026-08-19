import { useId } from 'react'
import { CHECKS_PATH } from '../checksPath'

/**
 * The header mark, carrying the pool's state.
 *
 * It is the same figure the landing page uses for this tool — a check being
 * filled — rather than a static icon, because the one number the header is
 * missing is the one every visitor came for: how full the pool is. An idle
 * pool is a plain white check. A funding pool fills from the bottom to its
 * share of the target, with deposits still falling in.
 *
 * The geometry is the same arithmetic CheckGlyph.getClipTransform does on the
 * landing page: the fill is a rectangle clipped to the glyph, so it has to sit
 * exactly on top of the glyph it is filling. Eyeballing the offset is what put
 * that fill several pixels off the mark the first time it was written.
 */

/** The glyph's own bounds inside the 36-unit frame CHECKS_PATH is drawn in. */
const GLYPH_ORIGIN = 8
const GLYPH_SIZE = 20

/* Where the mark sits in its 32-unit box. The glyph is pushed down to leave
 * the top clear: that space is what the deposits fall through. */
const SIZE = 22
const LEFT = 5
const TOP = 9

const scale = SIZE / GLYPH_SIZE
const transform = `translate(${LEFT - GLYPH_ORIGIN * scale},${TOP - GLYPH_ORIGIN * scale}) scale(${scale})`

export function AcceleratorMark({
  filled,
  size = 26,
}: {
  /** 0–1 of the target raised, or null when no pool is funding. */
  filled: number | null
  size?: number
}) {
  const clipId = useId()
  const level = filled === null ? 0 : Math.max(0, Math.min(1, filled))
  const funding = filled !== null

  return (
    <svg
      className="accel-mark"
      viewBox="0 0 32 32"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <clipPath id={clipId}>
          <path clipRule="evenodd" transform={transform} d={CHECKS_PATH} />
        </clipPath>
      </defs>

      <path className="accel-mark-glyph" fillRule="evenodd" transform={transform} d={CHECKS_PATH} />

      {funding && (
        <>
          <g clipPath={`url(#${clipId})`}>
            <rect
              className="accel-mark-level"
              x="0"
              y={TOP + SIZE - SIZE * level}
              width="32"
              height={SIZE * level}
            />
          </g>
          <g className="accel-mark-drops">
            <circle cx="11" cy="4" r="1.3" />
            <circle cx="16" cy="2.5" r="1.3" />
            <circle cx="21" cy="4" r="1.3" />
          </g>
        </>
      )}
    </svg>
  )
}
