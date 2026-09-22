/**
 * The ABIs. The decision logic lives in ./plan.ts, which has no viem in it so
 * it can be tested from the frontend's runner.
 *
 * `sync-accelerator` records the funding target a pool was chasing;
 * `sweep-accelerator` decides whether a pool has reached it. If these computed
 * the target differently the indexer would show a pool at 103% that the bot
 * refused to sweep, and nothing would say which of them was wrong.
 */
import { parseAbi } from 'https://esm.sh/viem@2.21.55'

export const acceleratorAbi = parseAbi([
  'function currentPoolId() view returns (uint256)',
  'function getPool(uint256 poolId) view returns ((uint8 state, uint64 activatedAt, uint64 closedAt, uint256 totalDepositedWei, uint256 ethSpentWei, uint256 executorRefundWei, uint256 blkchkMinted, uint256 feeUnits, uint256 distributableUnits, uint256 finalTokenId) pool)',
  'function holders(uint256 poolId) view returns (address[])',
  'function depositedWei(uint256 poolId, address who) view returns (uint256)',
  'function claimed(uint256 poolId, address who) view returns (bool)',
  'function windowEndsAt(uint256 poolId) view returns (uint256)',
  'function execute(bytes[] seaportCalls, uint256[] seaportValues, uint256[] tokenWorksIds, uint256[] tokenWorksPrices, uint256[] tokenIds)',
  'function expire()',
  // The custom errors, so a failed simulation says WHY. An unattended bot's
  // logs are the only window into why a funded pool is not being swept, and
  // "0x3f9a3b48" is not an explanation. CallFailed(0) is.
  'error WrongState()',
  'error WindowClosed()',
  'error WindowStillOpen()',
  'error BelowMinimum()',
  'error NothingToClaim()',
  'error AlreadyClaimed()',
  'error NotOwned(uint256 tokenId)',
  'error MintTooSmall(uint256 minted)',
  'error LadderStalled()',
  'error CallFailed(uint256 index)',
  'error BadTarget()',
  'error Overspend(uint256 cost, uint256 raised)',
])

export const tokenStrategyAbi = parseAbi([
  'function nftForSale(uint256 tokenId) view returns (uint256)',
])

export const TOKEN_STRATEGY = '0x2090Dc81F42f6ddD8dEaCE0D3C3339017417b0Dc' as const

export * from './plan.ts'
