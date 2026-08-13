/* The JS port of the on-chain art now lives in packages/shared, because the
 * landing page renders curated composites from the same code and a third copy
 * of it (apps/reroll already carries one) was not worth the drift.
 *
 * This file stays as the re-export so every call site in this app keeps its
 * existing `./checksArtJS` import.
 */
export * from '@checks-wiki/shared/checksArt'
