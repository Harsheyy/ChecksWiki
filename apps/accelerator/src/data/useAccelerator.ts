import { useCallback, useSyncExternalStore } from 'react'
import { store } from '../mock/store'
import { BLKCHK_MAX_SUPPLY, SINGLE_CHECK_UNITS } from './constants'
import {
  claimableEthWei, claimableUnits, expectedUnits, poolsRemainingEver, ticketPriceWei,
} from './math'
import type { Pool, Position } from './types'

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
    return {
      poolId: pool.id,
      tickets: holder.tickets,
      ethInWei: ticketPriceWei(pool) * BigInt(holder.tickets),
      unitsWei: settled
        ? claimableUnits(pool, holder.tickets)
        : pool.state === 'Refunding'
          ? 0n
          : expectedUnits(pool, holder.tickets),
      claimableEthWei: claimableEthWei(pool, holder.tickets),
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
    buyTickets: store.buyTickets,
    claim: store.claim,
    expire: store.expire,
    execute: store.execute,
    createPool: store.createPool,
  }
}
