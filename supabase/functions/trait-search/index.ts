// supabase/functions/trait-search/index.ts
//
// The only way to run the global trait search. Charges `search_query` credits
// and returns the matches in the same call, like pattern-recipes does for
// pattern layouts. Before 2026-11 the charge was client-side and the search
// was a direct PostgREST query on an anon-readable view, so it could be run
// for free; migration 087 closes that view to anon.
//
// POST { walletAddress, sessionToken, filters, idempotencyKey, v? }
//   → { success, newBalance, message, total?, rows? }
//   With v: 2 each row carries a recipe handle instead of token ids.
//
// Idempotency: the charge key is namespaced by a hash of the filters. Reusing
// a key with the SAME filters returns a fresh random window — the site's
// "shuffle" of a global search, and what makes a lost response safe to retry.
// A charge covers the first sample plus FREE_SHUFFLES shuffles; after that the
// key moves to a new bucket and the next shuffle is charged again
// (site_search_rolls, 098). A different filter set is a new search and is
// charged, whatever key the client sends.
//
// Deploy: supabase functions deploy trait-search

import { createClient } from 'npm:@supabase/supabase-js@2'
import { filtersHash, parseTraitFilters, runTraitSearch } from '../_shared/traitSearch.mts'
import { sealAll } from '../_shared/recipes.ts'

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

/** Free shuffles per charge. Mirrors the MCP's FREE_REROLLS. */
const FREE_SHUFFLES = 3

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

  const wallet = walletAddress.toLowerCase()
  const searchKey = `search:${await filtersHash(filters)}:${idempotencyKey}`
  // Reserve this sample before charging: the bump is atomic, so concurrent
  // shuffles each take their own slot rather than all riding one charge.
  const { data: served, error: rollErr } = await supabase
    .rpc('site_search_roll', { p_wallet: wallet, p_search_key: searchKey })
  if (rollErr || typeof served !== 'number') {
    console.error(rollErr)
    return json({ success: false, newBalance: null, message: 'charge_failed' }, 500)
  }
  const release = () => supabase.rpc('site_search_unroll', { p_wallet: wallet, p_search_key: searchKey })
  const per = FREE_SHUFFLES + 1
  const bucket = Math.floor((served - 1) / per)
  const freeShufflesLeft = FREE_SHUFFLES - ((served - 1) % per)

  const { data: charge, error: chargeErr } = await supabase
    .rpc('charge_credits', {
      p_wallet_address: wallet,
      p_action_type: 'search_query',
      p_session_token: sessionToken,
      // Bucket 0 keeps the original key, so searches already paid still count.
      p_idempotency_key: bucket ? `${searchKey}:${bucket}` : searchKey,
    })
    .single()
  if (chargeErr || !charge) {
    console.error(chargeErr)
    await release()
    return json({ success: false, newBalance: null, message: 'charge_failed' }, 500)
  }
  const c = charge as { success: boolean; new_balance: number | null; message: string }
  if (!c.success) {
    await release()
    return json({ success: false, newBalance: c.new_balance, message: c.message })
  }

  try {
    const { total, rows } = await runTraitSearch(supabase, filters)
    // v2: each match as a sealed handle, not its four token ids. Paying for a
    // search buys the list of what matches; opening one is a separate charge,
    // and with the ids in the response that charge was only a formality.
    // The v1 shape stays until the bundle that reads it is gone from prod.
    if (body.v === 2) {
      const handles = await sealAll(rows.map(r => [r.keeper_1_id, r.burner_1_id, r.keeper_2_id, r.burner_2_id]))
      return json({
        success: true, newBalance: c.new_balance, message: 'ok', total, freeShufflesLeft,
        rows: rows.map((r, i) => ({
          handle: handles[i],
          checks: r.abcd_checks, colorBand: r.abcd_color_band, gradient: r.abcd_gradient,
          speed: r.abcd_speed, shift: r.abcd_shift, cost: r.total_cost, tokenstrCount: r.tokenstr_count,
        })),
      })
    }
    return json({ success: true, newBalance: c.new_balance, message: 'ok', total, freeShufflesLeft, rows })
  } catch (e) {
    // Charged but not served: a retry with the same key replays the charge,
    // and the slot is given back so the failure doesn't use up a shuffle.
    console.error(e)
    await release()
    return json({ success: false, newBalance: c.new_balance, message: 'search_unavailable', charged: true }, 503)
  }
})
