// supabase/functions/_shared/patternHues.mts
//
// Coarse colour families for the pattern library, so a layout can be found by
// colour ("blue background, white-ish waves") without reading its recipes.
// Pure TS, no imports: the Node build scripts and Deno edge functions share it.
//
// Every check colour is one of the 80 in EIGHTY_COLORS. Each falls in exactly
// one family by hue (boundaries chosen against that palette, which has no
// greys or whites). A layout's colour pairs are summarised as
// `pattern_layouts.hue_pairs`: a 64-bit mask, bit (majority * 8 + minority),
// so a filter can ask for a specific majority/minority COMBINATION rather
// than two independent colours that may come from different pairs.
//
// The order of HUE_FAMILIES is the bit layout. Never reorder it — append only,
// and only by widening the mask. Migration 085 mirrors it in SQL.

export const HUE_FAMILIES = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink'] as const
export type HueFamily = typeof HUE_FAMILIES[number]

function hueOf(hex: string): number {
  const r = parseInt(hex.slice(0, 2), 16) / 255
  const g = parseInt(hex.slice(2, 4), 16) / 255
  const b = parseInt(hex.slice(4, 6), 16) / 255
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b)
  if (d === 0) return 0
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  h *= 60
  return h < 0 ? h + 360 : h
}

export function hueFamilyOf(hex: string): HueFamily {
  const h = hueOf(hex)
  if (h >= 345 || h < 11) return 'red'
  if (h < 41)  return 'orange'
  if (h < 61)  return 'yellow'
  if (h < 166) return 'green'
  if (h < 191) return 'teal'
  if (h < 246) return 'blue'
  if (h < 301) return 'purple'
  return 'pink'
}

export function huePairBit(majHex: string, minHex: string): bigint {
  const maj = HUE_FAMILIES.indexOf(hueFamilyOf(majHex))
  const min = HUE_FAMILIES.indexOf(hueFamilyOf(minHex))
  return 1n << BigInt(maj * 8 + min)
}

/** Signed 64-bit, as Postgres bigint stores it, in decimal for JSON transport. */
export function huePairsToPg(mask: bigint): string {
  return BigInt.asIntN(64, mask).toString()
}
