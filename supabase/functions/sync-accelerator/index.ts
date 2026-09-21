/**
 * sync-accelerator — Supabase Edge Function
 *
 * Hourly at :35, five minutes after sync-checkmath at :30, so the goal it
 * samples is the freshest one.
 *
 * ── Why this exists ─────────────────────────────────────────────────────────
 *
 * The chain is the source of truth and this is a cache. Claims and payouts
 * never depend on it. Its reason to exist is three columns the chain cannot
 * supply: the funding target is `checkmath quote x (1 + buffer)` and the quote
 * moves hourly, so a pool can activate against a 9 ETH target, watch listings
 * get sniped until the target is 12, and expire having raised 8. Reported as
 * "raised 8 of 12" that reads as a pool nobody wanted. It was at 89% of its
 * goal at one point and lost to the market.
 *
 * `goal_at_activation_wei`, `goal_at_close_wei` and `peak_funding_bps` exist
 * only because they were sampled while the pool was live. Nothing here can be
 * backfilled, which is why this runs before the first deposit ever lands.
 *
 * ── Reads state, never logs ─────────────────────────────────────────────────
 *
 * Alchemy caps `getLogs` at a 10-block range, which cannot reconstruct a
 * 72-hour window. Every read here is contract state, batched through multicall
 * so a pool's whole history costs a handful of RPC round-trips rather than one
 * per pool per holder.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { createPublicClient, http, parseAbi } from 'https://esm.sh/viem@2.21.55'
import { mainnet } from 'https://esm.sh/viem@2.21.55/chains'

const ACCELERATOR = Deno.env.get('ACCELERATOR_ADDRESS') as `0x${string}` | undefined
const ALCHEMY_API_KEY = Deno.env.get('ALCHEMY_API_KEY')

/**
 * Named components, so the tuple comes back as an object. Positional
 * destructuring of a ten-field struct is one reordering away from writing
 * `ethSpentWei` into `blkchkMinted` and nobody noticing.
 */
const abi = parseAbi([
  'function currentPoolId() view returns (uint256)',
  'function getPool(uint256 poolId) view returns ((uint8 state, uint64 activatedAt, uint64 closedAt, uint256 totalDepositedWei, uint256 ethSpentWei, uint256 executorRefundWei, uint256 blkchkMinted, uint256 feeUnits, uint256 distributableUnits, uint256 finalTokenId) pool)',
  'function holders(uint256 poolId) view returns (address[])',
  'function depositedWei(uint256 poolId, address who) view returns (uint256)',
  'function claimed(uint256 poolId, address who) view returns (bool)',
])

/** Index matches the contract's State enum exactly. One vocabulary, no mapping. */
const STATUS = ['Inactive', 'Active', 'Distributed', 'Refunding'] as const

/** Buffers over the quote, by route. Mirrors apps/accelerator/src/data/constants.ts. */
const BUFFER_BPS_COMPOSITE = 1000n
const BUFFER_BPS_SINGLE = 300n

/**
 * Built through factories so `typeof` yields the inferred client types.
 * `ReturnType<typeof createClient>` resolves to the default generic
 * instantiation instead, which does not match what `createClient(url, key)`
 * actually returns and makes every helper parameter reject its argument.
 */
function makeDb() {
  return createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  )
}
function makeRpc(key: string) {
  return createPublicClient({
    chain: mainnet,
    transport: http(`https://eth-mainnet.g.alchemy.com/v2/${key}`),
  })
}
type Db = ReturnType<typeof makeDb>
type Rpc = ReturnType<typeof makeRpc>

/** The one snapshot row the goal is computed from. */
interface SnapshotRow {
  cheapest_single_price: number | null
  optimal_combination_no_editions_cost: number | null
}

interface PoolTuple {
  state: number
  activatedAt: bigint
  closedAt: bigint
  totalDepositedWei: bigint
  ethSpentWei: bigint
  executorRefundWei: bigint
  blkchkMinted: bigint
  feeUnits: bigint
  distributableUnits: bigint
  finalTokenId: bigint
}

interface PriorRow {
  pool_id: number
  status: string
  goal_at_activation_wei: string | null
  peak_funding_bps: number
}

Deno.serve(async () => {
  if (!ACCELERATOR) return json({ error: 'accelerator_address_unset' }, 503)
  if (!ALCHEMY_API_KEY) return json({ error: 'alchemy_key_unset' }, 503)

  const db = makeDb()
  const rpc = makeRpc(ALCHEMY_API_KEY)
  const base = { address: ACCELERATOR, abi } as const

  const goalWei = await liveGoalWei(db)

  // Every read below is `allowFailure: false`, so a wrong address, a reverted
  // call or a dead RPC throws rather than writing half a picture. Caught here
  // so an hourly cron reports why it did nothing instead of a stack trace.
  let currentPoolId: bigint
  let pools: readonly PoolTuple[]
  let ids: bigint[]
  try {
    currentPoolId = await rpc.readContract({ ...base, functionName: 'currentPoolId' })

    ids = []
    for (let id = 0n; id <= currentPoolId; id++) ids.push(id)

    pools = await rpc.multicall({
      contracts: ids.map(id => ({ ...base, functionName: 'getPool' as const, args: [id] })),
      allowFailure: false,
    })
  } catch (e) {
    return json({ error: 'chain_read_failed', detail: String(e) }, 502)
  }

  const { data: priorRows } = await db
    .from('accelerator_pools')
    .select('pool_id, status, goal_at_activation_wei, peak_funding_bps')
  const prior = new Map<number, PriorRow>(
    (priorRows ?? []).map((r: PriorRow) => [Number(r.pool_id), r]),
  )

  let indexed = 0
  const touched: bigint[] = []

  for (let i = 0; i < ids.length; i++) {
    const id = ids[i]
    const p = pools[i]

    // A pool is indexed from its first deposit, not from creation. An Inactive
    // pool has no goal to sample and nothing to say.
    if (p.state === 0) continue

    const before = prior.get(Number(id))
    const status = STATUS[p.state]

    // Running max. The peak is usually in the past, and recomputing it from
    // current values would erase exactly what the column records.
    const liveBps =
      goalWei !== null && goalWei > 0n
        ? Number((p.totalDepositedWei * 10_000n) / goalWei)
        : 0
    const peak = Math.max(before?.peak_funding_bps ?? 0, liveBps)

    // The run that first sees a pool closed is the one that can still read
    // today's goal. After this, the target it was chasing is unknowable.
    const justClosed = status !== 'Active' && before?.status !== status

    const row: Record<string, unknown> = {
      pool_id: Number(id),
      status,
      activated_at: p.activatedAt === 0n ? null : isoFromUnix(p.activatedAt),
      closed_at: p.closedAt === 0n ? null : isoFromUnix(p.closedAt),
      // Written once, on the run that first sees the pool active. Never
      // restated: the goal at activation is a fact about a moment.
      goal_at_activation_wei: before?.goal_at_activation_wei ?? goalWei?.toString() ?? null,
      raised_wei: p.totalDepositedWei.toString(),
      peak_funding_bps: peak,
      eth_spent_wei: p.ethSpentWei.toString(),
      blkchk_minted: p.blkchkMinted.toString(),
      fee_units: p.feeUnits.toString(),
      final_token_id: p.finalTokenId === 0n ? null : Number(p.finalTokenId),
      refund_reason: status === 'Refunding' ? 'window-expired' : null,
      updated_at: new Date().toISOString(),
    }
    // Omitted rather than nulled on every other run: an upsert only writes the
    // keys it is given, so leaving this out preserves what was captured.
    if (justClosed && goalWei !== null) row.goal_at_close_wei = goalWei.toString()

    const { error } = await db.from('accelerator_pools').upsert(row)
    if (error) return json({ error: 'pool_upsert_failed', poolId: Number(id), detail: error.message }, 500)

    touched.push(id)
    indexed++
  }

  let holderCount: number
  try {
    holderCount = await syncHolders(db, rpc, base, touched)
  } catch (e) {
    // The pools are already written and correct; only the ledger is missing.
    return json({ ok: true, currentPoolId: Number(currentPoolId), indexed, holders: 'failed', detail: String(e) }, 207)
  }

  return json({
    ok: true,
    currentPoolId: Number(currentPoolId),
    indexed,
    holders: holderCount,
    goalWei: goalWei?.toString() ?? null,
  })
})

/**
 * The live funding target, computed the way the app computes it.
 *
 * `cheapestPlan` picks the route by comparing the raw quotes, then applies
 * that route's buffer — 10% for a composite ladder, 3% for a single purchase.
 * Using one buffer for both would record the wrong goal every time buying a
 * single beats building one, and the goal is the whole reason this table
 * exists.
 */
async function liveGoalWei(db: Db): Promise<bigint | null> {
  const { data } = await db
    .from('checkmath_snapshots')
    .select('cheapest_single_price, optimal_combination_no_editions_cost')
    .order('computed_at', { ascending: false })
    .limit(1)
    .maybeSingle<SnapshotRow>()

  if (!data) return null

  const single = toWei(data.cheapest_single_price)
  const composite = toWei(data.optimal_combination_no_editions_cost)

  if (single === null && composite === null) return null

  const buildWins = composite !== null && (single === null || composite < single)
  const quote = buildWins ? composite! : single!
  const buffer = buildWins ? BUFFER_BPS_COMPOSITE : BUFFER_BPS_SINGLE

  return (quote * (10_000n + buffer)) / 10_000n
}

/** Positions per pool, batched. Mirrored from chain state, never authoritative. */
async function syncHolders(
  db: Db,
  rpc: Rpc,
  base: { address: `0x${string}`; abi: typeof abi },
  ids: bigint[],
): Promise<number> {
  if (ids.length === 0) return 0

  const lists = await rpc.multicall({
    contracts: ids.map(id => ({ ...base, functionName: 'holders' as const, args: [id] })),
    allowFailure: false,
  })

  const pairs: Array<{ id: bigint; address: `0x${string}` }> = []
  lists.forEach((list, i) => {
    for (const address of list) pairs.push({ id: ids[i], address })
  })
  if (pairs.length === 0) return 0

  const [deposits, claims] = await Promise.all([
    rpc.multicall({
      contracts: pairs.map(p => ({
        ...base, functionName: 'depositedWei' as const, args: [p.id, p.address],
      })),
      allowFailure: false,
    }),
    rpc.multicall({
      contracts: pairs.map(p => ({
        ...base, functionName: 'claimed' as const, args: [p.id, p.address],
      })),
      allowFailure: false,
    }),
  ])

  await db.from('accelerator_pool_holders').upsert(
    pairs.map((p, i) => ({
      pool_id: Number(p.id),
      address: p.address.toLowerCase(),
      deposited_wei: deposits[i].toString(),
      claimed: claims[i],
    })),
  )

  for (let i = 0; i < ids.length; i++) {
    await db.from('accelerator_pools')
      .update({ holder_count: lists[i].length })
      .eq('pool_id', Number(ids[i]))
  }

  return pairs.length
}

/**
 * ETH to wei, via gwei. Identical to `toWei` in
 * apps/accelerator/src/data/useChecksData.ts, deliberately.
 *
 * This quantises to 1 gwei on purpose. `BigInt(Math.round(eth * 1e18))` is
 * finer — past Number.MAX_SAFE_INTEGER the double's ULP at ~16 ETH is 2048 wei
 * — but it carries the float's artifacts into the value: 1.333333333333333 ETH
 * becomes …333332992 and 9.87654321098765 becomes …987651072. Rounding at gwei
 * first gives a clean number instead.
 *
 * The reason it must match the frontend is not precision, it is agreement: the
 * goal written here is the number the page showed a depositor. Two conversions
 * would put a goal in the database that nobody was ever quoted.
 */
function toWei(eth: number | null | undefined): bigint | null {
  if (eth === null || eth === undefined) return null
  return BigInt(Math.round(eth * 1e9)) * 1_000_000_000n
}

function isoFromUnix(seconds: bigint): string {
  return new Date(Number(seconds) * 1000).toISOString()
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}
