import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { restRpc, restSelect } from '../packages/shared/src/rest'

const calls: { url: string; init: RequestInit }[] = []

function stubFetch(responses: (() => Response)[]) {
  let i = 0
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return responses[i++]()
  }))
}

const rows = (n: number) => Array.from({ length: n }, (_, k) => ({ k }))
const json = (body: unknown, status = 200) => () =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

beforeEach(() => {
  calls.length = 0
  vi.stubEnv('VITE_SUPABASE_URL', 'https://x.supabase.co')
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon')
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('restSelect', () => {
  it('pages until a short page', async () => {
    stubFetch([json(rows(1000)), json(rows(1000)), json(rows(3))])
    const out = await restSelect('all_checks', 'select=token_id')
    expect(out).toHaveLength(2003)
    expect(calls.map(c => (c.init.headers as Record<string, string>).Range)).toEqual([
      '0-999',
      '1000-1999',
      '2000-2999',
    ])
    expect(calls[0].url).toBe('https://x.supabase.co/rest/v1/all_checks?select=token_id')
    expect((calls[0].init.headers as Record<string, string>).apikey).toBe('anon')
  })

  it('throws on 4xx', async () => {
    stubFetch([json({ message: 'nope' }, 400)])
    await expect(restSelect('t', 'select=*')).rejects.toThrow(/400/)
  })
})

describe('restRpc', () => {
  it('posts args and returns json', async () => {
    stubFetch([json(20.75)])
    const out = await restRpc<number>('credit_balance_of', { p_wallet: '0xAB' })
    expect(out).toBe(20.75)
    expect(calls[0].url).toBe('https://x.supabase.co/rest/v1/rpc/credit_balance_of')
    expect(calls[0].init.method).toBe('POST')
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ p_wallet: '0xAB' })
  })

  it('throws when supabase is not configured', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', '')
    await expect(restRpc('x', {})).rejects.toThrow(/not configured/)
  })
})

import { fetchListings, fetchOwned } from '../packages/shared/src/data/useWalletPath'

describe('paged reads are ordered', () => {
  it('fetchListings and fetchOwned order by token_id so pages are stable', async () => {
    stubFetch([json([]), json([])])
    await fetchListings()
    await fetchOwned('0xAbC')
    expect(calls[0].url).toContain('order=token_id.asc')
    expect(calls[1].url).toContain('order=token_id.asc')
  })
})
