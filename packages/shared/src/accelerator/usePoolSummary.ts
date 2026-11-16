import { useEffect, useState } from 'react'
import { hasRest } from '../rest'
import { fetchListings } from '../data/useWalletPath'
import { cheapestPlan, type Market } from './market'
import { liveSummary, summarizePool, type PoolSummary } from './poolSummary'
import type { Pool, PoolState, Tier } from './types'

const POLL_MS = 60_000
const POOL_STATES: PoolState[] = ['Inactive', 'Active', 'Distributed', 'Refunding']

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
  // Same transport rule as apps/accelerator/src/data/chain.ts: an explicit RPC
  // override first (a local fork), else the Alchemy key every app shares.
  const alchemyKey = import.meta.env.VITE_ALCHEMY_API_KEY as string | undefined
  const rpcUrl = (import.meta.env.VITE_RPC_URL as string | undefined)
    || (alchemyKey ? `https://eth-mainnet.g.alchemy.com/v2/${alchemyKey}` : undefined)
  const client = createPublicClient({ chain: mainnet, transport: http(rpcUrl) })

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
 * The current pool on the deployed contract, re-read every minute.
 * `secondsLeft` ticks down locally each second between reads so the countdown
 * moves. Only meaningful under VITE_CHAIN_MODE=1 — without it there is no
 * contract to read and the summary stays null.
 */
export function usePoolSummary(): { summary: PoolSummary | null; loading: boolean } {
  const chain = import.meta.env.VITE_CHAIN_MODE === '1'
  const [loaded, setLoaded] = useState<{ summary: PoolSummary; at: number } | null>(null)
  const [loading, setLoading] = useState(chain && hasRest())
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!chain || !hasRest()) return
    let cancelled = false
    const load = () =>
      loadChain()
        .then(r => { if (!cancelled && r) setLoaded({ summary: r.summary, at: Date.now() }) })
        .catch(() => {})
        .finally(() => { if (!cancelled) setLoading(false) })
    void load()
    const t = setInterval(load, POLL_MS)
    return () => { cancelled = true; clearInterval(t) }
  }, [chain])

  const live = loaded?.summary.phase === 'live'
  useEffect(() => {
    if (!live) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [live])

  if (!loaded) return { summary: null, loading }
  return { summary: liveSummary(loaded.summary, loaded.at, now, true), loading: false }
}
