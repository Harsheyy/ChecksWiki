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
import {
  PATTERN_BUCKET, PATTERN_MANIFEST_PATH, patternShardOf, patternShardPath,
  type PatternManifest, type PatternShard,
} from '../_shared/patternShards.mts'

// What one grid view renders; variations are stored most-hit pair first, so
// the first N are the best N. Same cap the old RPC call used.
const RECIPES_PER_LAYOUT = 500
const MANIFEST_TTL_MS = 60_000
const SHARD_CACHE_MAX = 256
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

// Per-instance caches. Shards under a version are immutable, so the only
// thing that can go stale is the manifest, and that is re-read every minute.
let manifest: { at: number; value: PatternManifest } | null = null
const shards = new Map<string, PatternShard>()

async function download<T>(path: string): Promise<T> {
  const { data, error } = await supabase.storage.from(PATTERN_BUCKET).download(path)
  if (error || !data) throw new Error(`storage ${path}: ${error?.message ?? 'empty'}`)
  return JSON.parse(await data.text()) as T
}

async function getManifest(): Promise<PatternManifest> {
  if (manifest && Date.now() - manifest.at < MANIFEST_TTL_MS) return manifest.value
  const value = await download<PatternManifest>(PATTERN_MANIFEST_PATH)
  manifest = { at: Date.now(), value }
  return value
}

async function getRecipes(cellsKey: string): Promise<[number, number, number, number][]> {
  const { version, shardCount } = await getManifest()
  const path = patternShardPath(version, patternShardOf(cellsKey, shardCount))
  let shard = shards.get(path)
  if (!shard) {
    shard = await download<PatternShard>(path)
    if (shards.size >= SHARD_CACHE_MAX) shards.delete(shards.keys().next().value!)
    shards.set(path, shard)
  }
  const out: [number, number, number, number][] = []
  for (const [, , , ids] of shard[cellsKey] ?? []) {
    for (let i = 0; i < ids.length; i += 4) {
      out.push([ids[i], ids[i + 1], ids[i + 2], ids[i + 3]])
      if (out.length >= RECIPES_PER_LAYOUT) return out
    }
  }
  return out
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ success: false, message: 'method_not_allowed' }, 405)

  let body: { walletAddress?: string; sessionToken?: string; cellsKey?: string; idempotencyKey?: string }
  try { body = await req.json() } catch { return json({ success: false, message: 'bad_request' }, 400) }

  const { walletAddress, sessionToken, cellsKey, idempotencyKey } = body
  if (!walletAddress || !sessionToken || !cellsKey || !CELLS_KEY_RE.test(cellsKey) ||
      !idempotencyKey || idempotencyKey.length > 64) {
    return json({ success: false, message: 'bad_request' }, 400)
  }

  // Fail before charging if the library itself is unreachable.
  try { await getManifest() } catch (e) {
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
    return json({ success: true, newBalance: c.new_balance, message: 'ok', recipes })
  } catch (e) {
    // Charged but not served: the client retries with the same key, which
    // replays the charge instead of taking it twice.
    console.error(e)
    return json({ success: false, newBalance: c.new_balance, message: 'library_unavailable', charged: true }, 503)
  }
})
