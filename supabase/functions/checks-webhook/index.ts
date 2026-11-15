/**
 * checks-webhook — Supabase Edge Function
 *
 * Receives Alchemy "Address Activity" webhook payloads for the Checks contract.
 * Parses Transfer events, updates the `all_checks` table, and logs to `sync_log`.
 *
 * Deploy: supabase functions deploy checks-webhook
 *
 * Required secrets (set via: supabase secrets set KEY=value):
 *   SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY
 *   ALCHEMY_API_KEY
 *   WEBHOOK_SIGNING_KEY  (from Alchemy webhook settings — used to verify payloads)
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const CHECKS_CONTRACT = '0x036721e5a769cc48b3189efbb9cce4471e8a48b1'
const ZERO_ADDRESS    = '0x0000000000000000000000000000000000000000'

// ERC-721 Transfer topic: keccak256("Transfer(address,address,uint256)")
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'

// ERC-4906: keccak256("MetadataUpdate(uint256)"). The Checks contract emits it
// for the surviving token of every composite, sacrifice and infinity, right
// after the event specific to each (Source/checks.sol).
const METADATA_UPDATE_TOPIC = '0xf8e1a15aba9398e019f0b49df1a4fde98ee17ae345cb5f6b5e2c27f5033e8ce7'

Deno.serve(async (req: Request) => {
  // ── Verify Alchemy signature ──────────────────────────────────────────────
  // Fail closed: without the signing key we cannot authenticate payloads,
  // so refuse everything rather than accepting unsigned requests.
  const signingKey = Deno.env.get('WEBHOOK_SIGNING_KEY')
  if (!signingKey) {
    console.error('WEBHOOK_SIGNING_KEY not set — rejecting request')
    return new Response('Webhook signing key not configured', { status: 500 })
  }

  const signature = req.headers.get('x-alchemy-signature')
  const body      = await req.text()
  const valid     = await verifyAlchemySignature(body, signature ?? '', signingKey)
  if (!valid) {
    return new Response('Unauthorized', { status: 401 })
  }
  return handlePayload(JSON.parse(body))
})

async function handlePayload(payload: AlchemyWebhookPayload): Promise<Response> {
  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  )
  const alchemyKey = Deno.env.get('ALCHEMY_API_KEY')!

  const logId = await startLog(supabase)
  const affectedTokenIds = new Set<number>()
  // Transactions that burned a token. Each is a merge of some kind, and the
  // token that survived it emitted no Transfer, so it is found below by reading
  // the transaction's receipt.
  const burnTxHashes = new Set<string>()
  const burnedTokenIds = new Set<number>()

  try {
    // Collect Transfer events from all activities
    const activities: AlchemyActivity[] = payload.event?.activity ?? []

    for (const activity of activities) {
      if (!activity.log) continue
      const log = activity.log

      // Filter: must be from our contract and be a Transfer event
      if (log.address.toLowerCase() !== CHECKS_CONTRACT) continue
      if (!log.topics[0] || log.topics[0].toLowerCase() !== TRANSFER_TOPIC) continue

      const to      = '0x' + log.topics[2].slice(26)
      const tokenId = Number(BigInt(log.topics[3]))

      if (to.toLowerCase() === ZERO_ADDRESS) {
        // Burn: mark token as burned and clean up permutations
        // permutations has FK constraints — clean it up before the checks row
        // changes. Since the merge (064) one table holds both feeds, so the two
        // deletes are scoped by tokenstr_count to keep the per-source behaviour
        // they had when these were separate tables: market rows go if the token
        // appears in any position, Token Works rows only if it was a burner.
        await supabase
          .from('permutations')
          .delete()
          .eq('tokenstr_count', 0)
          .or(`keeper_1_id.eq.${tokenId},burner_1_id.eq.${tokenId},keeper_2_id.eq.${tokenId},burner_2_id.eq.${tokenId}`)

        await supabase
          .from('permutations')
          .delete()
          .eq('tokenstr_count', 4)
          .or(`burner_1_id.eq.${tokenId},burner_2_id.eq.${tokenId}`)

        await supabase
          .from('all_checks')
          .update({ is_burned: true, owner: ZERO_ADDRESS, is_listed: false, eth_price: null, last_synced_at: new Date().toISOString() })
          .eq('token_id', tokenId)

        burnedTokenIds.add(tokenId)
        if (log.transactionHash) burnTxHashes.add(log.transactionHash)
        console.log(`Token ${tokenId} burned — marked and permutations cleaned.`)
      } else {
        // Transfer: update owner and re-fetch from chain
        affectedTokenIds.add(tokenId)
      }
    }

    // A merge changes the survivor's check count and art without transferring
    // it, so this webhook — which is only ever told about transfers — never
    // heard about it and the row stayed as it was before the merge. The burn in
    // the same transaction IS a transfer, so use it as the signal: read that
    // transaction's receipt and refetch every token the contract says changed.
    // A receipt lookup is by hash, so Alchemy's 10-block getLogs cap does not
    // apply.
    if (burnTxHashes.size > 0) {
      const rpcUrl = `https://eth-mainnet.g.alchemy.com/v2/${alchemyKey}`
      for (const txHash of burnTxHashes) {
        for (const survivor of await metadataUpdatesIn(rpcUrl, txHash)) {
          if (burnedTokenIds.has(survivor)) continue
          affectedTokenIds.add(survivor)
          // Every permutation built on the survivor was rendered from the
          // check it used to be. The nightly populate rebuilds them.
          await supabase
            .from('permutations')
            .delete()
            .or(`keeper_1_id.eq.${survivor},burner_1_id.eq.${survivor},keeper_2_id.eq.${survivor},burner_2_id.eq.${survivor}`)
          console.log(`Token ${survivor} survived a merge in ${txHash} — refetching.`)
        }
      }
    }

    // Re-fetch all affected tokens from chain
    if (affectedTokenIds.size > 0) {
      console.log(`Re-fetching ${affectedTokenIds.size} affected tokens...`)
      await refetchTokens([...affectedTokenIds], alchemyKey, supabase)
    }

    await finishLog(supabase, logId, 'done', affectedTokenIds.size)
    return new Response(JSON.stringify({ ok: true, processed: affectedTokenIds.size }), {
      headers: { 'Content-Type': 'application/json' },
    })
  } catch (err) {
    console.error('Webhook error:', err)
    await finishLog(supabase, logId, 'error', 0, errMsg(err))
    return new Response(JSON.stringify({ error: errMsg(err) }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    })
  }
}

// ─── Chain fetch ─────────────────────────────────────────────────────────────

/**
 * Token ids the Checks contract flagged with MetadataUpdate in one transaction.
 *
 * Empty on any failure. A missed survivor is no worse than before this
 * existed, and failing the whole delivery would also lose the transfers in it.
 */
async function metadataUpdatesIn(rpcUrl: string, txHash: string): Promise<number[]> {
  try {
    const res = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getTransactionReceipt', params: [txHash] }),
    })
    const json = await res.json() as { result?: { logs?: { address: string; topics: string[]; data: string }[] } }
    const ids = new Set<number>()
    for (const log of json.result?.logs ?? []) {
      if (log.address.toLowerCase() !== CHECKS_CONTRACT) continue
      if (log.topics[0]?.toLowerCase() !== METADATA_UPDATE_TOPIC) continue
      // The token id is not indexed, so it is the event's data word.
      if (log.data && log.data.length >= 66) ids.add(Number(BigInt(log.data.slice(0, 66))))
    }
    return [...ids]
  } catch (err) {
    console.error(`Could not read receipt ${txHash}:`, err)
    return []
  }
}

async function refetchTokens(
  tokenIds: number[],
  alchemyKey: string,
  supabase: ReturnType<typeof createClient>
) {
  const rpcUrl = `https://eth-mainnet.g.alchemy.com/v2/${alchemyKey}`

  for (const tokenId of tokenIds) {
    try {
      // Batch tokenURI + getCheck + ownerOf in one eth_call multicall
      const [uriResult, checkResult, ownerResult] = await Promise.all([
        ethCall(rpcUrl, CHECKS_CONTRACT, tokenURICalldata(tokenId)),
        ethCall(rpcUrl, CHECKS_CONTRACT, getCheckCalldata(tokenId)),
        ethCall(rpcUrl, CHECKS_CONTRACT, ownerOfCalldata(tokenId)),
      ])

      if (!uriResult || !checkResult || !ownerResult) continue

      const owner = '0x' + ownerResult.slice(26)
      const isBurned = owner.toLowerCase() === ZERO_ADDRESS

      const svg = decodeTokenURISVG(uriResult)
      const checkStruct = decodeGetCheck(checkResult)

      const attrs = decodeTokenURIAttrs(uriResult)

      await supabase.from('all_checks').upsert({
        token_id:      tokenId,
        owner,
        is_burned:     isBurned,
        checks_count:  Number(attrs['Checks'] ?? 0),
        color_band:    attrs['Color Band'] ?? null,
        gradient:      attrs['Gradient'] ?? null,
        speed:         attrs['Speed'] ?? null,
        shift:         attrs['Shift'] ?? null,
        svg,
        check_struct:  checkStruct,
        last_synced_at: new Date().toISOString(),
      }, { onConflict: 'token_id' })
    } catch (err) {
      console.error(`Failed to refetch token ${tokenId}:`, err)
    }
  }
}

// ─── Raw eth_call helpers ─────────────────────────────────────────────────────
// The edge function doesn't bundle viem, so we use raw JSON-RPC.

async function ethCall(rpcUrl: string, to: string, data: string): Promise<string | null> {
  const res = await fetch(rpcUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'eth_call',
      params: [{ to, data }, 'latest'],
    }),
  })
  const json = await res.json() as { result?: string; error?: unknown }
  if (json.error) return null
  return json.result ?? null
}

// tokenURI(uint256) = 0xc87b56dd
function tokenURICalldata(tokenId: number): string {
  return '0xc87b56dd' + tokenId.toString(16).padStart(64, '0')
}

// getCheck(uint256) = 0x9db797f0
function getCheckCalldata(tokenId: number): string {
  return '0x9db797f0' + tokenId.toString(16).padStart(64, '0')
}

// ownerOf(uint256) = 0x6352211e
function ownerOfCalldata(tokenId: number): string {
  return '0x6352211e' + tokenId.toString(16).padStart(64, '0')
}

function decodeTokenURISVG(abiEncodedString: string): string {
  // ABI-encoded string: offset (32 bytes) + length (32 bytes) + data
  const hex = abiEncodedString.slice(2)
  const offset = parseInt(hex.slice(0, 64), 16) * 2
  const len    = parseInt(hex.slice(offset, offset + 64), 16)
  const strHex = hex.slice(offset + 64, offset + 64 + len * 2)
  const dataUri = hexToUtf8(strHex)

  const base64 = dataUri.replace(/^data:application\/json;base64,/, '')
  const json   = JSON.parse(atob(base64)) as { image: string }
  const svgB64 = json.image.replace(/^data:image\/svg\+xml;base64,/, '')
  return atob(svgB64)
}

function decodeTokenURIAttrs(abiEncodedString: string): Record<string, string> {
  const hex = abiEncodedString.slice(2)
  const offset = parseInt(hex.slice(0, 64), 16) * 2
  const len    = parseInt(hex.slice(offset, offset + 64), 16)
  const strHex = hex.slice(offset + 64, offset + 64 + len * 2)
  const dataUri = hexToUtf8(strHex)

  const base64 = dataUri.replace(/^data:application\/json;base64,/, '')
  const json   = JSON.parse(atob(base64)) as { attributes: { trait_type: string; value: string }[] }
  const result: Record<string, string> = {}
  for (const attr of json.attributes ?? []) {
    result[attr.trait_type] = String(attr.value)
  }
  return result
}

/**
 * Decode getCheck(uint256) into the shape the permutation engine expects
 * (CheckStructJSON in backend/lib/engine.ts).
 *
 * This returned `{ _raw: hex }` until 2026-08-06, with a comment claiming the
 * backend would decode it later. Nothing ever did, so every token written here
 * landed in all_checks with no `stored` key — and the nightly permutations run
 * died on the first one it met, emptying the Explore feed.
 *
 * Every component of the returned tuple is a static type, so the encoding is
 * 30 flat 32-byte words with no head/tail offsets. Verified word-for-word
 * against viem's decodeFunctionResult on live tokens before shipping.
 *
 * seed is a uint256 and is serialized as a decimal string to match
 * checkStructToJSON, so it survives jsonb without precision loss.
 */
function decodeGetCheck(hexResult: string): Record<string, unknown> {
  const hex = hexResult.startsWith('0x') ? hexResult.slice(2) : hexResult

  const WORDS = 30
  if (hex.length < WORDS * 64) {
    // Loud rather than storing something the engine can't read. Callers run
    // this under Promise.allSettled, so one bad token can't stop the sync.
    throw new Error(`getCheck returned ${hex.length / 2} bytes, expected at least ${WORDS * 32}`)
  }

  const word = (i: number) => hex.slice(i * 64, i * 64 + 64)
  const num  = (i: number) => parseInt(word(i), 16)
  const flag = (i: number) => BigInt('0x' + word(i)) !== 0n

  let i = 0
  const composites: number[] = []
  for (let k = 0; k < 6; k++) composites.push(num(i++))
  const colorBands: number[] = []
  for (let k = 0; k < 5; k++) colorBands.push(num(i++))
  const gradients: number[] = []
  for (let k = 0; k < 5; k++) gradients.push(num(i++))

  const stored = {
    composites,
    colorBands,
    gradients,
    divisorIndex: num(i++),
    epoch:        num(i++),
    seed:         num(i++),
    day:          num(i++),
  }

  return {
    stored,
    isRevealed:    flag(i++),
    seed:          BigInt('0x' + word(i++)).toString(),
    checksCount:   num(i++),
    hasManyChecks: flag(i++),
    composite:     num(i++),
    isRoot:        flag(i++),
    colorBand:     num(i++),
    gradient:      num(i++),
    direction:     num(i++),
    speed:         num(i++),
  }
}

function hexToUtf8(hex: string): string {
  const bytes = new Uint8Array(hex.match(/.{2}/g)!.map(b => parseInt(b, 16)))
  return new TextDecoder().decode(bytes)
}

// ─── Alchemy signature verification ──────────────────────────────────────────

async function verifyAlchemySignature(
  body: string,
  signature: string,
  signingKey: string
): Promise<boolean> {
  try {
    const encoder = new TextEncoder()
    const key = await crypto.subtle.importKey(
      'raw',
      encoder.encode(signingKey),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    )
    const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(body))
    const computed = Array.from(new Uint8Array(sig))
      .map(b => b.toString(16).padStart(2, '0'))
      .join('')
    return timingSafeEqual(computed, signature)
  } catch {
    return false
  }
}

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder()
  const ab  = enc.encode(a)
  const bb  = enc.encode(b)
  if (ab.length !== bb.length) return false
  let diff = 0
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i]
  return diff === 0
}

// ─── sync_log helpers ─────────────────────────────────────────────────────────

async function startLog(supabase: ReturnType<typeof createClient>): Promise<number> {
  const { data } = await supabase
    .from('sync_log')
    .insert({ job: 'webhook', status: 'running' })
    .select('id')
    .single()
  return data?.id ?? 0
}

// Postgrest errors are plain objects, not Errors — String() would log "[object Object]"
function errMsg(err: unknown): string {
  if (err instanceof Error) return err.message
  try { return JSON.stringify(err) } catch { return String(err) }
}

async function finishLog(
  supabase: ReturnType<typeof createClient>,
  id: number,
  status: 'done' | 'error',
  tokensProcessed: number,
  errorMessage?: string
) {
  await supabase
    .from('sync_log')
    .update({ status, tokens_processed: tokensProcessed, error_message: errorMessage ?? null, finished_at: new Date().toISOString() })
    .eq('id', id)
}

// ─── Types ────────────────────────────────────────────────────────────────────

interface AlchemyWebhookPayload {
  event?: {
    activity?: AlchemyActivity[]
  }
}

interface AlchemyActivity {
  log?: {
    address: string
    topics: string[]
    data: string
    transactionHash: string
    blockNumber: string
  }
}
