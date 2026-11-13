// supabase/functions/trait-search/index.ts
//
// The only way to run the global trait search. Charges `search_query` credits
// and returns the matches in the same call, like pattern-recipes does for
// pattern layouts. Before 2026-11 the charge was client-side and the search
// was a direct PostgREST query on an anon-readable view, so it could be run
// for free; migration 087 closes that view to anon.
//
// POST { walletAddress, sessionToken, filters, idempotencyKey }
//   → { success, newBalance, message, total?, rows? }
//
// Idempotency: the charge key is namespaced by a hash of the filters. Reusing
// a key with the SAME filters replays the charge and returns a fresh random
// window — that is the site's free "shuffle" of a global search, and what
// makes a lost response safe to retry. A different filter set is a new search
// and is charged, whatever key the client sends.
//
// Deploy: supabase functions deploy trait-search

import { createClient } from 'npm:@supabase/supabase-js@2'
import { filtersHash, parseTraitFilters, runTraitSearch } from '../_shared/traitSearch.mts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ success: false, message: 'method_not_allowed' }, 405)

  let body: Record<string, unknown>
  try { body = await req.json() } catch { return json({ success: false, message: 'bad_request' }, 400) }

  const { walletAddress, sessionToken, idempotencyKey } = body as Record<string, string | undefined>
  const filters = parseTraitFilters(body.filters)
  if (typeof walletAddress !== 'string' || typeof sessionToken !== 'string' || !filters ||
      typeof idempotencyKey !== 'string' || !idempotencyKey || idempotencyKey.length > 64) {
    return json({ success: false, message: 'bad_request' }, 400)
  }

  const { data: charge, error: chargeErr } = await supabase
    .rpc('charge_credits', {
      p_wallet_address: walletAddress.toLowerCase(),
      p_action_type: 'search_query',
      p_session_token: sessionToken,
      p_idempotency_key: `search:${await filtersHash(filters)}:${idempotencyKey}`,
    })
    .single()
  if (chargeErr || !charge) {
    console.error(chargeErr)
    return json({ success: false, newBalance: null, message: 'charge_failed' }, 500)
  }
  const c = charge as { success: boolean; new_balance: number | null; message: string }
  if (!c.success) return json({ success: false, newBalance: c.new_balance, message: c.message })

  try {
    const { total, rows } = await runTraitSearch(supabase, filters)
    return json({ success: true, newBalance: c.new_balance, message: 'ok', total, rows })
  } catch (e) {
    // Charged but not served: a retry with the same key replays the charge.
    console.error(e)
    return json({ success: false, newBalance: c.new_balance, message: 'search_unavailable', charged: true }, 503)
  }
})
