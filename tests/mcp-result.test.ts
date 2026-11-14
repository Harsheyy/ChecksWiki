import { describe, expect, it } from 'vitest'
import { checkTraitsLine, textResult } from '../supabase/functions/mcp/format'

describe('textResult', () => {
  it('returns plain text only — no structuredContent for clients to prefer over it', () => {
    const r = textResult('hello', { a: 1 })
    expect(r).toEqual({ content: [{ type: 'text', text: 'hello' }] })
    expect('structuredContent' in r).toBe(false)
  })
  it('carries credits charged in _meta for the usage log', () => {
    expect(textResult('x', { charged: 0.5 })._meta).toEqual({ charged: 0.5 })
  })
})

describe('checkTraitsLine', () => {
  it('names a single without null traits', () => {
    expect(checkTraitsLine({ checks_count: 1, color_band: null, gradient: null, speed: '2x', shift: 'IR' }))
      .toBe('1 check · speed 2x, shift IR')
  })
  it('lists the traits a multi-check token has', () => {
    expect(checkTraitsLine({ checks_count: 5, color_band: 'Eighty', gradient: 'None', speed: '0.5x', shift: 'IR' }))
      .toBe('5 checks · colour band Eighty, gradient None, speed 0.5x, shift IR')
  })
})
