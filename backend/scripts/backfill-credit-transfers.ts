/**
 * backfill-credit-transfers.ts — recovers everything credited_transfers rows
 * were not storing before migration 074: the sender, the ETH paid, the USD it
 * was worth at the time, and the package that implies.
 *
 * Until 074, credited_transfers stored only tx_hash: enough to dedup a webhook
 * retry, not enough to say what anyone paid. The hash is still a handle on the
 * transaction, so all four are recoverable:
 *
 *   wallet_address, wei_amount  — read straight off the transaction.
 *   usd_value                   — the ETH/USD price is read from the SAME
 *                                 Chainlink feed credits-webhook uses, at the
 *                                 block the transfer landed in. This reproduces
 *                                 the number the webhook would have recorded,
 *                                 rather than pricing old ETH at today's rate.
 *   credits                     — matched against pricing_packages within the
 *                                 same 5% tolerance the webhook applies.
 *
 * Historical reads need an archive node. Alchemy serves mainnet archive data,
 * but if a call fails the row keeps its NULLs and is reported — a missing figure
 * is recoverable later, a wrong one silently poisons every total built on it.
 *
 * Idempotent: only fills columns that are still NULL. Safe to re-run.
 *
 * Usage:
 *   npx tsx scripts/backfill-credit-transfers.ts          # writes
 *   npx tsx scripts/backfill-credit-transfers.ts --dry-run # reports only
 *
 * Required env vars (same .env as backfill.ts):
 *   SUPABASE_URL, SUPABASE_SERVICE_KEY, ALCHEMY_API_KEY
 */

import { createPublicClient, http, formatEther } from 'viem'
import { mainnet } from 'viem/chains'
import { createClient } from '@supabase/supabase-js'

const SUPABASE_URL         = process.env.SUPABASE_URL!
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY!
const ALCHEMY_KEY          = process.env.ALCHEMY_API_KEY!
const DRY_RUN              = process.argv.includes('--dry-run')

// Same feed and calldata as credits-webhook: AggregatorV3Interface
// latestRoundData(), whose `answer` is USD with 8 decimals.
const ETH_USD_FEED = '0x5f4eC3Df9cbd43714FE2740f5E3616155c5b8419' as const
const LATEST_ROUND_DATA = '0xfeaf968c' as const
const PRICE_FEED_DECIMALS = 8n

// Same tolerance credits-webhook matches packages with.
const PACKAGE_MATCH_TOLERANCE = 0.05

if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY || !ALCHEMY_KEY) {
  console.error('Missing env vars.')
  process.exit(1)
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)

const viemClient = createPublicClient({
  chain: mainnet,
  transport: http(`https://eth-mainnet.g.alchemy.com/v2/${ALCHEMY_KEY}`),
})

interface Row {
  tx_hash: string
  wallet_address: string | null
  wei_amount: string | null
  usd_value: string | null
  credits: string | null
}

async function main() {
  const { data: rows, error } = await supabase
    .from('credited_transfers')
    .select('tx_hash, wallet_address, wei_amount, usd_value, credits')
    .or('wallet_address.is.null,usd_value.is.null,credits.is.null')
    .order('created_at', { ascending: true })

  if (error) {
    console.error('Failed to read credited_transfers:', error.message)
    process.exit(1)
  }
  if (!rows?.length) {
    console.log('Nothing to backfill — every transfer is complete.')
    return
  }

  const { data: packages, error: pkgError } = await supabase
    .from('pricing_packages')
    .select('usd_amount, credits')
  if (pkgError || !packages?.length) {
    console.error('Failed to load pricing_packages:', pkgError?.message)
    process.exit(1)
  }

  console.log(`${rows.length} transfer(s) incomplete.${DRY_RUN ? ' (dry run)' : ''}`)

  let filled = 0
  let unresolved = 0

  for (const row of rows as Row[]) {
    let tx
    try {
      tx = await viemClient.getTransaction({ hash: row.tx_hash as `0x${string}` })
    } catch {
      // A hash the node cannot find is not an error to abort on: it may be from
      // a different network (the webhook handles mainnet and Sepolia) or pruned.
      // Report it and leave the row alone — a NULL the view skips is better than
      // a wrong number it sums.
      console.warn(`  ${row.tx_hash.slice(0, 12)}… not on mainnet, left as-is`)
      unresolved++
      continue
    }

    const update: Record<string, string | number> = {}
    if (row.wallet_address === null) update.wallet_address = tx.from.toLowerCase()
    if (row.wei_amount === null) update.wei_amount = tx.value.toString()

    // Price and package, read at the block the payment landed in.
    if (row.usd_value === null || row.credits === null) {
      const price = await fetchEthUsdPriceAt(tx.blockNumber)
      if (price === null) {
        console.warn(`  ${row.tx_hash.slice(0, 12)}… no price at block ${tx.blockNumber}`)
      } else {
        const usd = Number(formatEther(tx.value)) * price
        if (row.usd_value === null) update.usd_value = usd

        if (row.credits === null) {
          const matched = packages.find(
            p => Math.abs(usd - Number(p.usd_amount)) / Number(p.usd_amount) <= PACKAGE_MATCH_TOLERANCE,
          )
          // No match means the webhook would not have credited it either. Leave
          // credits NULL rather than inventing a tier for it.
          if (matched) update.credits = Number(matched.credits)
          else console.warn(`  ${row.tx_hash.slice(0, 12)}… $${usd.toFixed(2)} matches no package`)
        }
      }
    }

    if (Object.keys(update).length === 0) {
      unresolved++
      continue
    }

    console.log(
      `  ${row.tx_hash.slice(0, 12)}… ${formatEther(tx.value)} ETH` +
      (update.usd_value !== undefined ? `  $${Number(update.usd_value).toFixed(2)}` : '') +
      (update.credits !== undefined ? `  ${update.credits} credits` : ''),
    )

    if (!DRY_RUN) {
      const { error: updateError } = await supabase
        .from('credited_transfers')
        .update(update)
        .eq('tx_hash', row.tx_hash)

      if (updateError) {
        console.error(`  failed to update ${row.tx_hash}: ${updateError.message}`)
        continue
      }
    }
    filled++
  }

  console.log(`\n${DRY_RUN ? 'Would fill' : 'Filled'} ${filled} row(s).`)
  if (unresolved) console.log(`${unresolved} row(s) could not be resolved and were left as-is.`)
}

/** Chainlink ETH/USD at a specific block — what the webhook would have read. */
async function fetchEthUsdPriceAt(blockNumber: bigint): Promise<number | null> {
  try {
    const { data } = await viemClient.call({
      to: ETH_USD_FEED,
      data: LATEST_ROUND_DATA,
      blockNumber,
    })
    if (!data || data === '0x') return null
    // latestRoundData returns 5 words; `answer` is the second (int256).
    const answer = BigInt('0x' + data.slice(2).slice(64, 128))
    if (answer <= 0n) return null
    return Number(answer) / Number(10n ** PRICE_FEED_DECIMALS)
  } catch {
    return null
  }
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
