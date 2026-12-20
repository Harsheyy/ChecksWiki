import { useEffect, useState, useSyncExternalStore } from 'react'
import { store } from '../mock/store'
import { isChainMode } from './chain'
import { useChainAccelerator } from './useChainAccelerator'
import { BLKCHK_MAX_SUPPLY, SINGLE_CHECK_UNITS, WINDOW_SECONDS } from './constants'
import { composeSteps, finalTokenId, mergeCount, type ComposeStep } from './compose'
import { cheapestPlan } from './market'
import {
  claimableEthWei,
  claimableUnits,
  expectedUnits,
  feeUnitsFor,
  fundingBps,
  fundingStatus,
  minDepositWei,
  poolsRemainingEver,
  requiredWei,
  windowEndsAt,
} from './math'
import type { AcquisitionPlan, FundingStatus, Pool, Position } from './types'

/**
 * Fake confirmation latency. Actions are promises here because they will be
 * promises against `writeContract`: if the call sites were synchronous, every
 * try/catch around them would silently stop catching on the day the chain is
 * wired up.
 */
const LATENCY_MS = 200

function asAction<A extends unknown[]>(fn: (...args: A) => void) {
  return async (...args: A): Promise<void> => {
    await new Promise(resolve => setTimeout(resolve, LATENCY_MS))
    fn(...args)
  }
}

const actions = {
  deposit: asAction((id: number, weiAmount: bigint) => store.deposit(id, weiAmount)),
  // Wallet actions are promises for the same reason the writes are: against a
  // real wallet these open a modal and resolve later.
  connect: asAction(() => store.connect()),
  disconnect: asAction(() => store.disconnect()),
  sweepNow: asAction((id: number) => store.attemptExecution(id)),
  claim: asAction((id: number) => store.claim(id)),
  expire: asAction((id: number) => store.expire(id)),
}

/**
 * A wall clock that actually ticks.
 *
 * The mock owns a settable clock; the chain does not, so chain mode needs real
 * time. Reading Date.now() during render would be impure AND wrong — the
 * countdown would sit still until some other state change forced a re-render.
 * A second is the right interval for a display that counts in minutes.
 */
function useWallClock(enabled: boolean): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))
  useEffect(() => {
    if (!enabled) return
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000)
    return () => clearInterval(id)
  }, [enabled])
  return now
}

/**
 * Chain time, ticking.
 *
 * The countdown has to be measured in the clock the contract uses —
 * `block.timestamp` — but blocks arrive every twelve seconds at best, so a
 * countdown that only moves when one lands either jumps in twelve-second steps
 * or, if nothing is being mined, sits frozen and looks broken.
 *
 * So: anchor on the newest block's timestamp, and interpolate with wall time
 * until the next one re-anchors it.
 *
 * The tradeoff is deliberate. If the chain stalls — an idle anvil mines nothing
 * — this runs ahead of what the contract believes, and the countdown can reach
 * zero while the window is still open. That costs a reverted `expire()` with a
 * message saying so. A frozen clock tells the viewer nothing at all, which is
 * the worse of the two lies.
 */
function useChainClock(blockTimestamp: number | null, wallClock: number): number | null {
  const [anchor, setAnchor] = useState<{ chain: number; wall: number } | null>(null)

  // Re-anchored during render when a new block arrives. `wallClock` is the
  // once-a-second tick this hook is already given, so the anchor is taken from
  // it rather than from a second read of the system clock.
  let current = anchor
  if (blockTimestamp !== null && anchor?.chain !== blockTimestamp) {
    current = { chain: blockTimestamp, wall: wallClock }
    setAnchor(current)
  }
  if (current === null) return null

  return current.chain + (wallClock - current.wall)
}

/** What the pool will produce, derived from the live plan rather than chosen. */
export interface PredictedOutput {
  tokenId: number
  colorIndex: number
  steps: ComposeStep[]
  merges: number
}

/**
 * The single data seam. Every route and component reads the app through this
 * hook and nothing else — including the market, which components must never
 * import directly — so wiring the real chain stays a change to this file.
 */
export function useAccelerator() {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)

  /**
   * The seam doing the job it was built for.
   *
   * Both sources are read every render — hooks cannot be called conditionally
   * — and one of them is chosen. In mock mode the chain hook has no address
   * configured and returns empties, so it costs nothing.
   *
   * What comes from the chain: pools, holders, deposits, claims, the wallet,
   * and the writes. What does not: the plan, the predicted output and the
   * route options, because the contract has no idea what the pool intends to
   * buy — the quote is off-chain by design (spec 2, open item 5).
   */
  const chain = useChainAccelerator()
  const onChain = isChainMode()
  const wallClock = useWallClock(onChain)
  const chainClock = useChainClock(chain.blockTimestamp, wallClock)

  const pools = onChain ? chain.pools : state.pools
  const currentPool = onChain
    ? chain.currentPool
    : state.pools.find(p => p.state === 'Inactive' || p.state === 'Active') ?? null
  const pastPools = pools
    .filter(p => p.state === 'Distributed' || p.state === 'Refunding')
    .sort((a, b) => b.id - a.id)
  const account = onChain ? chain.account : state.account

  // The plan the pool intends: production's own basket when it has been
  // adopted (see applyOptimalPlan), otherwise the local DP over the market.
  // The fallback is what re-quotes after a snipe, when the stored basket is
  // the stale one. `executedPlan` on a closed pool is the settled snapshot;
  // this is the live one.
  const plan: AcquisitionPlan | null = state.quotedPlan ?? cheapestPlan(state.market)

  const blocked = !onChain && currentPool !== null && state.blockedPoolId === currentPool.id
  const status: FundingStatus | null =
    currentPool && plan ? fundingStatus(currentPool, plan, blocked) : null

  const predicted: PredictedOutput | null =
    plan && plan.items.length > 0
      ? {
          tokenId: finalTokenId(plan.items),
          // Mock-only derivation; see seed.ts. Prediction and execution use the
          // same function, so what the pool shows is what the pool produces.
          colorIndex: finalTokenId(plan.items) % 80,
          steps: plan.route === 'CompositeLadder' ? composeSteps(plan.items) : [],
          merges: plan.route === 'CompositeLadder' ? mergeCount(composeSteps(plan.items)) : 0,
        }
      : null

  // Per-token price and venue, for the cards. The plan carries tier subtotals
  // only, and a grid of checks wants each one's own price.
  const priceByTokenId = new Map(state.market.listings.map(l => [l.tokenId, l.priceWei]))
  const sourceByTokenId = new Map(state.market.listings.map(l => [l.tokenId, l.source]))

  // On chain the supply is the token's own totalSupply. The mock store still
  // holds its August seed there, so it is never consulted in chain mode: an
  // unread supply is unknown, not "whatever the seed says".
  const totalSupplyWei = onChain ? chain.totalSupplyWei : state.totalSupplyWei
  const headroomWei = totalSupplyWei === null ? null : BLKCHK_MAX_SUPPLY - totalSupplyWei

  // Deliberately not memoised: it closes over the chain reads, and a
  // useCallback whose deps skipped them served yesterday's claim flags.
  const positionFor = (
    pool: Pool,
    address: string | null,
    livePlan: AcquisitionPlan | null,
  ): Position | null => {
      if (!address) return null
      const holder = pool.holders.find(h => h.address === address)
      if (!holder) return null
      const claimed = onChain
        ? chain.claimedBy(pool.id, address)
        : pool.claimedBy.includes(address)
      // The entitlement is what the position is owed in total; once claimed the
      // contract reports nothing further as claimable. Splitting the two keeps
      // "refund due" honest without losing the lifetime "refunded" total.
      const entitlementWei = claimableEthWei(pool, holder.depositedWei)
      return {
        poolId: pool.id,
        depositedWei: holder.depositedWei,
        unitsWei:
          pool.state === 'Distributed'
            ? claimableUnits(pool, holder.depositedWei)
            : pool.state === 'Refunding'
              ? 0n
              : livePlan
                ? expectedUnits(pool, livePlan, holder.depositedWei)
                : 0n,
        claimableEthWei: claimed ? 0n : entitlementWei,
        claimedEthWei: claimed ? entitlementWei : 0n,
        claimed,
        claimable: !claimed && (pool.state === 'Distributed' || pool.state === 'Refunding'),
      }
  }

  const myPositions = pools
    .map(p => positionFor(p, account, plan))
    .filter((p): p is Position => p !== null)
    .sort((a, b) => b.poolId - a.poolId)

  return {
    pools,
    currentPool,
    pastPools,
    poolById: (id: number) => pools.find(p => p.id === id) ?? null,
    account,
    isConnected: onChain ? chain.isConnected : state.account !== null,
    // Three different clocks, and they must not be mixed: the mock's is
    // settable, the chain's is block.timestamp — what the contract actually
    // compares against — and the wall clock is only a fallback for the moment
    // before the first block is read.
    now: onChain ? chainClock ?? wallClock : state.nowSeconds,
    onChain,

    // The live quote and everything derived from it.
    plan,
    predicted,
    fundingStatus: status,
    blocked,
    requiredWei: plan ? requiredWei(plan) : null,
    // On chain the floor is whatever the contract was deployed with.
    minDepositWei: onChain ? chain.minDepositWei : minDepositWei(),
    fundingBps: currentPool && plan ? fundingBps(currentPool, plan) : 0,
    windowEndsAt: currentPool ? windowEndsAt(currentPool, WINDOW_SECONDS) : null,
    // `account`, not the mock store's: on chain the store still holds its
    // pretend wallet, which made every real depositor look like a newcomer and
    // applied the first-deposit minimum to top-ups the contract accepts.
    isExistingHolder:
      currentPool !== null &&
      account !== null &&
      currentPool.holders.some(h => h.address === account),

    priceByTokenId,
    sourceByTokenId,
    routeOptions: state.routeOptions,
    setRouteView: (route: 'BuySingle' | 'CompositeLadder') => store.setRouteView(route),
    headroomWei,
    poolsRemaining: headroomWei === null ? null : poolsRemainingEver(headroomWei, SINGLE_CHECK_UNITS),
    positionFor: (pool: Pool, address: string | null) => positionFor(pool, address, plan),

    /**
     * What a deposit of `weiAmount` would be worth if the pool swept right now.
     *
     * Computed against the pool AS IT WOULD BE with that deposit added, not as
     * it is — quoting a share of the current pool would overstate it, since
     * the depositor's own money dilutes them.
     */
    projectedUnitsFor: (weiAmount: bigint): bigint => {
      if (!plan || !currentPool || weiAmount <= 0n) return 0n
      const total = currentPool.totalDepositedWei + weiAmount
      if (total === 0n) return 0n
      const net = plan.resultingUnits - feeUnitsFor(plan.resultingUnits)
      return (net * weiAmount) / total
    },
    myPositions,
    ...actions,
    // Chain writes replace the mock's when wired, so every call site keeps
    // working without knowing which one it is talking to.
    ...(onChain
      ? {
          deposit: chain.deposit,
          claim: chain.claim,
          expire: chain.expire,
          connect: chain.connect,
          disconnect: chain.disconnect,
        }
      : {}),
  }
}
