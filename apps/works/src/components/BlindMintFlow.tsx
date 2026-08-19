// apps/works/src/components/BlindMintFlow.tsx
//
// Minting a composite straight from the locked panel — for someone who wants
// the output but not the recipe behind it.
//
// This is the same transaction TreePanel sends, minus the panel: none of the
// leaf art, prices or token ids are rendered, because the whole point is that
// the buyer hasn't paid for those. It duplicates TreePanel's cost reads rather
// than reusing them precisely because TreePanel cannot be mounted here — it
// *is* the recipe.
import { useState } from 'react'
import { useAccount, useBalance, useReadContract } from 'wagmi'
import { MintModal } from './MintModal'
import { checksRecipeMinterAbi, CHECKS_RECIPE_MINTER_ADDRESS } from '../checksRecipeMinterAbi'
import { checksMarketMinterAbi, CHECKS_MARKET_MINTER_ADDRESS } from '../checksMarketMinterAbi'
import { useMarketFulfillment } from '../useMarketFulfillment'
import type { PermutationResult } from '../useAllPermutations'
import type { MintKind } from '../compositeMint'

interface Props {
  result: PermutationResult
  /** Grid-level token ids, used when a permutation carries indices not ids. */
  ids: string[]
  kind: MintKind
  onClose: () => void
}

export function BlindMintFlow({ result, ids, kind, onClose }: Props) {
  const { def, nodeAbcd } = result
  const [p0, p1, p2, p3] = def.indices
  const [id0, id1, id2, id3] = def.tokenIds ?? [ids[p0], ids[p1], ids[p2], ids[p3]]

  const { address, isConnected } = useAccount()
  const { data: balance } = useBalance({ address, query: { enabled: isConnected } })

  const isMarket = kind === 'market'

  // Market: live Seaport calldata + the minter's fee. Both only exist once
  // fetched, so the modal opens in its `preparing` phase.
  const marketFulfillment = useMarketFulfillment([id0, id1, id2, id3], isMarket)
  const { data: marketFee } = useReadContract({
    address: CHECKS_MARKET_MINTER_ADDRESS,
    abi: checksMarketMinterAbi,
    functionName: 'serviceFee',
    query: { enabled: isMarket },
  })
  const marketTokenCost = marketFulfillment.tokenCostWei
  const marketTotal = marketTokenCost !== undefined && marketFee !== undefined
    ? marketTokenCost + marketFee
    : undefined

  // Token Works: one on-chain quote covering tokens + fee.
  const { data: quote } = useReadContract({
    address: CHECKS_RECIPE_MINTER_ADDRESS,
    abi: checksRecipeMinterAbi,
    functionName: 'quote',
    args: [BigInt(id0), BigInt(id1), BigInt(id2), BigInt(id3)],
    query: { enabled: !isMarket },
  })

  // Held only so the modal can show its success state and Etherscan link;
  // nothing outside this flow needs the hash, since there is no panel to
  // update behind it.
  const [, setTxHash] = useState<`0x${string}` | undefined>(undefined)

  const totalCost = isMarket ? marketTotal : quote?.[0]
  const tokenCost = isMarket ? marketTokenCost : quote?.[1]
  const fee       = isMarket ? marketFee      : quote?.[2]

  return (
    <MintModal
      ids={[id0, id1, id2, id3]}
      hideIds
      totalCost={totalCost ?? 0n}
      tokenCost={tokenCost ?? 0n}
      fee={fee ?? 0n}
      abcdSvg={nodeAbcd.svg}
      balanceWei={balance?.value}
      market={isMarket ? marketFulfillment : undefined}
      // The market path reports its own wait through `market.fetching`; the
      // quote has no such flag, so hold the modal until the tuple lands.
      preparing={!isMarket && quote === undefined}
      onMinted={setTxHash}
      onClose={onClose}
    />
  )
}
