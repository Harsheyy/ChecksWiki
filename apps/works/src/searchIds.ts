// apps/works/src/searchIds.ts
//
// Parsing for the search page's token-id field. Stricter than utils.parseIds:
// it drops anything that is not a token id and removes repeats.
const ID_RE = /^\d+$/

export function parseIds(raw: string): string[] {
  return [...new Set(raw.split(',').map(s => s.trim()).filter(s => ID_RE.test(s)))]
}
