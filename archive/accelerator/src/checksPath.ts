/* The check mark, straight from the contract.
 *
 * CHECKS_PATH is copied verbatim from Source/ChecksArt.sol (and matches the JS
 * port in apps/works/src/checksArtJS.ts). fill-rule="evenodd" is mandatory
 * wherever this path is drawn: it's a rounded blob followed by a tick subpath
 * wound the same direction, and under the default `nonzero` the two merge
 * into a solid lump with the tick gone. The contract sets it; so does every
 * consumer here.
 *
 * This constant lives in its own module (not alongside a component, as in
 * apps/landing/src/CheckGlyph.tsx) so that `react-refresh/only-export-
 * components` doesn't flag it — the accelerator app treats a clean
 * `npm run lint` as a real gate, unlike apps/landing, which keeps the
 * combined path+component form and tolerates the lint failure.
 */
export const CHECKS_PATH =
  'M21.36 9.886A3.933 3.933 0 0 0 18 8c-1.423 0-2.67.755-3.36 1.887a3.935 3.935 0 0 0-4.753 4.753A3.933 3.933 0 0 0 8 18c0 1.423.755 2.669 1.886 3.36a3.935 3.935 0 0 0 4.753 4.753 3.933 3.933 0 0 0 4.863 1.59 3.953 3.953 0 0 0 1.858-1.589 3.935 3.935 0 0 0 4.753-4.754A3.933 3.933 0 0 0 28 18a3.933 3.933 0 0 0-1.887-3.36 3.934 3.934 0 0 0-1.042-3.711 3.934 3.934 0 0 0-3.71-1.043Zm-3.958 11.713 4.562-6.844c.566-.846-.751-1.724-1.316-.878l-4.026 6.043-1.371-1.368c-.717-.722-1.836.396-1.116 1.116l2.17 2.15a.788.788 0 0 0 1.097-.22Z'
