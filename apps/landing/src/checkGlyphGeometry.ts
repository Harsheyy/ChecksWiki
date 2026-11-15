/* Positioning arithmetic for the check glyph. See CheckGlyph.tsx for why a
 * clipPath has to be placed by hand. Lives apart from that file so it exports
 * only components, which is what fast refresh needs. */

/** The glyph's own bounds inside the 36px frame the path is drawn in. */
const GLYPH_ORIGIN = 8
const GLYPH_SIZE = 20

/**
 * Transform that lands a raw copy of CHECKS_PATH exactly on top of a
 * `<use width={size} x={left} y={top}>` of the same glyph.
 */
export function getClipTransform(size: number, left: number, top: number): string {
  const scale = size / GLYPH_SIZE
  const tx = left - GLYPH_ORIGIN * scale
  const ty = top - GLYPH_ORIGIN * scale
  return `translate(${round(tx)},${round(ty)}) scale(${round(scale)})`
}

const round = (n: number) => Number(n.toFixed(4))

/** One clip region, positioned to match a glyph drawn at the same numbers. */
