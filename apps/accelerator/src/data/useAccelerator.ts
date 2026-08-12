import { useCallback, useSyncExternalStore } from 'react'
import { store } from '../mock/store'
import { BLKCHK_MAX_SUPPLY, SINGLE_CHECK_UNITS } from './constants'
import {
  claimableEthWei, claimableUnits, expectedUnits, poolsRemainingEver, ticketPriceWei,
} from './math'
import type { AcquisitionRoute, Pool, Position } from './types'

/**
 * Fake confirmation latency. Actions are promises here because they will be
 * promises against `writeContract`: if the call sites were synchronous, every
 * try/catch around them would silently stop catching on the day the chain is
 * wired up. Short enough that the dev strip stays quick to work with.
 */
const LATENCY_MS = 200

/** Wrap a synchronous mock mutation as the async, rejecting action a contract
 *  write will be. Errors surface as a rejected promise, not a sync throw. */
function asAction<A extends unknown[]>(fn: (...args: A) => void) {
  return async (...args: A): Promise<void> => {
    await new Promise(resolve => setTimeout(resolve, LATENCY_MS))
    fn(...args)
  }
}

const actions = {
  buyTickets: asAction((id: number, count: number) => store.buyTickets(id, count)),
  claim: asAction((id: number) => store.claim(id)),
  expire: asAction((id: number) => store.expire(id)),
  execute: asAction((id: number) => store.execute(id)),
  createPool: asAction(
    (quoteWei: bigint, route: AcquisitionRoute) => store.createPool(quoteWei, route),
  ),
}

/**
 * The single data seam. Every route and component reads the app through this
 * hook and nothing else, so replacing the mock store with wagmi reads is a
 * change to this file alone.
 */
export function useAccelerator() {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)

  const livePool = state.pools.find(p => p.state === 'Open' || p.state === 'Filled') ?? null
  const pastPools = state.pools
    .filter(p => p.state === 'Distributed' || p.state === 'Refunding')
    .sort((a, b) => b.id - a.id)

  const headroomWei = BLKCHK_MAX_SUPPLY - state.totalSupplyWei

  const positionFor = useCallback((pool: Pool, address: string | null): Position | null => {
    if (!address) return null
    const holder = pool.holders.find(h => h.address === address)
    if (!holder) return null
    const settled = pool.state === 'Distributed'
    const claimed = pool.claimedBy.includes(address)
    // The entitlement is what the position is owed in total; once claimed, the
    // contract pays out and reports nothing further as claimable. Splitting the
    // two keeps "refund due" honest without losing the lifetime "refunded"
    // total, which needs the amount to survive the claim.
    const entitlementWei = claimableEthWei(pool, holder.tickets)
    return {
      poolId: pool.id,
      tickets: holder.tickets,
      ethInWei: ticketPriceWei(pool) * BigInt(holder.tickets),
      unitsWei: settled
        ? claimableUnits(pool, holder.tickets)
        : pool.state === 'Refunding'
          ? 0n
          : expectedUnits(pool, holder.tickets),
      claimableEthWei: claimed ? 0n : entitlementWei,
      claimedEthWei: claimed ? entitlementWei : 0n,
      claimed,
      claimable: !claimed && (pool.state === 'Distributed' || pool.state === 'Refunding'),
    }
  }, [])

  const myPositions = state.pools
    .map(p => positionFor(p, state.account))
    .filter((p): p is Position => p !== null)
    .sort((a, b) => b.poolId - a.poolId)

  return {
    pools: state.pools,
    livePool,
    pastPools,
    poolById: (id: number) => state.pools.find(p => p.id === id) ?? null,
    account: state.account,
    isConnected: state.account !== null,
    isOperator: state.isOperator,
    now: state.nowSeconds,
    headroomWei,
    poolsRemaining: poolsRemainingEver(headroomWei, SINGLE_CHECK_UNITS),
    positionFor,
    myPositions,
    ...actions,
  }
}
