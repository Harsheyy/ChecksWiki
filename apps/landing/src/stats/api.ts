// SIWE sign-in and the mcp-stats call for the owner-only stats page.
// The page only ever proves a wallet; the mcp-stats function decides
// whether that wallet may see anything.

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string
const SESSION_KEY = 'checks-wiki-stats-session'

const headers = {
  'Content-Type': 'application/json',
  apikey: SUPABASE_KEY,
  Authorization: `Bearer ${SUPABASE_KEY}`,
}

export interface Session { sessionToken: string; walletAddress: string; expiresAt: string }

export function loadSession(address: string): Session | null {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null') as Session | null
    if (!s || Date.parse(s.expiresAt) <= Date.now()) return null
    return s.walletAddress.toLowerCase() === address.toLowerCase() ? s : null
  } catch {
    return null
  }
}

export function clearSession() {
  try { localStorage.removeItem(SESSION_KEY) } catch { /* storage unavailable */ }
}

/** EIP-4361 message; `address` must be EIP-55 checksummed (wagmi gives that). */
export function buildSiweMessage(a: { domain: string; uri: string; address: string; nonce: string; issuedAt: string }): string {
  return `${a.domain} wants you to sign in with your Ethereum account:
${a.address}

Sign in to view Checks Wiki MCP stats.

URI: ${a.uri}
Version: 1
Chain ID: 1
Nonce: ${a.nonce}
Issued At: ${a.issuedAt}`
}

export async function signIn(address: string, sign: (message: string) => Promise<string>): Promise<Session> {
  const nr = await fetch(`${SUPABASE_URL}/functions/v1/siwe-nonce`, { method: 'POST', headers })
  if (!nr.ok) throw new Error('Could not start sign-in')
  const nonce = (await nr.text()).trim()
  const message = buildSiweMessage({
    domain: window.location.host,
    uri: window.location.origin,
    address,
    nonce,
    issuedAt: new Date().toISOString(),
  })
  const signature = await sign(message)
  const vr = await fetch(`${SUPABASE_URL}/functions/v1/siwe-verify`, {
    method: 'POST', headers, body: JSON.stringify({ message, signature }),
  })
  const body = await vr.json()
  if (!vr.ok || body.error) throw new Error(`Sign-in failed (${body.error ?? vr.status})`)
  try { localStorage.setItem(SESSION_KEY, JSON.stringify(body)) } catch { /* in-memory only */ }
  return body as Session
}

export interface Totals { calls: number; wallets: number; signups: number; credits: number; errors: number }
export interface Stats {
  generated_at: string
  totals: Totals
  prev: Totals | null
  daily: { day: string; free: number; paid: number; errors: number; credits: number }[]
  tools: { tool: string; calls: number; errors: number; p50_ms: number; wallets: number; credits: number }[]
  clients: { client: string; calls: number; last_seen: string }[]
  wallets: { wallet: string; calls: number; credits: number; first_seen: string; last_seen: string }[]
  errors: { called_at: string; tool: string; client: string; error: string }[]
}

export type StatsResult = { ok: true; stats: Stats } | { ok: false; status: number }

export async function fetchStats(sessionToken: string, days: 7 | 30 | null, includeOwner: boolean): Promise<StatsResult> {
  const r = await fetch(`${SUPABASE_URL}/functions/v1/mcp-stats`, {
    method: 'POST', headers, body: JSON.stringify({ sessionToken, days, includeOwner }),
  })
  if (!r.ok) return { ok: false, status: r.status }
  return { ok: true, stats: (await r.json()) as Stats }
}
