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

/* The glyph fills its box, so the mark can be sized in `em` and sit at the
 * height of the text beside it. The falling deposits are drawn above the box
 * and shown by `overflow: visible` — reserving space for them inside would
 * shrink the check and knock it off the line. */
const SIZE = 32
const LEFT = 0
const TOP = 0

const scale = SIZE / GLYPH_SIZE
const transform = `translate(${LEFT - GLYPH_ORIGIN * scale},${TOP - GLYPH_ORIGIN * scale}) scale(${scale})`

export function AcceleratorMark({ filled }: {
  /** 0–1 of the target raised, or null when no pool is funding. */
  filled: number | null
}) {
  const clipId = useId()
  const level = filled === null ? 0 : Math.max(0, Math.min(1, filled))
  const funding = filled !== null

  return (
    <svg
      className="accel-mark"
      viewBox="0 0 32 32"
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
            <circle cx="10" cy="-6" r="1.8" />
            <circle cx="16" cy="-8" r="1.8" />
            <circle cx="22" cy="-6" r="1.8" />
          </g>
        </>
      )}
    </svg>
  )
}
