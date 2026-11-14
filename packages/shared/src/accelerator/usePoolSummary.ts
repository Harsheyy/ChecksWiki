import { useEffect, useState } from 'react'
import { hasRest, restSelect } from '../rest'
import { fetchListings } from '../data/useWalletPath'
import { decodeBigInts } from './codec'
import { cheapestPlan, type Market } from './market'
import { currentPool, summarizePool, type PoolSummary } from './poolSummary'
import type { AcquisitionPlan, Pool, PoolState, Tier } from './types'

const POLL_MS = 60_000
const POOL_STATES: PoolState[] = ['Inactive', 'Active', 'Distributed', 'Refunding']

/**
 * Follows blkchk's own mode. Today blkchk runs the shared mock
 * (accelerator_mock_state), so the homepage shows the same pool everyone sees
 * there, measured on the mock's clock. Under VITE_CHAIN_MODE=1 it reads the
 * deployed contract instead.
 */
async function loadMock(): Promise<{ summary: PoolSummary } | null> {
  const rows = await restSelect<{ state: unknown }>('accelerator_mock_state', 'select=state&id=eq.1')
  if (!rows[0]) return null
  const state = decodeBigInts<{
    pools: Pool[]
    market: Market
    nowSeconds: number
    quotedPlan: AcquisitionPlan | null
  }>(rows[0].state)
  const plan = state.quotedPlan ?? cheapestPlan(state.market)
  return { summary: summarizePool(currentPool(state.pools), plan, state.nowSeconds) }
}

const POOL_ABI = [
  { type: 'function', name: 'currentPoolId', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  {
    type: 'function', name: 'getPool', stateMutability: 'view',
    inputs: [{ name: 'poolId', type: 'uint256' }],
    outputs: [{
      type: 'tuple',
      components: [
        { name: 'state', type: 'uint8' }, { name: 'activatedAt', type: 'uint64' }, { name: 'closedAt', type: 'uint64' },
        { name: 'totalDepositedWei', type: 'uint256' }, { name: 'ethSpentWei', type: 'uint256' },
        { name: 'executorRefundWei', type: 'uint256' }, { name: 'blkchkMinted', type: 'uint256' },
        { name: 'feeUnits', type: 'uint256' }, { name: 'distributableUnits', type: 'uint256' },
        { name: 'finalTokenId', type: 'uint256' },
      ],
    }],
  },
  { type: 'function', name: 'holders', stateMutability: 'view', inputs: [{ name: 'poolId', type: 'uint256' }], outputs: [{ type: 'address[]' }] },
] as const

async function loadChain(): Promise<{ summary: PoolSummary } | null> {
  const address = import.meta.env.VITE_ACCELERATOR_ADDRESS as `0x${string}` | undefined
  if (!address) return null
  const { createPublicClient, http } = await import('viem')
  const { mainnet } = await import('viem/chains')
  const client = createPublicClient({ chain: mainnet, transport: http(import.meta.env.VITE_RPC_URL as string | undefined) })

  const id = await client.readContract({ address, abi: POOL_ABI, functionName: 'currentPoolId' })
  const [raw, holders, block, listings] = await Promise.all([
    client.readContract({ address, abi: POOL_ABI, functionName: 'getPool', args: [id] }),
    client.readContract({ address, abi: POOL_ABI, functionName: 'holders', args: [id] }),
    client.getBlock(),
    fetchListings(),
  ])
  const pool = {
    id: Number(id),
    state: POOL_STATES[raw.state],
    activatedAt: raw.activatedAt === 0n ? null : Number(raw.activatedAt),
    totalDepositedWei: raw.totalDepositedWei,
    holders: holders.map(a => ({ address: a, ens: null, depositedWei: 0n })),
  } as unknown as Pool
  const market: Market = {
    fetchedAt: Date.now(),
    listings: listings.map(l => ({
      tokenId: l.tokenId,
      tier: l.checksCount as Tier,
      priceWei: BigInt(Math.round(l.ethPrice * 1e9)) * 1_000_000_000n,
      source: l.tokenWorks ? 'tokenworks' : 'opensea',
      available: true,
    })),
  }
  // Chain time, not wall time: the window is checked against block.timestamp.
  return { summary: summarizePool(pool, cheapestPlan(market), Number(block.timestamp)) }
}

/**
 * The current pool, re-read every minute. `secondsLeft` ticks down locally
 * each second between reads so the countdown moves.
 */
export function usePoolSummary(): { summary: PoolSummary | null; loading: boolean } {
  const [loaded, setLoaded] = useState<{ summary: PoolSummary; at: number } | null>(null)
  const [loading, setLoading] = useState(hasRest())
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!hasRest()) return
    let cancelled = false
    const chain = import.meta.env.VITE_CHAIN_MODE === '1'
    const load = () =>
      (chain ? loadChain() : loadMock())
        .then(r => { if (!cancelled && r) setLoaded({ summary: r.summary, at: Date.now() }) })
        .catch(() => {})
        .finally(() => { if (!cancelled) setLoading(false) })
    void load()
    const t = setInterval(load, POLL_MS)
    return () => { cancelled = true; clearInterval(t) }
  }, [])

  const live = loaded?.summary.phase === 'live'
  useEffect(() => {
    if (!live) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [live])

  if (!loaded) return { summary: null, loading }
  const s = loaded.summary
  if (s.phase !== 'live' || s.secondsLeft === null) return { summary: s, loading: false }
  const left = s.secondsLeft - Math.max(0, Math.floor((now - loaded.at) / 1000))
  return {
    summary: left > 0 ? { ...s, secondsLeft: left } : { ...s, phase: 'window-closed', secondsLeft: null },
    loading: false,
  }
}
