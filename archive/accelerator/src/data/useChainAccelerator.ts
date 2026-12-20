import { useCallback } from 'react'
import { useAccount, useBlock, useDisconnect, useReadContract, useReadContracts, useWriteContract } from 'wagmi'
import { ACCELERATOR_ADDRESS, POOL_STATES, acceleratorAbi, targetChain, isChainMode } from './chain'
import { describeChainError } from './chainErrors'
import { usePoolIndex, type IndexedPool } from './usePoolIndex'
import { useEnsNames } from './useEnsNames'
import { BLKCHK_ADDRESS, SINGLE_CHECK_UNITS } from './constants'
import type { Holder, Pool, PoolState } from './types'

/**
 * The same pool shape, read from the contract instead of the mock store.
 *
 * Deposits, claims and expiry are wired here. The sweep lives in useSweep,
 * because it needs Seaport calldata built off-chain for every listing in the
 * plan.
 *
 * Fields the contract does not have stay null or zero rather than being
 * invented. `goalAtCloseWei` and `peakFundingBps` are indexer state (spec 3),
 * and `finalColorIndex` is derived from artwork, not chain state — a mock that
 * guessed them would be lying in a way that looks authoritative.
 */

interface ChainPool {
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

function toPool(
  id: number,
  raw: ChainPool,
  holders: Holder[],
  acquired: number[],
  indexed: IndexedPool | undefined,
): Pool {
  return {
    id,
    state: POOL_STATES[raw.state] as PoolState,
    targetUnits: SINGLE_CHECK_UNITS,
    activatedAt: raw.activatedAt === 0n ? null : Number(raw.activatedAt),
    totalDepositedWei: raw.totalDepositedWei,
    holders,
    executedPlan: null,
    ethSpentWei: raw.ethSpentWei,
    executorRefundWei: raw.executorRefundWei,
    blkchkMinted: raw.blkchkMinted,
    feeUnits: raw.feeUnits,
    acquiredTokenIds: acquired,
    finalTokenId: raw.finalTokenId === 0n ? null : Number(raw.finalTokenId),
    finalColorIndex: null,
    claimedBy: [],
    refundReason: raw.state === 3 ? 'window-expired' : null,
    closedAt: raw.closedAt === 0n ? null : Number(raw.closedAt),
    // Supplied by the indexer, not the chain: the goal floats with checkmath
    // and the peak is usually in the past. Null and zero when a pool closed
    // before the indexer existed, which the UI renders as an em dash.
    goalAtCloseWei: indexed?.goalAtCloseWei ?? null,
    peakFundingBps: indexed?.peakFundingBps ?? 0,
  }
}

const totalSupplyAbi = [
  { type: 'function', name: 'totalSupply', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
] as const

export interface ChainAccelerator {
  pools: Pool[]
  currentPool: Pool | null
  account: string | null
  isConnected: boolean
  minDepositWei: bigint | null
  /**
   * $BLKCHK minted so far, read from the token. Null until the first read
   * lands: the mock's seed is a number from August and must never stand in
   * for it, because "pools remaining" is derived from this.
   */
  totalSupplyWei: bigint | null
  claimedBy: (poolId: number, address: string) => boolean
  connect: () => Promise<void>
  disconnect: () => Promise<void>
  deposit: (poolId: number, weiAmount: bigint) => Promise<void>
  claim: (poolId: number) => Promise<void>
  expire: (poolId: number) => Promise<void>
  ready: boolean
  /**
   * Chain time, not wall time.
   *
   * The window is `activatedAt + 72h` compared against `block.timestamp`, so
   * the countdown has to be measured in the same clock the contract uses. On a
   * fork they are not the same thing at all: anvil starts at the forked
   * block's timestamp and only advances when a transaction lands, so a
   * wall-clock countdown drifts from the moment the fork is created — and
   * would expire a pool the contract still considers open.
   */
  blockTimestamp: number | null
}

export function useChainAccelerator(): ChainAccelerator {
  const { address, isConnected } = useAccount()
  const { disconnectAsync } = useDisconnect()
  const { writeContractAsync } = useWriteContract()

  // The goal a closed pool was chasing, and the peak it reached. Neither is on
  // chain, and neither can be reconstructed after the fact.
  const indexedPools = usePoolIndex()

  const base = { address: ACCELERATOR_ADDRESS, abi: acceleratorAbi } as const

  /**
   * How often the contract is re-read.
   *
   * Deposits arrive from other people and execution is permissionless, so pool
   * state changes without this browser doing anything: without a poll, a page
   * left open shows the raise as it stood when the tab was opened, and the
   * auto-sweep it drives would never fire. One mainnet block is the natural
   * unit — anything finer is re-reading a chain that has not moved.
   */
  const CHAIN_POLL_MS = 12_000
  /**
   * The mock renders this hook too, against no address at all. Polling there
   * would be a request every twelve seconds, forever, for a contract that does
   * not exist.
   */
  const onChain = isChainMode() && ACCELERATOR_ADDRESS.length > 0
  const live = { enabled: onChain, refetchInterval: CHAIN_POLL_MS } as const

  // refetchInterval, not `watch`: the rest of this file polls the same way, and
  // `watch` produced no updates at all against an HTTP transport — the
  // countdown sat frozen between transactions.
  const { data: block } = useBlock({ query: live })
  const { data: currentPoolId } = useReadContract({
    ...base,
    functionName: 'currentPoolId',
    query: live,
  })
  const { data: minDeposit } = useReadContract({
    ...base,
    functionName: 'minDepositWei',
    query: { enabled: onChain },
  })
  // Supply moves only when someone deposits checks into Black Check, which is
  // rare, so a minute is plenty.
  const { data: totalSupply } = useReadContract({
    address: BLKCHK_ADDRESS,
    abi: totalSupplyAbi,
    functionName: 'totalSupply',
    query: { enabled: onChain, refetchInterval: 60_000 },
  })

  // Every pool from 0 to the current one. There is one live pool at a time and
  // a new id per close, so this list is short by construction — a pool a week
  // means fifty-two reads a year.
  const ids = currentPoolId === undefined ? [] : Array.from({ length: Number(currentPoolId) + 1 }, (_, i) => i)

  const { data: poolReads } = useReadContracts({
    contracts: ids.map(id => ({ ...base, functionName: 'getPool' as const, args: [BigInt(id)] })),
    query: { enabled: onChain && ids.length > 0, refetchInterval: CHAIN_POLL_MS },
  })
  const { data: holderReads } = useReadContracts({
    contracts: ids.map(id => ({ ...base, functionName: 'holders' as const, args: [BigInt(id)] })),
    query: { enabled: onChain && ids.length > 0, refetchInterval: CHAIN_POLL_MS },
  })
  // The bag a settled pool bought. The contract does not store the plan — it
  // never knew the plan — but it does record what it ended up holding, which
  // is enough to say how many merges happened and what they produced.
  const { data: acquiredReads } = useReadContracts({
    contracts: ids.map(id => ({ ...base, functionName: 'acquiredTokenIds' as const, args: [BigInt(id)] })),
    // A bag only changes when a pool executes, which is rare — but the read
    // for a pool that had not executed yet is cached empty, and nothing else
    // would ever invalidate it.
    query: { enabled: onChain && ids.length > 0, refetchInterval: 60_000 },
  })

  const holderAddresses = (holderReads ?? []).flatMap(r =>
    (r.result as readonly string[] | undefined) ?? [],
  )

  // Deposits and claim flags, one read per (pool, holder). Bounded by the
  // fixed first-deposit minimum, which keeps the holder list short.
  const { data: stakeReads } = useReadContracts({
    contracts: ids.flatMap((id, i) =>
      (((holderReads ?? [])[i]?.result as readonly string[] | undefined) ?? []).flatMap(who => [
        { ...base, functionName: 'depositedWei' as const, args: [BigInt(id), who as `0x${string}`] },
        { ...base, functionName: 'claimed' as const, args: [BigInt(id), who as `0x${string}`] },
      ]),
    ),
    query: { enabled: onChain && holderAddresses.length > 0, refetchInterval: CHAIN_POLL_MS },
  })

  // Reverse records for everyone in the ledger. Resolved off the critical
  // path: rows render as addresses and fill in as names arrive.
  const ensNames = useEnsNames(holderAddresses)

  const pools: Pool[] = []
  const claimedMap = new Map<string, boolean>()
  let stakeCursor = 0

  for (const [i, id] of ids.entries()) {
    const raw = poolReads?.[i]?.result as ChainPool | undefined
    if (!raw) continue
    const addresses = ((holderReads?.[i]?.result as readonly string[] | undefined) ?? [])
    const holders: Holder[] = addresses.map(who => {
      const deposited = (stakeReads?.[stakeCursor]?.result as bigint | undefined) ?? 0n
      const didClaim = (stakeReads?.[stakeCursor + 1]?.result as boolean | undefined) ?? false
      stakeCursor += 2
      claimedMap.set(`${id}:${who.toLowerCase()}`, didClaim)
      const address = who.toLowerCase()
      return { address, ens: ensNames.get(address) ?? null, depositedWei: deposited }
    })
    const acquired = ((acquiredReads?.[i]?.result as readonly bigint[] | undefined) ?? []).map(Number)
    pools.push(toPool(id, raw, holders, acquired, indexedPools.get(id)))
  }

  const currentPool = pools.find(p => p.state === 'Inactive' || p.state === 'Active') ?? null

  const connect = useCallback(async () => {
    // The modal, not connectors[0]: with WalletConnect in the list that index
    // is whichever adapter happens to be registered first, which is not a
    // choice anyone made. Lazy-imported so the modal stays out of the entry
    // chunk.
    try {
      const { openWalletModal } = await import('../appkit')
      await openWalletModal('Connect')
    } catch (e) {
      console.error('connect failed', e)
      throw new Error(describeChainError(e))
    }
  }, [])

  const write = useCallback(
    async (functionName: 'deposit' | 'claim' | 'expire', args: unknown[], value?: bigint) => {
      try {
        await writeContractAsync({
          ...base,
          functionName,
          args: args as never,
          value,
          // Named explicitly so a wallet on the wrong network fails here, with
          // a sentence about networks, rather than sending a transaction to
          // whatever chain happened to be selected.
          chainId: targetChain.id,
        } as never)
      } catch (e) {
        // Rethrown as a plain Error: every call site already renders
        // `e.message`, and this is the one place that knows how to read a viem
        // failure. The original stays in the console for debugging.
        console.error(`${functionName} failed`, e)
        throw new Error(describeChainError(e))
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [writeContractAsync],
  )

  return {
    pools,
    currentPool,
    account: address?.toLowerCase() ?? null,
    isConnected,
    minDepositWei: (minDeposit as bigint | undefined) ?? null,
    totalSupplyWei: (totalSupply as bigint | undefined) ?? null,
    claimedBy: (poolId, who) => claimedMap.get(`${poolId}:${who.toLowerCase()}`) ?? false,
    connect,
    disconnect: async () => { await disconnectAsync() },
    deposit: async (_poolId, weiAmount) => { await write('deposit', [], weiAmount) },
    claim: async poolId => { await write('claim', [BigInt(poolId)]) },
    expire: async () => { await write('expire', []) },
    ready: currentPoolId !== undefined,
    blockTimestamp: block ? Number(block.timestamp) : null,
  }
}
