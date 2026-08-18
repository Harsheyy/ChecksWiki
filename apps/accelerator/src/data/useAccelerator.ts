import { useCallback, useSyncExternalStore } from 'react'
import { store } from '../mock/store'
import { BLKCHK_MAX_SUPPLY, SINGLE_CHECK_UNITS, WINDOW_SECONDS } from './constants'
import { composeSteps, finalTokenId, mergeCount, type ComposeStep } from './compose'
import { cheapestPlan } from './market'
import {
  claimableEthWei,
  claimableUnits,
  expectedUnits,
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

  const currentPool =
    state.pools.find(p => p.state === 'Inactive' || p.state === 'Active') ?? null
  const pastPools = state.pools
    .filter(p => p.state === 'Distributed' || p.state === 'Refunding')
    .sort((a, b) => b.id - a.id)

  // The plan the pool intends: production's own basket when it has been
  // adopted (see applyOptimalPlan), otherwise the local DP over the market.
  // The fallback is what re-quotes after a snipe, when the stored basket is
  // the stale one. `executedPlan` on a closed pool is the settled snapshot;
  // this is the live one.
  const plan: AcquisitionPlan | null = state.quotedPlan ?? cheapestPlan(state.market)

  const blocked = currentPool !== null && state.blockedPoolId === currentPool.id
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

  const headroomWei = BLKCHK_MAX_SUPPLY - state.totalSupplyWei

  const positionFor = useCallback(
    (pool: Pool, address: string | null, livePlan: AcquisitionPlan | null): Position | null => {
      if (!address) return null
      const holder = pool.holders.find(h => h.address === address)
      if (!holder) return null
      const claimed = pool.claimedBy.includes(address)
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
    },
    [],
  )

  const myPositions = state.pools
    .map(p => positionFor(p, state.account, plan))
    .filter((p): p is Position => p !== null)
    .sort((a, b) => b.poolId - a.poolId)

  return {
    pools: state.pools,
    currentPool,
    pastPools,
    poolById: (id: number) => state.pools.find(p => p.id === id) ?? null,
    account: state.account,
    isConnected: state.account !== null,
    now: state.nowSeconds,

    // The live quote and everything derived from it.
    plan,
    predicted,
    fundingStatus: status,
    blocked,
    requiredWei: plan ? requiredWei(plan) : null,
    minDepositWei: plan ? minDepositWei(plan) : null,
    fundingBps: currentPool && plan ? fundingBps(currentPool, plan) : 0,
    windowEndsAt: currentPool ? windowEndsAt(currentPool, WINDOW_SECONDS) : null,
    isExistingHolder:
      currentPool !== null &&
      state.account !== null &&
      currentPool.holders.some(h => h.address === state.account),

    priceByTokenId,
    sourceByTokenId,
    routeOptions: state.routeOptions,
    setRouteView: (route: 'BuySingle' | 'CompositeLadder') => store.setRouteView(route),
    headroomWei,
    poolsRemaining: poolsRemainingEver(headroomWei, SINGLE_CHECK_UNITS),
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
      const net = plan.resultingUnits - (plan.resultingUnits * 100n) / 10_000n
      return (net * weiAmount) / total
    },
    myPositions,
    ...actions,
  }
}
