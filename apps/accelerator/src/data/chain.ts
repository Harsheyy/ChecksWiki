import { createConfig, http } from 'wagmi'
import { defineChain } from 'viem'
import { injected } from 'wagmi/connectors'

/**
 * Chain wiring for the local mainnet fork.
 *
 * The accelerator's whole world is mainnet-only — Checks VV, the Black Check
 * contract, the TokenStrategy vault, and the Seaport orders it fills. A public
 * testnet has none of them, so trying the flow there would mean deploying
 * stand-ins and inventing listings. A fork keeps every dependency real and
 * makes the ETH fake instead.
 *
 * Off unless VITE_CHAIN_MODE=1. Without it the app runs the mock exactly as
 * before, which is what anyone reviewing the design wants.
 */
export const forkChain = defineChain({
  id: 31_337,
  name: 'Mainnet fork',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: ['http://127.0.0.1:8545'] } },
  testnet: true,
})

export const wagmiConfig = createConfig({
  chains: [forkChain],
  // Injected only: the fork is a local RPC that WalletConnect cannot reach,
  // so a mobile wallet would connect and then fail every read.
  connectors: [injected()],
  transports: { [forkChain.id]: http() },
})

export function isChainMode(): boolean {
  return import.meta.env.VITE_CHAIN_MODE === '1'
}

/** Address of the deployed accelerator. Written by the deploy script. */
export const ACCELERATOR_ADDRESS = (import.meta.env.VITE_ACCELERATOR_ADDRESS ?? '') as `0x${string}`

/**
 * Only what the app actually calls. A hand-written slice rather than the full
 * artifact, so a change to the contract that this app depends on shows up as a
 * type error here rather than as a runtime revert.
 */
export const acceleratorAbi = [
  {
    type: 'function',
    name: 'currentPoolId',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'minDepositWei',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'getPool',
    stateMutability: 'view',
    inputs: [{ name: 'poolId', type: 'uint256' }],
    outputs: [
      {
        type: 'tuple',
        components: [
          { name: 'state', type: 'uint8' },
          { name: 'activatedAt', type: 'uint64' },
          { name: 'closedAt', type: 'uint64' },
          { name: 'totalDepositedWei', type: 'uint256' },
          { name: 'ethSpentWei', type: 'uint256' },
          { name: 'executorRefundWei', type: 'uint256' },
          { name: 'blkchkMinted', type: 'uint256' },
          { name: 'feeUnits', type: 'uint256' },
          { name: 'distributableUnits', type: 'uint256' },
          { name: 'finalTokenId', type: 'uint256' },
        ],
      },
    ],
  },
  {
    type: 'function',
    name: 'holders',
    stateMutability: 'view',
    inputs: [{ name: 'poolId', type: 'uint256' }],
    outputs: [{ type: 'address[]' }],
  },
  {
    type: 'function',
    name: 'depositedWei',
    stateMutability: 'view',
    inputs: [
      { name: 'poolId', type: 'uint256' },
      { name: 'who', type: 'address' },
    ],
    outputs: [{ type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'claimed',
    stateMutability: 'view',
    inputs: [
      { name: 'poolId', type: 'uint256' },
      { name: 'who', type: 'address' },
    ],
    outputs: [{ type: 'bool' }],
  },
  {
    type: 'function',
    name: 'windowEndsAt',
    stateMutability: 'view',
    inputs: [{ name: 'poolId', type: 'uint256' }],
    outputs: [{ type: 'uint256' }],
  },
  { type: 'function', name: 'deposit', stateMutability: 'payable', inputs: [], outputs: [] },
  {
    type: 'function',
    name: 'claim',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'poolId', type: 'uint256' }],
    outputs: [],
  },
  {
    type: 'function',
    name: 'acquiredTokenIds',
    stateMutability: 'view',
    inputs: [{ name: 'poolId', type: 'uint256' }],
    outputs: [{ type: 'uint256[]' }],
  },
  { type: 'function', name: 'expire', stateMutability: 'nonpayable', inputs: [], outputs: [] },
  {
    type: 'function',
    name: 'execute',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'seaportCalls', type: 'bytes[]' },
      { name: 'seaportValues', type: 'uint256[]' },
      { name: 'tokenWorksIds', type: 'uint256[]' },
      { name: 'tokenWorksPrices', type: 'uint256[]' },
      { name: 'tokenIds', type: 'uint256[]' },
    ],
    outputs: [],
  },
] as const

/** TokenStrategy vault, for the Token Works half of a plan. */
export const TOKEN_STRATEGY_ADDRESS = '0x2090Dc81F42f6ddD8dEaCE0D3C3339017417b0Dc' as const

export const tokenStrategyAbi = [
  {
    type: 'function',
    name: 'nftForSale',
    stateMutability: 'view',
    inputs: [{ name: 'tokenId', type: 'uint256' }],
    outputs: [{ type: 'uint256' }],
  },
] as const

/** Contract State enum, in its declared order. */
export const POOL_STATES = ['Inactive', 'Active', 'Distributed', 'Refunding'] as const
