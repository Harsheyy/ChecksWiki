import { describe, expect, it } from 'vitest'
import { checkSession, parseDays, OWNER } from '../supabase/functions/mcp-stats/gate'

const now = Date.parse('2026-11-16T12:00:00Z')
const later = '2026-11-17T12:00:00Z'

describe('checkSession', () => {
  it('rejects a missing session', () => {
    expect(checkSession(null, OWNER, now)).toBe('session')
  })
  it('rejects an expired session', () => {
    expect(checkSession({ wallet_address: OWNER, expires_at: '2026-11-16T11:59:59Z' }, OWNER, now)).toBe('session')
  })
  it('forbids any other wallet', () => {
    expect(checkSession({ wallet_address: '0x52f4000000000000000000000000000000005745', expires_at: later }, OWNER, now)).toBe('forbidden')
  })
  it('accepts the owner regardless of case', () => {
    expect(checkSession({ wallet_address: '0x1002871C44871bE0459974913a209dbAb79e3063', expires_at: later }, OWNER, now)).toBe('ok')
  })
})

describe('parseDays', () => {
  it('allows only 7 and 30, anything else is all time', () => {
    expect(parseDays(7)).toBe(7)
    expect(parseDays(30)).toBe(30)
    expect(parseDays(999)).toBeNull()
    expect(parseDays('x')).toBeNull()
    expect(parseDays(null)).toBeNull()
  })
})
