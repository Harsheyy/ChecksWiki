/* Turns an MCP tool's text output into display lines for TerminalReplay. Pure,
 * and in its own file so it can be tested without rendering anything. */

/** A representative swatch per colour family the server names ("teal on orange"). */
const FAMILY: Record<string, string> = {
  red: '#e2453c', orange: '#f28b2a', yellow: '#f5d13b', green: '#5fbf4a',
  teal: '#2fb8a6', blue: '#3f7fe0', purple: '#8a4fd0', pink: '#e45aa8',
}

export type Line =
  | { kind: 'text'; text: string }
  | { kind: 'grid'; rows: string[]; shape: string; ground: string }
  | { kind: 'swatches'; rows: string[][] }

const HEX_ROW = /^\s*[0-9A-Fa-f]{6}(\s+[0-9A-Fa-f]{6})*\s*$/

/**
 * Splits output into display lines. A ``` fence of ■/· rows becomes one grid,
 * coloured by the first "colour pairs: <shape> on <ground>" after it, so a
 * pattern reads as the pattern rather than as characters. A fence of hex codes
 * (list_curated's composites) becomes swatches in exactly those colours.
 */
export function parseOutput(output: string): Line[] {
  const raw = output.split('\n')
  const out: Line[] = []
  for (let i = 0; i < raw.length; i++) {
    if (raw[i].trim() !== '```') { out.push({ kind: 'text', text: raw[i] }); continue }
    const rows: string[] = []
    i++
    while (i < raw.length && raw[i].trim() !== '```') rows.push(raw[i++])
    if (rows.length && rows.every(r => HEX_ROW.test(r))) {
      out.push({ kind: 'swatches', rows: rows.map(r => r.trim().split(/\s+/).map(h => `#${h}`)) })
      continue
    }
    const pair = raw.slice(i + 1, i + 4).join(' ').match(/colour pairs?: (\w+) on (\w+)/)
    out.push({ kind: 'grid', rows, shape: FAMILY[pair?.[1] ?? ''] ?? 'var(--accent)', ground: FAMILY[pair?.[2] ?? ''] ?? '#333' })
  }
  return out
}
