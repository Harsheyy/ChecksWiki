import { WINDOW_SECONDS } from './constants'
import { requiredWei, windowEndsAt } from './math'
import type { AcquisitionPlan, Pool } from './types'

export type PoolPhase = 'idle' | 'live' | 'window-closed' | 'distributed' | 'refunding'

/** The current Accelerator pool, reduced to what a one-line status needs. */
export interface PoolSummary {
  phase: PoolPhase
  poolId: number | null
  raisedWei: bigint
  /** requiredWei(plan): the quote plus its buffer. null when there is no plan. */
  neededWei: bigint | null
  /** Unix seconds the funding window closes; null while Inactive. */
  endsAt: number | null
  /** max(0, endsAt − now) while live; null otherwise. */
  secondsLeft: number | null
  holders: number
}

/** The highest-id pool is the current one. */
export function currentPool(pools: Pool[]): Pool | null {
  return pools.reduce<Pool | null>((best, p) => (best === null || p.id > best.id ? p : best), null)
}

export function summarizePool(pool: Pool | null, plan: AcquisitionPlan | null, nowSeconds: number): PoolSummary {
  const neededWei = plan ? requiredWei(plan) : null
  if (!pool || pool.state === 'Inactive') {
    return { phase: 'idle', poolId: pool?.id ?? null, raisedWei: 0n, neededWei, endsAt: null, secondsLeft: null, holders: 0 }
  }

  const endsAt = windowEndsAt(pool, WINDOW_SECONDS)
  const base = { poolId: pool.id, raisedWei: pool.totalDepositedWei, neededWei, endsAt, holders: pool.holders.length }

  if (pool.state === 'Distributed') return { ...base, phase: 'distributed', secondsLeft: null }
  if (pool.state === 'Refunding') return { ...base, phase: 'refunding', secondsLeft: null }
  if (endsAt !== null && nowSeconds >= endsAt) return { ...base, phase: 'window-closed', secondsLeft: null }
  return { ...base, phase: 'live', secondsLeft: endsAt === null ? null : endsAt - nowSeconds }
}

/**
 * The summary as it should read `nowMs` after it was loaded at `loadedAtMs`.
 * On a real clock (chain mode) the countdown ticks down locally between
 * polls. On the mock's frozen virtual clock it must not: each re-poll would
 * reset it and the countdown would jump back up every minute.
 */
export function liveSummary(s: PoolSummary, loadedAtMs: number, nowMs: number, ticking: boolean): PoolSummary {
  if (s.phase !== 'live' || s.secondsLeft === null || !ticking) return s
  const left = s.secondsLeft - Math.max(0, Math.floor((nowMs - loadedAtMs) / 1000))
  return left > 0 ? { ...s, secondsLeft: left } : { ...s, phase: 'window-closed', secondsLeft: null }
}
