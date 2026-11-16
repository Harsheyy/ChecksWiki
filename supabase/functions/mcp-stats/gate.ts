// Pure access checks for the mcp-stats function, unit-tested from the root
// vitest suite (tests/mcp-stats-gate.test.ts).

/** The only wallet allowed to read MCP stats. Lower-case. */
export const OWNER = '0x1002871c44871be0459974913a209dbab79e3063'

export interface SessionRow {
  wallet_address: string
  expires_at: string
}

/** 'session' → sign in again (401); 'forbidden' → not the owner (403). */
export function checkSession(row: SessionRow | null, owner: string, now: number): 'ok' | 'session' | 'forbidden' {
  if (!row || Date.parse(row.expires_at) <= now) return 'session'
  return row.wallet_address.toLowerCase() === owner.toLowerCase() ? 'ok' : 'forbidden'
}

/** 7 or 30; anything else means all time (null). */
export function parseDays(v: unknown): number | null {
  return v === 7 || v === 30 ? v : null
}
