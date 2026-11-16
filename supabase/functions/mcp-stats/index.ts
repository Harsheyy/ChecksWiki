// supabase/functions/mcp-stats/index.ts
//
// MCP analytics for the owner-only page at checks.wiki/mcp/stats.
// POST { sessionToken, days: 7 | 30 | null, includeOwner: boolean }
//
// The session token comes from siwe-verify (wallet_sessions), so wallet
// ownership was proven by a signature. Only OWNER gets data back; everyone
// else gets 401 (no/expired session) or 403 (wrong wallet) with no stats.
//
// Deploy: supabase functions deploy mcp-stats --no-verify-jwt

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { checkSession, parseDays, OWNER } from './gate.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })

const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json(405, { error: 'method' })

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return json(400, { error: 'body' })
  }
  const token = body.sessionToken
  if (typeof token !== 'string' || !token) return json(401, { error: 'session' })

  const { data: row } = await supabase
    .from('wallet_sessions')
    .select('wallet_address, expires_at')
    .eq('session_token', token)
    .maybeSingle()

  const verdict = checkSession(row, OWNER, Date.now())
  if (verdict === 'session') return json(401, { error: 'session' })
  if (verdict === 'forbidden') return json(403, { error: 'forbidden' })

  const { data, error } = await supabase.rpc('mcp_stats', {
    p_days: parseDays(body.days),
    p_exclude: body.includeOwner === true ? null : OWNER,
  })
  if (error) {
    console.error('mcp-stats rpc:', error.message)
    return json(500, { error: 'stats' })
  }
  return json(200, data)
})
