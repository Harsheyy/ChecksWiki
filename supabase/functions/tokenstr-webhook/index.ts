/**
 * tokenstr-webhook — Supabase Edge Function
 *
 * Receives Alchemy "Address Activity" webhook payloads for the TokenStrategy wallet.
 * Tracks ERC-721 Checks tokens entering or leaving the wallet:
 *   - Token received → fetch from chain and upsert into all_checks
 *   - Token sent     → clear its vault flag and price, and drop its permutations
 *
 * Deploy: supabase functions deploy tokenstr-webhook
 *
 * Required secrets (set via: supabase secrets set KEY=value):
 *   SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY
 *   ALCHEMY_API_KEY
 *   TOKENSTR_WEBHOOK_SIGNING_KEY  (from Alchemy webhook settings)
 *
 * Alchemy setup: create an "Address Activity" webhook monitoring
 *   0x2090Dc81F42f6ddD8dEaCE0D3C3339017417b0Dc on Ethereum Mainnet,
 *   pointed at <supabase-url>/functions/v1/tokenstr-webhook
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const CHECKS_CONTRACT        = '0x036721e5a769cc48b3189efbb9cce4471e8a48b1'
const TOKENSTR_WALLET        = '0x2090dc81f42f6ddd8deace0d3c3339017417b0dc'
const TOKEN_STRATEGY_ADDRESS = '0x2090dc81f42f6ddd8deace0d3c3339017417b0dc'

// ERC-721 Transfer topic: keccak256("Transfer(address,address,uint256)")
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'

Deno.serve(async (req: Request) => {
  // Fail closed: without the signing key we cannot authenticate payloads,
  // so refuse everything rather than accepting unsigned requests.
  const signingKey = Deno.env.get('TOKENSTR_WEBHOOK_SIGNING_KEY')
  if (!signingKey) {
    console.error('TOKENSTR_WEBHOOK_SIGNING_KEY not set — rejecting request')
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
  let processed = 0

  try {
    const activities: AlchemyActivity[] = payload.event?.activity ?? []

    for (const activity of activities) {
      if (!activity.log) continue
      const log = activity.log

      // Only care about the Checks VV contract
      if (log.address.toLowerCase() !== CHECKS_CONTRACT) continue
      if (!log.topics[0] || log.topics[0].toLowerCase() !== TRANSFER_TOPIC) continue

      const from    = '0x' + log.topics[1].slice(26).toLowerCase()
      const to      = '0x' + log.topics[2].slice(26).toLowerCase()
      const tokenId = Number(BigInt(log.topics[3]))

      if (to === TOKENSTR_WALLET) {
        // Token arrived in our wallet — fetch from chain and upsert
        console.log(`Token ${tokenId} received by TokenStrategy wallet — upserting.`)
        await refetchAndUpsert(tokenId, alchemyKey, supabase)
        processed++
      } else if (from === TOKENSTR_WALLET) {
        // Token left our wallet. It still exists — someone bought it — so the
        // row stays and only stops being a vault token. Deleting it dates from
        // when this table held vault tokens and nothing else; now it holds
        // every check, and a deleted row takes the token out of search and out
        // of any curated output built on it until something re-adds it.
        console.log(`Token ${tokenId} left TokenStrategy wallet — unmarking.`)
        // Every permutation it appears in was priced and counted as a vault
        // token, so those rows are stale whichever feed they are in. The
        // nightly populate rebuilds them from the token's new state.
        await supabase
          .from('permutations')
          .delete()
          .or(`keeper_1_id.eq.${tokenId},burner_1_id.eq.${tokenId},keeper_2_id.eq.${tokenId},burner_2_id.eq.${tokenId}`)

        // The vault price went with the vault. sync-market-prices picks the
        // token up on its next run if the buyer lists it on OpenSea.
        const burned = to === ZERO_ADDRESS
        await supabase
          .from('all_checks')
          .update({
            is_tokenstr: false,
            owner: to,
            is_burned: burned,
            eth_price: null,
            is_listed: false,
            price_source: null,
            last_synced_at: new Date().toISOString(),
          })
          .eq('token_id', tokenId)

        processed++
      }
      // Transfers not involving our wallet are ignored
    }

    await finishLog(supabase, logId, 'done', processed)
    return new Response(JSON.stringify({ ok: true, processed }), {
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

// ─── Chain fetch ──────────────────────────────────────────────────────────────

async function fetchEthPrice(tokenId: number, alchemyKey: string): Promise<number | null> {
  const rpcUrl = `https://eth-mainnet.g.alchemy.com/v2/${alchemyKey}`
  const result = await ethCall(rpcUrl, TOKEN_STRATEGY_ADDRESS, nftForSaleCalldata(tokenId))
  if (!result) return null
  const price = decodeUint256Wei(result)
  // nftForSale returns 0 for tokens that aren't listed — treat as null
  return price === 0 ? null : price
}

async function refetchAndUpsert(
  tokenId: number,
  alchemyKey: string,
  supabase: ReturnType<typeof createClient>
) {
  const rpcUrl = `https://eth-mainnet.g.alchemy.com/v2/${alchemyKey}`

  const [uriResult, checkResult, ownerResult, ethPrice] = await Promise.all([
    ethCall(rpcUrl, CHECKS_CONTRACT, tokenURICalldata(tokenId)),
    ethCall(rpcUrl, CHECKS_CONTRACT, getCheckCalldata(tokenId)),
    ethCall(rpcUrl, CHECKS_CONTRACT, ownerOfCalldata(tokenId)),
    fetchEthPrice(tokenId, alchemyKey),
  ])

  if (!uriResult || !checkResult || !ownerResult) {
    console.warn(`Token ${tokenId}: one or more eth_calls returned null — skipping.`)
    return
  }

  const owner      = '0x' + ownerResult.slice(26)
  const isBurned   = owner.toLowerCase() === '0x0000000000000000000000000000000000000000'
  const svg        = decodeTokenURISVG(uriResult)
  const checkStruct = decodeGetCheck(checkResult)
  const attrs      = decodeTokenURIAttrs(uriResult)

  await supabase.from('all_checks').upsert({
    token_id:      tokenId,
    owner,
    is_burned:     isBurned,
    is_tokenstr:   true,
    price_source:  ethPrice !== null ? 'contract' : null,
    is_listed:     ethPrice !== null,
    checks_count:  Number(attrs['Checks'] ?? 0),
    color_band:    attrs['Color Band'] ?? null,
    gradient:      attrs['Gradient'] ?? null,
    speed:         attrs['Speed'] ?? null,
    shift:         attrs['Shift'] ?? null,
    svg,
    check_struct:  checkStruct,
    eth_price:     ethPrice,
    last_synced_at: new Date().toISOString(),
  }, { onConflict: 'token_id' })

  // Re-sync total_cost for all permutations involving this check
  await supabase.rpc('update_permutation_costs', { p_token_id: tokenId })
}

// ─── Raw eth_call helpers ─────────────────────────────────────────────────────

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

// nftForSale(uint256) selector = keccak256("nftForSale(uint256)")[0..4]
// Computed: 0x90ba7a32
function nftForSaleCalldata(tokenId: number): string {
  return '0x90ba7a32' + tokenId.toString(16).padStart(64, '0')
}

function decodeUint256Wei(hexResult: string): number {
  // hexResult is "0x" + 64 hex chars (32 bytes)
  const wei = BigInt(hexResult.slice(0, 66))
  // Convert wei to ETH float
  return Number(wei) / 1e18
}

function decodeTokenURISVG(abiEncodedString: string): string {
  const hex    = abiEncodedString.slice(2)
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
  const hex    = abiEncodedString.slice(2)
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
    .insert({ job: 'tokenstr-webhook', status: 'running' })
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
