/* The check mark, straight from the contract.
 *
 * CHECKS_PATH is copied verbatim from Source/ChecksArt.sol (and matches the JS
 * port in apps/works/src/checksArtJS.ts). Two things about it are easy to get
 * wrong and both are load-bearing:
 *
 *  1. fill-rule="evenodd" is mandatory. The path is a rounded blob followed by a
 *     tick subpath wound the same direction. Under the default `nonzero` the two
 *     merge into a solid lump and the tick vanishes. The contract sets it; so do
 *     we.
 *
 *  2. The glyph occupies 8→28 inside its own 36px frame, not 0→36. The symbol's
 *     viewBox trims to that box so <use> width/height map to the visible mark.
 */

export const CHECKS_PATH =
  'M21.36 9.886A3.933 3.933 0 0 0 18 8c-1.423 0-2.67.755-3.36 1.887a3.935 3.935 0 0 0-4.753 4.753A3.933 3.933 0 0 0 8 18c0 1.423.755 2.669 1.886 3.36a3.935 3.935 0 0 0 4.753 4.753 3.933 3.933 0 0 0 4.863 1.59 3.953 3.953 0 0 0 1.858-1.589 3.935 3.935 0 0 0 4.753-4.754A3.933 3.933 0 0 0 28 18a3.933 3.933 0 0 0-1.887-3.36 3.934 3.934 0 0 0-1.042-3.711 3.934 3.934 0 0 0-3.71-1.043Zm-3.958 11.713 4.562-6.844c.566-.846-.751-1.724-1.316-.878l-4.026 6.043-1.371-1.368c-.717-.722-1.836.396-1.116 1.116l2.17 2.15a.788.788 0 0 0 1.097-.22Z'

/**
 * Definitions every piece of tool art shares. Rendered once, near the root —
 * <use> references resolve document-wide, so repeating these per figure would
 * only duplicate the same path.
 */
export function CheckDefs() {
  return (
    <svg width="0" height="0" className="check-defs" aria-hidden="true" focusable="false">
      <symbol id="check-glyph" viewBox="8 8 20 20">
        <path fillRule="evenodd" fill="currentColor" d={CHECKS_PATH} />
      </symbol>
    </svg>
  )
}
