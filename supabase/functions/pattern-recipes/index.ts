// supabase/functions/pattern-recipes/index.ts
//
// The only way to read a pattern layout's recipes. Charges `pattern_query`
// credits and returns the recipes in the same call, so the charge cannot be
// skipped by calling a read endpoint directly — the recipes live in a PRIVATE
// Storage bucket (migration 083) this function reads with the service role.
//
// Before 2026-11 the charge was client-side only: the app called
// charge_credits and then get_pattern_layout_recipes, and that RPC was
// executable by anon, so anyone with the public key could skip the charge.
//
// POST { walletAddress, sessionToken, cellsKey, idempotencyKey }
//   → { success, newBalance, message, recipes?: [k1, b1, k2, b2][] }
//
// Idempotency: the key sent to charge_credits is namespaced by cellsKey. A
// retry of the SAME open (same client key, same layout) replays the original
// charge and serves the recipes again for free — which is what makes a lost
// response safe — but a paid key can never unlock a different layout.
//
// Deploy: supabase functions deploy pattern-recipes

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { getManifest, getRecipes as readRecipes } from '../_shared/patternLibrary.mts'
import { sealAll } from '../_shared/recipes.ts'

// What one grid view renders; variations are stored most-hit pair first, so
// the first N are the best N. Same cap the old RPC call used.
const RECIPES_PER_LAYOUT = 500
const CELLS_KEY_RE = /^\d{1,2}(,\d{1,2}){0,19}$/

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

const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
)

async function getRecipes(cellsKey: string): Promise<[number, number, number, number][]> {
  return (await readRecipes(supabase, cellsKey, RECIPES_PER_LAYOUT)).map(r => r.ids)
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ success: false, message: 'method_not_allowed' }, 405)

  let body: { walletAddress?: string; sessionToken?: string; cellsKey?: string; idempotencyKey?: string; v?: number }
  try { body = await req.json() } catch { return json({ success: false, message: 'bad_request' }, 400) }

  const { walletAddress, sessionToken, cellsKey, idempotencyKey } = body
  if (!walletAddress || !sessionToken || !cellsKey || !CELLS_KEY_RE.test(cellsKey) ||
      !idempotencyKey || idempotencyKey.length > 64) {
    return json({ success: false, message: 'bad_request' }, 400)
  }

  // Fail before charging if the library itself is unreachable.
  try { await getManifest(supabase) } catch (e) {
    console.error(e)
    return json({ success: false, message: 'library_unavailable' }, 503)
  }

  const { data: charge, error: chargeErr } = await supabase
    .rpc('charge_credits', {
      p_wallet_address: walletAddress.toLowerCase(),
      p_action_type: 'pattern_query',
      p_session_token: sessionToken,
      p_idempotency_key: `pattern:${cellsKey}:${idempotencyKey}`,
    })
    .single()

  if (chargeErr || !charge) {
    console.error(chargeErr)
    return json({ success: false, newBalance: null, message: 'charge_failed' }, 500)
  }
  const c = charge as { success: boolean; new_balance: number | null; message: string }
  if (!c.success) return json({ success: false, newBalance: c.new_balance, message: c.message })

  try {
    const recipes = await getRecipes(cellsKey)
    // v2: sealed handles instead of token ids, so opening a recipe is charged
    // by the server that holds it. v1 stays until the old bundle is gone.
    if (body.v === 2) {
      return json({ success: true, newBalance: c.new_balance, message: 'ok', handles: await sealAll(recipes) })
    }
    return json({ success: true, newBalance: c.new_balance, message: 'ok', recipes })
  } catch (e) {
    // Charged but not served: the client retries with the same key, which
    // replays the charge instead of taking it twice.
    console.error(e)
    return json({ success: false, newBalance: c.new_balance, message: 'library_unavailable', charged: true }, 503)
  }
})
