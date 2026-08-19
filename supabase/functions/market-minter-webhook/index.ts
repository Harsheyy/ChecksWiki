// supabase/functions/market-minter-webhook/index.ts
//
// Records what wallets spend buying Checks to compose. Receives Alchemy
// "Address Activity" webhook payloads for ChecksMarketMinter and writes one
// row per RecipeMinted event via the log_recipe_mint RPC.
//
// Why the receipt is fetched instead of read straight off the payload: Address
// Activity reports value transfers, not arbitrary contract events, so the
// RecipeMinted log is not in the payload. What the payload does give is the
// transaction hash of something that touched the minter — enough to pull the
// receipt and decode the event properly. This is the same shape as
// credits-webhook, which likewise does one RPC read per activity.
//
// Reading the event rather than the incoming transfer matters for accuracy:
// msg.value is what the wallet offered, and Seaport can refund part of it
// mid-fill. The contract computes `tokenCost` as msg.value - serviceFee -
// refund and emits that, so the event is the only place the true spend exists.
//
// Deploy: supabase functions deploy market-minter-webhook
//
// Required secrets (set via: supabase secrets set KEY=value):
//   SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY
//   ALCHEMY_API_KEY                    (for eth_getTransactionReceipt)
//   MINTER_WEBHOOK_SIGNING_KEY         (from Alchemy webhook settings)
//   CHECKS_MARKET_MINTER_ADDRESS       (the deployed minter, lowercase)
//
// Alchemy setup: create an "Address Activity" webhook monitoring
//   CHECKS_MARKET_MINTER_ADDRESS on mainnet, pointed at
//   <supabase-url>/functions/v1/market-minter-webhook

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

// keccak256("RecipeMinted(address,uint256,uint256,uint256,uint256,uint256,uint256)")
const RECIPE_MINTED_TOPIC =
  '0xa28e874139e35bebe2d6e9563c4e58dacfb6bac1c49ba21b760207a2e7d18d0b'

// A recipe is always four Checks: two keepers and two burners.
const CHECKS_PER_RECIPE = 4

interface AlchemyActivity {
  hash?: string
  toAddress?: string
  fromAddress?: string
}

interface AlchemyWebhookPayload {
  event?: { activity?: AlchemyActivity[]; network?: string }
}

interface TxLog {
  address: string
  topics: string[]
  data: string
  logIndex: string
  blockNumber: string
}

Deno.serve(async (req: Request) => {
  // Fail closed: without the signing key we cannot authenticate payloads, so
  // refuse everything rather than accepting unsigned requests.
  const signingKey = Deno.env.get('MINTER_WEBHOOK_SIGNING_KEY')
  if (!signingKey) {
    console.error('MINTER_WEBHOOK_SIGNING_KEY not set — rejecting request')
    return new Response('Webhook signing key not configured', { status: 500 })
  }

  const minterAddress = Deno.env.get('CHECKS_MARKET_MINTER_ADDRESS')?.toLowerCase()
  if (!minterAddress) {
    console.error('CHECKS_MARKET_MINTER_ADDRESS not set — rejecting request')
    return new Response('Minter address not configured', { status: 500 })
  }

  const signature = req.headers.get('x-alchemy-signature')
  const body      = await req.text()
  if (!(await verifyAlchemySignature(body, signature ?? '', signingKey))) {
    return new Response('Unauthorized', { status: 401 })
  }

  return handlePayload(JSON.parse(body), minterAddress)
})

async function handlePayload(
  payload: AlchemyWebhookPayload,
  minterAddress: string,
): Promise<Response> {
  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  )
  const alchemyKey = Deno.env.get('ALCHEMY_API_KEY')!
  const rpcUrl     = `https://eth-mainnet.g.alchemy.com/v2/${alchemyKey}`

  const activities = payload.event?.activity ?? []

  // One transaction can produce several activities (the payment in, the refund
  // back out). Decoding it once per activity would do the same work repeatedly
  // and rely on the RPC's idempotency to save us, so collapse first.
  const txHashes = new Set<string>()
  for (const activity of activities) {
    if (!activity.hash) continue
    const touchesMinter =
      activity.toAddress?.toLowerCase() === minterAddress ||
      activity.fromAddress?.toLowerCase() === minterAddress
    if (!touchesMinter) continue
    txHashes.add(activity.hash)
  }

  let recorded = 0
  let repeats = 0

  for (const txHash of txHashes) {
    let logs: TxLog[]
    try {
      logs = await fetchReceiptLogs(rpcUrl, txHash)
    } catch (err) {
      // Report and move on. A receipt we cannot read is a row we do not write;
      // the next delivery of the same webhook will try again, and the RPC is
      // idempotent, so nothing is double counted by retrying.
      console.error(`Could not read receipt for ${txHash}:`, err)
      continue
    }

    for (const log of logs) {
      if (log.address.toLowerCase() !== minterAddress) continue
      if (log.topics[0]?.toLowerCase() !== RECIPE_MINTED_TOPIC) continue

      const mint = decodeRecipeMinted(log)
      if (!mint) {
        console.warn(`RecipeMinted log in ${txHash} did not decode — skipping`)
        continue
      }

      const { data, error } = await supabase.rpc('log_recipe_mint', {
        p_tx_hash:        txHash,
        p_log_index:      mint.logIndex,
        p_block_number:   mint.blockNumber,
        p_wallet_address: mint.minter,
        p_abcd_token_id:  mint.abcdTokenId,
        p_token_ids:      mint.tokenIds,
        p_token_cost_wei: mint.tokenCost,
        p_fee_wei:        mint.fee,
        p_checks_count:   CHECKS_PER_RECIPE,
      })

      if (error) {
        console.error(`log_recipe_mint failed for ${txHash}#${mint.logIndex}:`, error)
        continue
      }
      if (data === true) recorded++
      else repeats++
    }
  }

  return new Response(JSON.stringify({ ok: true, recorded, repeats }), {
    headers: { 'Content-Type': 'application/json' },
  })
}

// ─── Receipt read ───────────────────────────────────────────────────────────

async function fetchReceiptLogs(rpcUrl: string, txHash: string): Promise<TxLog[]> {
  const res = await fetch(rpcUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'eth_getTransactionReceipt',
      params: [txHash],
    }),
  })
  const json = await res.json()
  if (json.error) throw new Error(json.error.message ?? 'RPC error')
  // A receipt can legitimately be null for a transaction the node has not yet
  // mined into a block it will serve — treat it as nothing to record.
  return json.result?.logs ?? []
}

// ─── Event decode ───────────────────────────────────────────────────────────

/**
 * RecipeMinted(address indexed minter, uint256 indexed abcdTokenId,
 *              uint256 b1, uint256 k2, uint256 b2,
 *              uint256 tokenCost, uint256 fee)
 *
 * Two indexed params live in topics[1..2]; the five unindexed ones are packed
 * into `data` as 32-byte words in declaration order. All of them are read: the
 * three ids to record what was bought, the last two for what it cost. Words are
 * addressed positionally, so the declaration order above is load-bearing.
 */
function decodeRecipeMinted(log: TxLog): {
  minter: string
  abcdTokenId: string
  tokenIds: string[]
  tokenCost: string
  fee: string
  logIndex: number
  blockNumber: number
} | null {
  if (log.topics.length < 3) return null

  const data = log.data.startsWith('0x') ? log.data.slice(2) : log.data
  // b1, k2, b2, tokenCost, fee
  if (data.length < 5 * 64) return null

  const word = (i: number) => BigInt('0x' + data.slice(i * 64, (i + 1) * 64))

  const k1 = BigInt(log.topics[2]).toString()

  return {
    // An indexed address is right-aligned in its 32-byte topic.
    minter:      ('0x' + log.topics[1].slice(26)).toLowerCase(),
    abcdTokenId: k1,
    // The four Checks bought, in the order the contract names them. k1 is the
    // keeper, and compositing keeps the keeper's id, so it is both the id of the
    // resulting piece and one of the four that were purchased.
    tokenIds:    [k1, word(0).toString(), word(1).toString(), word(2).toString()],
    tokenCost:   word(3).toString(),
    fee:         word(4).toString(),
    logIndex:    Number(BigInt(log.logIndex)),
    blockNumber: Number(BigInt(log.blockNumber)),
  }
}

// ─── Alchemy signature ──────────────────────────────────────────────────────

async function verifyAlchemySignature(
  body: string,
  signature: string,
  signingKey: string,
): Promise<boolean> {
  try {
    const encoder = new TextEncoder()
    const key = await crypto.subtle.importKey(
      'raw',
      encoder.encode(signingKey),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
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
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}
