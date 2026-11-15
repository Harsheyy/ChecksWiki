/**
 * sweep-accelerator — Supabase Edge Function
 *
 * Every five minutes: if the current pool has reached its funding target, buy
 * the plan and settle it.
 *
 * ── Why a bot exists at all ─────────────────────────────────────────────────
 *
 * `execute` cannot be triggered on-chain by the deposit that crosses the
 * funding line, because it needs Seaport fulfilment calldata and OpenSea mints
 * that off-chain, for a named fulfiller. A contract cannot construct an order
 * it was never given. So something off-chain has to press the button.
 *
 * ── What this is NOT ────────────────────────────────────────────────────────
 *
 * It is not an operator, and the contract does not know it exists. `execute`
 * stays permissionless: if this key is lost, this function is down, or nobody
 * runs it any more, any depositor can still sweep their own pool and any
 * stranger can still expire it. This removes the failure where a funded pool
 * sits unswept because nobody happened to be watching. It does not become a
 * dependency, and it must never be allowed to become one.
 *
 * ── It never sends blind ────────────────────────────────────────────────────
 *
 * Every run simulates `execute` first and sends only if the simulation passes.
 * A listing that sold between the quote and the sweep costs nothing but a
 * failed simulation, and the next run rebuilds the plan against fresh listings.
 * That is the ordinary case rather than an error: the pool's intent is public
 * and its listings can be sniped.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { createPublicClient, createWalletClient, http } from 'https://esm.sh/viem@2.21.55'
import { rejectUnlessCron } from '../_shared/cron.ts'
import { privateKeyToAccount } from 'https://esm.sh/viem@2.21.55/accounts'
import { mainnet } from 'https://esm.sh/viem@2.21.55/chains'
import {
  acceleratorAbi,
  json,
  planFromSnapshot,
  STATUS,
  estimateSweepGas,
  EXPIRE_GAS,
  TOKEN_STRATEGY,
  tokenStrategyAbi,
  type Snapshot,
} from '../_shared/accelerator.ts'

const ACCELERATOR = Deno.env.get('ACCELERATOR_ADDRESS') as `0x${string}` | undefined
const ALCHEMY_API_KEY = Deno.env.get('ALCHEMY_API_KEY')
const BOT_KEY = Deno.env.get('SWEEP_BOT_PRIVATE_KEY') as `0x${string}` | undefined
const RPC_OVERRIDE = Deno.env.get('SWEEP_RPC_URL')

/**
 * Refuse to sweep above this basefee.
 *
 * The pool reimburses gas but caps the refund, so above some price the sender
 * is out of pocket and the sweep is a donation. Better to wait: the window is
 * 72 hours and gas regimes rarely last that long. If one does, the pool expires
 * and refunds everyone, which is the designed outcome rather than a failure.
 */
const MAX_BASEFEE_GWEI = BigInt(Deno.env.get('SWEEP_MAX_BASEFEE_GWEI') ?? '50')

/**
 * Inside this many hours of the window closing, sweep regardless of gas.
 *
 * Refusing to sweep at a loss is right with sixty hours left and wrong with
 * thirty minutes left: the alternative is not "sweep later", it is a funded
 * pool expiring and refunding everyone. The operator eats the difference.
 *
 * This lives here rather than in the contract on purpose. The contract cannot
 * know a pool is funded — the quote is off-chain and it never learns it — so
 * anything that stops the clock on-chain would be an oracle, and an oracle that
 * can stop expiry can freeze other people's ETH indefinitely.
 */
const DEADLINE_HOURS = BigInt(Deno.env.get('SWEEP_DEADLINE_HOURS') ?? '6')

/** Headroom over the estimate, for a basefee that rises before inclusion. */
const GAS_SAFETY_BPS = 12_000n // 1.2x

Deno.serve(async (req: Request) => {
  const rejected = rejectUnlessCron(req)
  if (rejected) return rejected

  if (!ACCELERATOR) return json({ skipped: 'accelerator_address_unset' }, 503)
  if (!ALCHEMY_API_KEY) return json({ skipped: 'alchemy_key_unset' }, 503)
  if (!BOT_KEY) return json({ skipped: 'sweep_bot_key_unset' }, 503)

  const rpcUrl = RPC_OVERRIDE || `https://eth-mainnet.g.alchemy.com/v2/${ALCHEMY_API_KEY}`
  const transport = http(rpcUrl)
  const rpc = createPublicClient({ chain: mainnet, transport })
  const account = privateKeyToAccount(BOT_KEY)
  const wallet = createWalletClient({ account, chain: mainnet, transport })
  const base = { address: ACCELERATOR, abi: acceleratorAbi } as const

  const db = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  )

  try {
    // ── Is there anything to do? ────────────────────────────────────────────
    const poolId = await rpc.readContract({ ...base, functionName: 'currentPoolId' })
    const pool = await rpc.readContract({ ...base, functionName: 'getPool', args: [poolId] })

    if (STATUS[pool.state] !== 'Active') {
      return json({ skipped: 'no_active_pool', poolId, state: STATUS[pool.state] })
    }

    const block = await rpc.getBlock()

    // ── A dead pool blocks everyone's money until someone expires it ────────
    //
    // `claim` requires the pool to be Distributed or Refunding, so while a pool
    // sits Active with its window elapsed, NOT ONE depositor can withdraw
    // anything. Until `expire` lands their ETH is simply stuck, and the first
    // depositor who notices pays the gas to unblock everybody else.
    //
    // An earlier version of this function skipped expiring, on the grounds that
    // a bot racing to expire pools it failed to sweep looked bad for no
    // benefit. The benefit is the difference between locked funds and unlocked
    // funds, which is not nothing — so it expires them.
    if (pool.activatedAt !== 0n && block.timestamp > pool.activatedAt + 259_200n) {
      const basefeeNow = block.baseFeePerGas ?? 0n
      const needed = (EXPIRE_GAS * (basefeeNow + 2_000_000_000n) * GAS_SAFETY_BPS) / 10_000n
      const balance = await rpc.getBalance({ address: account.address })
      if (balance < needed) {
        return json({ skipped: 'underfunded_for_expire', poolId, neededWei: needed, balanceWei: balance })
      }

      try {
        // Simulated first, like the sweep. The likely reason this reverts is
        // that someone else expired it between our read and our send, which is
        // a fine outcome and not an error.
        await rpc.simulateContract({ ...base, functionName: 'expire', account })
      } catch (e) {
        return json({ skipped: 'expire_unavailable', poolId, detail: String(e).slice(0, 300) })
      }

      const hash = await wallet.writeContract({ ...base, functionName: 'expire' })
      const receipt = await rpc.waitForTransactionReceipt({ hash })
      return json({
        expired: receipt.status === 'success',
        poolId,
        hash,
        gasUsed: receipt.gasUsed,
        note: 'depositors can now claim; each must claim their own position',
      })
    }

    // ── Has it reached its target? ──────────────────────────────────────────
    const { data: snap } = await db
      .from('checkmath_snapshots')
      .select(
        'cheapest_single_price, cheapest_single_token_id, optimal_combination_no_editions_cost, optimal_combination_no_editions',
      )
      .order('computed_at', { ascending: false })
      .limit(1)
      .maybeSingle<Snapshot>()

    const plan = planFromSnapshot(snap ?? null)
    if (!plan) return json({ skipped: 'no_plan', poolId })

    if (pool.totalDepositedWei < plan.goalWei) {
      return json({
        skipped: 'under_target',
        poolId,
        raisedWei: pool.totalDepositedWei,
        goalWei: plan.goalWei,
      })
    }

    // ── Is it worth sweeping at today's gas? ────────────────────────────────
    const basefee = block.baseFeePerGas ?? 0n
    const closesAt = pool.activatedAt + 259_200n
    const secondsLeft = closesAt > block.timestamp ? closesAt - block.timestamp : 0n
    const nearDeadline = secondsLeft < DEADLINE_HOURS * 3600n

    if (basefee > MAX_BASEFEE_GWEI * 1_000_000_000n && !nearDeadline) {
      return json({
        skipped: 'gas_too_high',
        poolId,
        basefeeGwei: Number(basefee / 1_000_000_000n),
        maxGwei: Number(MAX_BASEFEE_GWEI),
        hoursLeft: Number(secondsLeft / 3600n),
      })
    }

    // ── Split the plan by venue ─────────────────────────────────────────────
    // The vault is asked directly rather than trusting a stored flag: a
    // non-zero nftForSale is what makes a token buyable there, and it is the
    // same value the contract will be handed.
    const prices = await rpc.multicall({
      contracts: plan.tokenIds.map((id) => ({
        address: TOKEN_STRATEGY,
        abi: tokenStrategyAbi,
        functionName: 'nftForSale' as const,
        args: [BigInt(id)],
      })),
      allowFailure: false,
    })

    const tokenWorksIds: bigint[] = []
    const tokenWorksPrices: bigint[] = []
    const openSeaIds: number[] = []
    plan.tokenIds.forEach((id, i) => {
      if (prices[i] > 0n) {
        tokenWorksIds.push(BigInt(id))
        tokenWorksPrices.push(prices[i])
      } else {
        openSeaIds.push(id)
      }
    })

    let calls: `0x${string}`[] = []
    let values: bigint[] = []
    if (openSeaIds.length > 0) {
      const res = await db.functions.invoke('market-fulfillment', {
        body: { tokenIds: openSeaIds.map(String), fulfiller: ACCELERATOR },
      })
      // supabase-js leaves data null on a non-2xx, so the function's own
      // explanation lives on the error's Response.
      let body = res.data as { calls?: `0x${string}`[]; values?: string[]; error?: string } | null
      if (!body && res.error && 'context' in res.error) {
        try {
          body = await (res.error as unknown as { context: Response }).context.json()
        } catch { /* not JSON */ }
      }
      if (!body?.calls) {
        return json({ skipped: 'fulfilment_unavailable', poolId, detail: body?.error ?? 'unknown' })
      }
      calls = body.calls
      values = (body.values ?? []).map(BigInt)
    }

    const args = [
      calls,
      values,
      tokenWorksIds,
      tokenWorksPrices,
      plan.tokenIds.map((id) => BigInt(id)),
    ] as const

    // ── Simulate, then send. Never the other way round. ─────────────────────
    try {
      await rpc.simulateContract({ ...base, functionName: 'execute', args, account })
    } catch (e) {
      // The ordinary failure: a listing sold between the quote and now. The
      // next run rebuilds the plan against whatever is listed then.
      return json({ skipped: 'simulation_failed', poolId, detail: String(e).slice(0, 400) })
    }

    // ── Can this wallet actually pay for it? ────────────────────────────────
    // Checked against our own gas model rather than the node's estimate,
    // because asking a node to estimate for a wallet that cannot cover gas
    // fails in a way that reads like a contract revert — the first version of
    // this reported CallFailed(0) for an empty wallet, which would have sent
    // someone hunting a listing bug that did not exist.
    //
    // Without the check at all the bot simulates fine, sends, and dies on
    // insufficient funds, leaving the pool unswept and the logs blaming gas.
    // A composite sweep is ~18.7M gas: at 1 gwei that is more than a small
    // float holds.
    const gasEstimate = estimateSweepGas(plan.tokenIds.length, openSeaIds.length + tokenWorksIds.length)
    const price = basefee + 2_000_000_000n // basefee + a 2 gwei tip
    const needed = (gasEstimate * price * GAS_SAFETY_BPS) / 10_000n
    const balance = await rpc.getBalance({ address: account.address })

    if (balance < needed) {
      return json({
        skipped: 'underfunded',
        poolId,
        wallet: account.address,
        neededWei: needed,
        balanceWei: balance,
        gasEstimate,
        nearDeadline,
      })
    }

    const hash = await wallet.writeContract({ ...base, functionName: 'execute', args })
    const receipt = await rpc.waitForTransactionReceipt({ hash })

    return json({
      swept: receipt.status === 'success',
      poolId,
      hash,
      gasUsed: receipt.gasUsed,
      route: plan.route,
      tokens: plan.tokenIds.length,
      // Worth surfacing: this one was sent despite the gas ceiling because the
      // window was about to close.
      escalated: nearDeadline && basefee > MAX_BASEFEE_GWEI * 1_000_000_000n,
      hoursLeft: Number(secondsLeft / 3600n),
    })
  } catch (e) {
    return json({ error: 'sweep_failed', detail: String(e).slice(0, 500) }, 500)
  }
})
