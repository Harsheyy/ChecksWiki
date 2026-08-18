import { useEffect, useState } from 'react'
import { supabase, hasSupabase } from '@checks-wiki/shared'
import { SINGLE_CHECK_UNITS } from './constants'
import type { Listing } from './market'
import type { Tier } from './types'

/**
 * Real Checks data for the mock.
 *
 * The pool is pretend; the checks are not. `all_checks` already holds every
 * token's rendered SVG, its tier, its owner and its live listing price, so the
 * mock can show the actual tokens a sweep would buy rather than invented ones.
 * That matters for review: a bag of 54 token ids says nothing, and a grid of
 * the actual artwork says exactly what the pool is assembling.
 */

const BLACK_CHECK = '0x718477C471B335ee0ca29B9f4b95Edd26d2eDE54'

/** Single checks the Black Check contract needs before it can be created. */
export const CHECKS_FOR_BLACK_CHECK = 64

export interface BlackCheckStatus {
  /** Single checks the contract holds right now. */
  checksHeld: number
  /** $BLKCHK minted so far, derived from what the contract holds. */
  mintedWei: bigint
  loading: boolean
}

export function useBlackCheckStatus(): BlackCheckStatus {
  const [state, setState] = useState<BlackCheckStatus>({
    checksHeld: 0,
    mintedWei: 0n,
    loading: true,
  })

  useEffect(() => {
    let cancelled = false
    async function load() {
      if (!hasSupabase() || !supabase) {
        if (!cancelled) setState(s => ({ ...s, loading: false }))
        return
      }
      const { data } = await supabase
        .from('all_checks')
        .select('token_id, checks_count')
        .ilike('owner', BLACK_CHECK)
        .eq('is_burned', false)

      if (cancelled) return
      const rows = (data ?? []) as { token_id: number; checks_count: number }[]
      const singles = rows.filter(r => r.checks_count === 1)
      setState({
        checksHeld: singles.length,
        // Each single check mints 1/64 of the supply. Derived from holdings
        // rather than read from the token, because exchange() moves both
        // together — a check leaving burns the units that minted it.
        mintedWei: BigInt(singles.length) * SINGLE_CHECK_UNITS,
        loading: false,
      })
    }
    void load()
    return () => { cancelled = true }
  }, [])

  return state
}

/** SVGs by token id, fetched in one query and cached across renders. */
const svgCache = new Map<number, string>()

export function useCheckSvgs(tokenIds: number[]): Map<number, string> {
  const [svgs, setSvgs] = useState<Map<number, string>>(() => new Map(svgCache))
  const key = tokenIds.join(',')

  useEffect(() => {
    let cancelled = false
    const missing = tokenIds.filter(id => !svgCache.has(id))
    if (missing.length === 0 || !hasSupabase() || !supabase) return

    async function load() {
      const { data } = await supabase!
        .from('all_checks')
        .select('token_id, svg')
        .in('token_id', missing)

      if (cancelled) return
      for (const row of (data ?? []) as { token_id: number; svg: string | null }[]) {
        if (row.svg) svgCache.set(row.token_id, row.svg)
      }
      setSvgs(new Map(svgCache))
    }
    void load()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  return svgs
}

/**
 * The live market, straight from the listings table.
 *
 * With this the mock's plan is the plan: same tokens, same prices, same tier
 * mix the production optimiser would pick. Falls back to the seeded market
 * when Supabase is not configured, so the app still runs offline.
 */
export async function fetchLiveListings(): Promise<Listing[] | null> {
  if (!hasSupabase() || !supabase) return null

  const { data, error } = await supabase
    .from('all_checks')
    .select('token_id, checks_count, eth_price, is_tokenstr')
    .eq('is_listed', true)
    .eq('is_burned', false)
    .not('eth_price', 'is', null)
    .order('eth_price', { ascending: true })
    .limit(400)

  if (error || !data) return null

  return (data as {
    token_id: number
    checks_count: number
    eth_price: number
    is_tokenstr: boolean
  }[]).map(r => ({
    tokenId: r.token_id,
    tier: r.checks_count as Tier,
    // eth_price is a float in the database; wei is exact. Round through gwei,
    // which is finer than any listing is priced and safely inside float range.
    priceWei: BigInt(Math.round(r.eth_price * 1e9)) * 1_000_000_000n,
    source: r.is_tokenstr ? 'tokenworks' : 'opensea',
    available: true,
  }))
}

/** Pull live listings into the store once, at startup. */
export function useLiveMarketSync(): void {
  useEffect(() => {
    let cancelled = false
    void fetchLiveListings().then(listings => {
      if (cancelled || !listings) return
      void import('../mock/store').then(({ applyLiveMarket }) => applyLiveMarket(listings))
    })
    return () => { cancelled = true }
  }, [])
}
