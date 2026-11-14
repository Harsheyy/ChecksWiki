import { describe, expect, it } from 'vitest'
import { parseOutput } from '../apps/landing/src/mcp/TerminalReplay'

describe('parseOutput', () => {
  it('turns a ■/· fence into one grid coloured by the colour pair after it', () => {
    const lines = parseOutput('1. Layout\n```\n· ■\n■ ·\n```\n8-check shape · 4 colour pairs: teal on orange')
    expect(lines.map(l => l.kind)).toEqual(['text', 'grid', 'text'])
    const g = lines[1] as { kind: 'grid'; rows: string[]; shape: string; ground: string }
    expect(g.rows).toEqual(['· ■', '■ ·'])
    expect(g.shape).toBe('#2fb8a6')
    expect(g.ground).toBe('#f28b2a')
  })
  it('leaves plain text alone', () => {
    expect(parseOutput('a\nb')).toEqual([{ kind: 'text', text: 'a' }, { kind: 'text', text: 'b' }])
  })
})
