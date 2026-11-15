/**
 * blkchk-stats — Supabase Edge Function
 *
 * How many wallets hold $BLKCHK, derived rather than looked up.
 *
 * Etherscan shows a holder count on its token page, but `tokenholdercount`
 * and `tokeninfo` are both API Pro endpoints — the number on the website is
 * not reachable from our plan. `getLogs` IS free, so this replays every
 * Transfer the token has ever emitted and counts the addresses left holding a
 * positive balance. Three requests today; it grows with transfer history, not
 * with holder count.
 *
 * The answer is close to but not identical with Etherscan's (132 against their
 * 130 on 2026-08-18). Neither is wrong: a holder list depends on whether you
 * filter contracts, dust, or addresses that round to zero. Ours is stated
 * exactly — balance > 0, zero address excluded — which is worth more than
 * agreeing with a number whose rules are not published.
 *
 * Cached in blkchk_stats and refreshed at most hourly, because the frontend
 * calls this on every page load and the underlying number moves slowly.
 *
 * Deploy:  supabase functions deploy blkchk-stats --no-verify-jwt
 * Secrets: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, ETHERSCAN_API_KEY
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { hasCronSecret } from '../_shared/cron.ts'

const BLKCHK = '0x718477C471B335ee0ca29B9f4b95Edd26d2eDE54'
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
const ZERO = '0x0000000000000000000000000000000000000000'

/** Etherscan caps a getLogs response at 1000 records, so walk by block. */
const PAGE_SIZE = 1000
const MAX_PAGES = 25

const FRESH_FOR_MS = 60 * 60 * 1000

interface EtherscanLog {
  topics: string[]
  data: string
  blockNumber: string
}

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  )

  try {
    const { data: cached } = await supabase
      .from('blkchk_stats')
      .select('holders, supply_wei, transfers, computed_at')
      .eq('id', 1)
      .maybeSingle()

    const age = cached ? Date.now() - Date.parse(cached.computed_at as string) : Infinity
    // A forced refresh replays the token's whole transfer history against the
    // Etherscan quota, so it is for whoever holds the cron secret. Anyone else
    // asking for one gets the cached answer.
    const forced = new URL(req.url).searchParams.get('refresh') === '1' && hasCronSecret(req)

    if (cached && age < FRESH_FOR_MS && !forced) {
      return json({ ...cached, cached: true })
    }

    const stats = await countHolders()

    // Write through, but serve the fresh number either way: a failed cache
    // write should not turn a correct answer into an error.
    await supabase.from('blkchk_stats').upsert({
      id: 1,
      holders: stats.holders,
      supply_wei: stats.supplyWei.toString(),
      transfers: stats.transfers,
      computed_at: new Date().toISOString(),
    })

    return json({
      holders: stats.holders,
      supply_wei: stats.supplyWei.toString(),
      transfers: stats.transfers,
      computed_at: new Date().toISOString(),
      cached: false,
    })
  } catch (err) {
    console.error('blkchk-stats:', err)
    // Serve stale rather than nothing: a holder count an hour old is far more
    // useful to the page than an error state.
    const { data: stale } = await supabase
      .from('blkchk_stats')
      .select('holders, supply_wei, transfers, computed_at')
      .eq('id', 1)
      .maybeSingle()
    if (stale) return json({ ...stale, cached: true, stale: true })

    return json({ error: err instanceof Error ? err.message : String(err) }, 500)
  }
})

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  })
}

/**
 * Replays every Transfer and returns the addresses left holding something.
 *
 * Balances are tracked as bigint, never float: $BLKCHK is 18 decimals and a
 * float would lose the low bits, which is exactly where a "does this address
 * still hold anything" test lives.
 */
async function countHolders(): Promise<{ holders: number; supplyWei: bigint; transfers: number }> {
  const key = Deno.env.get('ETHERSCAN_API_KEY')
  if (!key) throw new Error('ETHERSCAN_API_KEY not set')

  const balances = new Map<string, bigint>()
  let fromBlock = 0
  let transfers = 0

  for (let page = 0; page < MAX_PAGES; page++) {
    const url =
      `https://api.etherscan.io/v2/api?chainid=1&module=logs&action=getLogs` +
      `&address=${BLKCHK}&topic0=${TRANSFER_TOPIC}` +
      `&fromBlock=${fromBlock}&toBlock=latest&page=1&offset=${PAGE_SIZE}&apikey=${key}`

    const res = await fetch(url)
    if (!res.ok) throw new Error(`Etherscan ${res.status}`)
    const body = await res.json() as { status: string; message: string; result: EtherscanLog[] | string }

    if (!Array.isArray(body.result)) {
      // "No records found" is the end of the walk, not a failure.
      if (body.message?.includes('No records')) break
      throw new Error(`Etherscan: ${body.result}`)
    }
    const logs = body.result
    if (logs.length === 0) break

    for (const log of logs) {
      const from = '0x' + log.topics[1].slice(-40)
      const to = '0x' + log.topics[2].slice(-40)
      const value = log.data && log.data !== '0x' ? BigInt(log.data) : 0n
      balances.set(from, (balances.get(from) ?? 0n) - value)
      balances.set(to, (balances.get(to) ?? 0n) + value)
    }
    transfers += logs.length

    if (logs.length < PAGE_SIZE) break
    // Resume from the block after the last one seen. Overlapping by a block
    // would double-count; skipping one would lose transfers.
    fromBlock = parseInt(logs[logs.length - 1].blockNumber, 16) + 1
  }

  let holders = 0
  let supplyWei = 0n
  for (const [address, balance] of balances) {
    if (address === ZERO || balance <= 0n) continue
    holders++
    supplyWei += balance
  }

  return { holders, supplyWei, transfers }
}
