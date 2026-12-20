import { WagmiAdapter } from '@reown/appkit-adapter-wagmi'
import { mainnet } from '@reown/appkit/networks'
import { http } from 'wagmi'
import type { AppKitNetwork } from '@reown/appkit/networks'

/**
 * Mainnet, and only mainnet.
 *
 * The accelerator's whole world is there and nowhere else — Checks VV, the
 * Black Check contract, the TokenStrategy vault, and the Seaport orders it
 * fills. A public testnet has none of them, so a run there would mean deploying
 * stand-ins and inventing listings, and a green result would prove close to
 * nothing.
 *
 * To work against a local fork, point `VITE_RPC_URL` at http://127.0.0.1:8545
 * and run `contracts/script/fork-setup.sh`. Anvil reports mainnet's chain id
 * when forking it, so nothing else in this file changes — which is the point:
 * the rehearsal runs the same code path the real thing does.
 */
/**
 * Always chain 1, including against a local fork.
 *
 * A fork MUST report mainnet's chain id, and it is not a convenience. Seaport's
 * EIP-712 domain separator includes the chain id and is recomputed whenever
 * `block.chainid` differs from the one it was deployed against. Real listings
 * are signed for chain 1, so on a fork calling itself 31337 every signature
 * recovers to the wrong address and fills revert with `InvalidSigner()` — the
 * entire OpenSea half of a sweep stops working. That was tried, and this
 * comment is the result.
 *
 * The cost is a genuine hazard, and it is the wallet's to manage rather than
 * this file's: because the chain id says "Ethereum", a wallet will reach for
 * its OWN mainnet RPC unless told otherwise, and then it signs against real
 * mainnet while this app reads the fork. Point the wallet's Ethereum RPC at the
 * fork for the duration — ideally in a browser profile you do not use for
 * anything real — and put it back afterwards.
 */
const forkRpcUrl = import.meta.env.VITE_RPC_URL as string | undefined

export const targetChain = mainnet as AppKitNetwork
export const networks: [AppKitNetwork, ...AppKitNetwork[]] = [targetChain]

/**
 * The same chain as a plain number. `AppKitNetwork['id']` is `string | number`
 * because CAIP ids exist; wagmi's hooks want a number.
 */
export const targetChainId: number = mainnet.id

export const projectId = import.meta.env.VITE_WALLETCONNECT_PROJECT_ID as string | undefined
if (!projectId) {
  // AppKit's WalletConnect flows silently no-op without a project ID — fail
  // loud so a missing env var is obvious in every environment rather than
  // showing up as a modal that never connects.
  console.error(
    'VITE_WALLETCONNECT_PROJECT_ID is not set — WalletConnect (mobile) connections will not work',
  )
}

const rpcUrl =
  forkRpcUrl ||
  (import.meta.env.VITE_ALCHEMY_API_KEY
    ? `https://eth-mainnet.g.alchemy.com/v2/${import.meta.env.VITE_ALCHEMY_API_KEY}`
    : undefined)

export const wagmiAdapter = new WagmiAdapter({
  networks,
  projectId: projectId ?? 'MISSING_PROJECT_ID',
  transports: { [targetChainId]: http(rpcUrl) },
})

export const wagmiConfig = wagmiAdapter.wagmiConfig

/**
 * Off unless VITE_CHAIN_MODE=1. Without it the app runs the mock exactly as
 * before, which is what anyone reviewing the design wants.
 */
export function isChainMode(): boolean {
  return import.meta.env.VITE_CHAIN_MODE === '1'
}

/** Address of the deployed accelerator. Written by the deploy script. */
export const ACCELERATOR_ADDRESS = (import.meta.env.VITE_ACCELERATOR_ADDRESS ?? '') as `0x${string}`

/**
 * Where to read the contract.
 *
 * Built from the configured address rather than written out, so it cannot end
 * up pointing at a contract the app is not talking to — which is the only way
 * a "verify this yourself" link can be worse than no link at all.
 */
export const contractExplorerUrl: string | null = ACCELERATOR_ADDRESS
  ? `https://evm.now/address/${ACCELERATOR_ADDRESS.toLowerCase()}/code`
  : null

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
