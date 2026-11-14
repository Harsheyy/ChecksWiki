import { describe, expect, it, vi } from 'vitest'
import { clientFromUserAgent, toCallRow, withUsage, type CallRow, type UsageCtx } from '../supabase/functions/mcp/usage'

const ctx = (log: (r: CallRow) => void): UsageCtx => ({
  tier: 'paid',
  wallet: '0xabc',
  client: { name: 'claude-code', version: '2.1.0' },
  log,
})

describe('toCallRow', () => {
  it('computes duration and ok', () => {
    const r = toCallRow('get_check', ctx(() => {}), 1000, 1042, { ok: true })
    expect(r).toMatchObject({
      tool: 'get_check', tier: 'paid', wallet_address: '0xabc', client_name: 'claude-code',
      client_version: '2.1.0', duration_ms: 42, ok: true, error: null, credits_charged: null,
    })
  })

  it('truncates long errors to 500 chars', () => {
    const r = toCallRow('x', ctx(() => {}), 0, 1, { ok: false, error: 'e'.repeat(900) })
    expect(r.error).toHaveLength(500)
  })
})

describe('withUsage', () => {
  it('logs an isError result as not ok with its message', async () => {
    const log = vi.fn()
    const h = withUsage('search_composites', ctx(log), async () => ({
      content: [{ type: 'text' as const, text: 'Could not charge credits' }], isError: true,
    }))
    await h({})
    expect(log.mock.calls[0][0]).toMatchObject({ ok: false, error: 'Could not charge credits' })
  })

  it('records credits charged from _meta.charged (results are plain text, no structuredContent)', async () => {
    const log = vi.fn()
    const h = withUsage('get_composite', ctx(log), async () => ({
      content: [{ type: 'text' as const, text: 'ok' }], _meta: { charged: 0.25 },
    }))
    await h({})
    expect(log.mock.calls[0][0].credits_charged).toBe(0.25)
  })

  it('logs a thrown error then rethrows it', async () => {
    const log = vi.fn()
    const h = withUsage('get_check', ctx(log), async () => { throw new Error('boom') })
    await expect(h({})).rejects.toThrow('boom')
    expect(log.mock.calls[0][0]).toMatchObject({ ok: false, error: 'boom' })
  })

  it('a failing log never affects the result', async () => {
    const h = withUsage('get_check', ctx(() => { throw new Error('db down') }), async () => ({
      content: [{ type: 'text' as const, text: 'fine' }],
    }))
    await expect(h({})).resolves.toMatchObject({ content: [{ text: 'fine' }] })
  })
})

describe('clientFromUserAgent', () => {
  it('takes the first product token', () => {
    expect(clientFromUserAgent('claude-code/2.1.0 (cli)')).toEqual({ name: 'claude-code', version: '2.1.0' })
  })
  it('handles missing header', () => {
    expect(clientFromUserAgent(null)).toEqual({ name: undefined, version: undefined })
  })
})
