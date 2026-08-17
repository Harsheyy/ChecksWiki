// supabase/functions/market-fulfillment/index.ts
//
// Turns 4 Checks token IDs into ready-to-send Seaport calldata for
// ChecksMarketMinter.mintRecipe.
//
// Why this has to be server-side: OpenSea's API key must never reach the
// browser (their docs are explicit), and it already exists here as the
// OPENSEA_API_KEY secret that sync-market-prices uses.
//
// Why an encoding step exists: the same-chain /listings/fulfillment_data
// endpoint returns a DECODED struct, not a hex calldata string —
// `transaction.input_data` is an object like { advancedOrder, ... }. Passing
// it through untouched would fail. We ABI-encode it against the Seaport ABI
// here, which is the step the contract's `bytes[] seaportCalls` expects.
//
// The `fulfiller` is pinned server-side to the minter contract. It is
// deliberately NOT caller-supplied: fulfillment data is generated FOR a
// specific fulfiller, and letting callers name one would turn this into a
// free OpenSea proxy running on our API key.
//
// Deploy: supabase functions deploy market-fulfillment

import { encodeFunctionData, parseAbi } from 'https://esm.sh/viem@2.21.55'

const CHECKS_CONTRACT = '0x036721e5a769cc48b3189efbb9cce4471e8a48b1'
const OPENSEA_API = 'https://api.opensea.io/api/v2'

// Called from the browser via supabase.functions.invoke(), which sends
// Authorization/Content-Type and therefore triggers a CORS preflight.
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

// Only the fulfillment entrypoints OpenSea actually returns for single
// listings. viem's parseAbi understands struct definitions, which keeps this
// readable next to the equivalent JSON blob.
const SEAPORT_ABI = parseAbi([
  'struct OfferItem { uint8 itemType; address token; uint256 identifierOrCriteria; uint256 startAmount; uint256 endAmount; }',
  'struct ConsiderationItem { uint8 itemType; address token; uint256 identifierOrCriteria; uint256 startAmount; uint256 endAmount; address recipient; }',
  'struct OrderParameters { address offerer; address zone; OfferItem[] offer; ConsiderationItem[] consideration; uint8 orderType; uint256 startTime; uint256 endTime; bytes32 zoneHash; uint256 salt; bytes32 conduitKey; uint256 totalOriginalConsiderationItems; }',
  'struct Order { OrderParameters parameters; bytes signature; }',
  'struct AdvancedOrder { OrderParameters parameters; uint120 numerator; uint120 denominator; bytes signature; bytes extraData; }',
  'struct CriteriaResolver { uint256 orderIndex; uint8 side; uint256 index; uint256 identifier; bytes32[] criteriaProof; }',
  'function fulfillOrder(Order order, bytes32 fulfillerConduitKey) payable returns (bool)',
  'function fulfillAdvancedOrder(AdvancedOrder advancedOrder, CriteriaResolver[] criteriaResolvers, bytes32 fulfillerConduitKey, address recipient) payable returns (bool)',
])

interface OpenSeaOrder {
  order_hash: string
  protocol_address: string
  current_price: string
  maker: { address: string }
  protocol_data?: { parameters?: { offer?: { identifierOrCriteria?: string }[] } }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

/** OpenSea returns a decoded struct; viem needs positional args. The ABI's
 *  own input names are the mapping — derive the order from them rather than
 *  hardcoding it, so a different fulfillment function still encodes. */
function positionalArgs(functionName: string, inputData: Record<string, unknown>): unknown[] {
  const abiItem = SEAPORT_ABI.find(
    (item) => item.type === 'function' && item.name === functionName,
  )
  if (!abiItem || abiItem.type !== 'function') {
    throw new Error(`unsupported fulfillment function: ${functionName}`)
  }
  return abiItem.inputs.map((input) => {
    if (!(input.name! in inputData)) {
      throw new Error(`fulfillment data missing "${input.name}" for ${functionName}`)
    }
    return inputData[input.name!]
  })
}

/** Cheapest live listing per token, in one call. */
async function fetchBestListings(tokenIds: string[], apiKey: string): Promise<Map<string, OpenSeaOrder>> {
  const params = new URLSearchParams({
    asset_contract_address: CHECKS_CONTRACT,
    order_by: 'eth_price',
    order_direction: 'asc',
    limit: '50',
  })
  for (const id of tokenIds) params.append('token_ids', id)

  const res = await fetch(`${OPENSEA_API}/orders/ethereum/seaport/listings?${params}`, {
    headers: { accept: 'application/json', 'x-api-key': apiKey },
  })
  if (!res.ok) {
    throw new Error(`opensea listings ${res.status}: ${await res.text()}`)
  }

  const { orders } = (await res.json()) as { orders: OpenSeaOrder[] }
  const best = new Map<string, OpenSeaOrder>()
  for (const order of orders ?? []) {
    const id = order.protocol_data?.parameters?.offer?.[0]?.identifierOrCriteria
    if (!id || !tokenIds.includes(id)) continue
    const existing = best.get(id)
    // Results are price-ascending, so the first hit per token is the cheapest.
    if (!existing) best.set(id, order)
  }
  return best
}

/** The decoded struct plus the ETH required, for one listing. */
async function fetchFulfillment(
  order: OpenSeaOrder,
  fulfiller: string,
  apiKey: string,
): Promise<{ call: `0x${string}`; value: bigint }> {
  const res = await fetch(`${OPENSEA_API}/listings/fulfillment_data`, {
    method: 'POST',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      'x-api-key': apiKey,
    },
    body: JSON.stringify({
      listing: {
        hash: order.order_hash,
        chain: 'ethereum',
        protocol_address: order.protocol_address,
      },
      fulfiller: { address: fulfiller },
    }),
  })
  if (!res.ok) {
    throw new Error(`opensea fulfillment_data ${res.status}: ${await res.text()}`)
  }

  const body = (await res.json()) as {
    fulfillment_data: {
      transaction: {
        function: string
        input_data: Record<string, unknown>
        value: number | string
        calldata_suffix?: string
      }
    }
  }
  const tx = body.fulfillment_data.transaction

  // `function` arrives as either a bare name or a full signature; the name is
  // everything before the first paren.
  const functionName = tx.function.split('(')[0]
  let call = encodeFunctionData({
    abi: SEAPORT_ABI,
    functionName: functionName as 'fulfillOrder' | 'fulfillAdvancedOrder',
    args: positionalArgs(functionName, tx.input_data) as never,
  })

  // Attribution bytes OpenSea asks integrators to append. Seaport ignores
  // trailing calldata, so this is additive.
  if (tx.calldata_suffix) {
    call = (call + tx.calldata_suffix.replace(/^0x/, '')) as `0x${string}`
  }

  return { call, value: BigInt(tx.value) }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405, headers: corsHeaders })
  }

  const apiKey = Deno.env.get('OPENSEA_API_KEY')
  if (!apiKey) return json({ error: 'opensea_key_missing' }, 500)

  // Set this after deploying the contract. Until then the function refuses
  // rather than generating data for the wrong fulfiller.
  const minter = Deno.env.get('CHECKS_MARKET_MINTER_ADDRESS')
  if (!minter) return json({ error: 'minter_address_unset' }, 503)

  try {
    const { tokenIds } = (await req.json()) as { tokenIds: unknown }

    if (!Array.isArray(tokenIds) || tokenIds.length !== 4) {
      return json({ error: 'expected_four_token_ids' }, 400)
    }
    const ids = tokenIds.map(String)
    if (!ids.every((id) => /^\d+$/.test(id))) {
      return json({ error: 'token_ids_must_be_numeric' }, 400)
    }
    if (new Set(ids).size !== 4) {
      return json({ error: 'token_ids_must_be_distinct' }, 400)
    }

    const best = await fetchBestListings(ids, apiKey)
    const missing = ids.filter((id) => !best.has(id))
    if (missing.length) {
      // The common real-world case: something sold or was delisted since the
      // hourly sync. Name the tokens so the UI can say which.
      return json({ error: 'not_listed', tokenIds: missing }, 409)
    }

    // One `seaport` address covers every call in a mintRecipe, so all four
    // listings must sit on the same protocol version.
    const protocols = new Set(ids.map((id) => best.get(id)!.protocol_address.toLowerCase()))
    if (protocols.size !== 1) {
      return json({ error: 'mixed_seaport_versions', protocols: [...protocols] }, 409)
    }

    const fulfillments = []
    for (const id of ids) {
      fulfillments.push(await fetchFulfillment(best.get(id)!, minter, apiKey))
    }

    const values = fulfillments.map((f) => f.value)
    return json({
      seaport: [...protocols][0],
      calls: fulfillments.map((f) => f.call),
      values: values.map(String),
      tokenCostWei: values.reduce((sum, v) => sum + v, 0n).toString(),
      tokenIds: ids,
    })
  } catch (err) {
    console.error('market-fulfillment failed:', err)
    return json({ error: 'fulfillment_failed', detail: String(err) }, 502)
  }
})
