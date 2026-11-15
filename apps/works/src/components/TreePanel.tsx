import { useEffect, useRef, useState } from 'react'
import { useAccount, useBalance, useReadContract, useReadContracts } from 'wagmi'
import { parseEther } from 'viem'
import { CheckCard } from './CheckCard'
import { MintModal } from './MintModal'
import type { LikeInfo } from './PermutationCard'
import { supabase } from '@checks-wiki/shared'
import { checksRecipeMinterAbi, CHECKS_RECIPE_MINTER_ADDRESS } from '../checksRecipeMinterAbi'
import { checksMarketMinterAbi, CHECKS_MARKET_MINTER_ADDRESS } from '../checksMarketMinterAbi'
import { useMarketFulfillment } from '../useMarketFulfillment'
import { useClickOutside } from '../useClickOutside'
import { tokenStrategyAbi, TOKEN_STRATEGY_ADDRESS } from '../tokenStrategyAbi'
import { mapCheckAttributes, trimEth } from '../utils'
import type { Attribute, CardState, CheckStruct } from '../utils'
import type { PermutationResult } from '../useAllPermutations'
import { generateSVGJS } from '../checksArtJS'
import { fromJSON } from '../usePermutationsDB'

const TOKEN_STRATEGY_URL = 'https://www.nftstrategy.fun/strategies/0x2090dc81f42f6ddd8deace0d3c3339017417b0dc'

interface TreePanelProps {
  result: PermutationResult
  ids: string[]
  onClose: () => void
  dbMode?: boolean
  hideBuy?: boolean
  marketBuy?: boolean
  likeInfo?: LikeInfo
  tokenPriceMap?: Map<string, bigint>
}

function cardProps(card: CardState, svgOverride?: string, attrsOverride?: Attribute[]) {
  return { name: card.name, svg: svgOverride ?? card.svg, attributes: attrsOverride ?? card.attributes, loading: card.loading, error: card.error }
}

export function TreePanel({ result, ids, onClose, dbMode, hideBuy, marketBuy, likeInfo, tokenPriceMap }: TreePanelProps) {
  const { def, nodeA, nodeB, nodeC, nodeD, nodeL1a, nodeL1b, nodeAbcd } = result
  const [p0, p1, p2, p3] = def.indices
  const [id0, id1, id2, id3] = def.tokenIds ?? [ids[p0], ids[p1], ids[p2], ids[p3]]

  // Lazy-load individual check SVGs + attributes (DB mode omits them from the grid query)
  const [liveSvgs, setLiveSvgs] = useState<Record<string, string>>({})
  const [liveAttrs, setLiveAttrs] = useState<Record<string, Attribute[]>>({})
  const isOpenSea = result.fromTokenWorks === false

  useEffect(() => {
    if (!supabase || !dbMode || nodeA.svg) return
    const tokenIds = [id0, id1, id2, id3].map(Number)
    supabase
      .from('all_checks')
      .select('token_id, svg, check_struct')
      .in('token_id', tokenIds)
      .then(({ data }) => {
        if (!data) return
        const svgMap: Record<string, string> = {}
        const attrsMap: Record<string, Attribute[]> = {}
        for (const row of data as { token_id: number; svg: string | null; check_struct: { seed: string } }[]) {
          const struct = { ...row.check_struct, seed: BigInt(row.check_struct.seed) } as CheckStruct
          // Market tokens have no stored SVG — generate from check_struct instead
          svgMap[String(row.token_id)] = row.svg || generateSVGJS(fromJSON(row.check_struct as Parameters<typeof fromJSON>[0]), new Map())
          attrsMap[String(row.token_id)] = mapCheckAttributes(struct)
        }
        setLiveSvgs(svgMap)
        setLiveAttrs(attrsMap)
      })
  }, [nodeA.svg, id0, id1, id2, id3])

  useEffect(() => {
    function handleKey(e: KeyboardEvent) { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [onClose])

  // ── Mint Recipe (DB mode only) ─────────────────────────────────────────────
  const { address, isConnected } = useAccount()
  const { data: balance } = useBalance({ address, query: { enabled: isConnected } })

  // Fetch individual token prices directly — 4 targeted reads, reliable regardless of App-level batch state.
  // Always enabled in dbMode: `fromTokenWorks === false` doesn't only mean
  // "genuine OpenSea/market feed row with a real total_cost snapshot" — it's
  // also how Curated marks any recipe that isn't fully on Token Works, and
  // Curated never attaches total_cost/tokenPrices at all. Without a live
  // fallback here, those rows had no price data source whatsoever.
  const pricesEnabled = !!dbMode
  const { data: tokenPrices, isLoading: pricesLoading } = useReadContracts({
    contracts: [id0, id1, id2, id3].map(id => ({
      address: TOKEN_STRATEGY_ADDRESS,
      abi: tokenStrategyAbi,
      functionName: 'nftForSale' as const,
      args: [BigInt(id)] as const,
    })),
    query: { enabled: pricesEnabled },
  })

  const quoteEnabled = !!dbMode && !hideBuy && result.fromTokenWorks !== false && !!CHECKS_RECIPE_MINTER_ADDRESS
  const { data: quote, isLoading: quoteLoading } = useReadContract({
    address: CHECKS_RECIPE_MINTER_ADDRESS,
    abi: checksRecipeMinterAbi,
    functionName: 'quote',
    args: [BigInt(id0), BigInt(id1), BigInt(id2), BigInt(id3)],
    query: { enabled: quoteEnabled },
  })

  const totalCost = quote?.[0]
  const tokenCost = quote?.[1]
  const mintFee = quote?.[2]

  function checkHref(tokenId: string, idx: number): string {
    const p = tokenPriceMap?.get(tokenId) ?? (tokenPrices?.[idx]?.result as bigint | undefined)
    if (p !== undefined && p > 0n) return TOKEN_STRATEGY_URL
    return `https://opensea.io/assets/ethereum/0x036721e5a769cc48b3189efbb9cce4471e8a48b1/${tokenId}`
  }

  function priceLabel(tokenId: string, idx: number) {
    // Genuine OpenSea/market-feed rows (useAllChecksPermutations) attach a real per-token snapshot price — prefer it
    // when present. Curated rows never populate this, so they fall through
    // to the always-live per-token read below.
    const snapshotPrice = result.tokenPrices?.[tokenId]
    if (snapshotPrice != null) return `${parseFloat(snapshotPrice.toFixed(3))} ETH`
    // tokenPriceMap from App.tsx is a fast-path (pre-fetched); local reads are the reliable fallback
    const p = tokenPriceMap?.get(tokenId) ?? (tokenPrices?.[idx]?.result as bigint | undefined)
    return p !== undefined && p > 0n ? `${trimEth(p)} ETH` : undefined
  }

  // The transaction itself lives in MintModal — this only tracks whether the
  // modal is open and, once it reports a receipt, keeps the minted state on
  // the header button and the Etherscan link below after the modal closes.
  const [mintModalOpen, setMintModalOpen] = useState(false)

  // Click anywhere outside to dismiss, matching Escape. Disabled while the
  // mint modal is open: that modal renders inside this panel's subtree, but
  // its own backdrop covers the screen, and a click on it would otherwise
  // close the panel out from under a transaction the user is mid-way through.
  const panelRef = useRef<HTMLDivElement>(null)
  useClickOutside(panelRef, onClose, !mintModalOpen)
  const [txHash, setTxHash] = useState<`0x${string}` | undefined>(undefined)
  const isMined = !!txHash

  // ── Market (OpenSea) minting ───────────────────────────────────────────────
  // Same recipe shape, different funding source: Seaport listings instead of
  // TokenStrategy. There is no on-chain quote to read, so cost only becomes
  // known once the edge function returns live fulfillment data — which is why
  // the fetch is tied to the modal being open rather than the panel.
  // `marketBuy` is the per-view opt-in; `marketMintable` is the per-row truth.
  // Both are required: a mixed-source recipe is `fromTokenWorks === false` but
  // NOT fillable by the market minter, and offering a button that always fails
  // is worse than offering none.
  const isMarketRecipe = !!dbMode && !!marketBuy && !!result.marketMintable
    && isOpenSea && !!CHECKS_MARKET_MINTER_ADDRESS
  const marketFulfillment = useMarketFulfillment(
    [id0, id1, id2, id3],
    isMarketRecipe && mintModalOpen,
  )

  const { data: marketFee } = useReadContract({
    address: CHECKS_MARKET_MINTER_ADDRESS,
    abi: checksMarketMinterAbi,
    functionName: 'serviceFee',
    query: { enabled: isMarketRecipe },
  })

  const marketTokenCost = marketFulfillment.tokenCostWei
  const marketTotal = marketTokenCost !== undefined && marketFee !== undefined
    ? marketTokenCost + marketFee
    : undefined

  // A market recipe has no on-chain quote, so before the modal opens the only
  // cost available is the hourly snapshot. That is close enough to warn a user
  // they cannot afford it — the exact figure appears in the modal once the
  // live fulfillment lands.
  const marketSnapshotWei = isMarketRecipe && result.total_cost != null
    ? parseEther(result.total_cost.toFixed(9))
    : undefined
  const marketRequired = marketSnapshotWei !== undefined && marketFee !== undefined
    ? marketSnapshotWei + marketFee
    : undefined
  const marketInsufficient = !!isConnected && !!balance && marketRequired !== undefined
    && balance.value < marketRequired
  const marketShortfall = marketInsufficient && balance && marketRequired !== undefined
    ? marketRequired - balance.value
    : undefined

  const tokensNotListed = tokenCost !== undefined && tokenCost === 0n
  const insufficientBalance = isConnected && !!balance && !!totalCost && balance.value < totalCost
  const ethShortfall = insufficientBalance && balance && totalCost ? totalCost - balance.value : undefined

  // Minting is only ever possible for Token Works checks — everywhere else
  // (Search, OpenSea/market feed, curated outputs mixing non-Token-Works
  // tokens) we only ever show an informational listed-count/cost readout,
  // no action.
  const isMintable = !!dbMode && !hideBuy && result.fromTokenWorks !== false && !!CHECKS_RECIPE_MINTER_ADDRESS

  // Quoting/minting (or showing a recipe cost) only makes sense once all 4
  // leaf tokens are individually listed — otherwise show how many are.
  //
  // The genuine OpenSea/market feed's own query (useAllChecksPermutations)
  // already filters to `is_all_listed = true` at read time, so a row that
  // actually carries `result.total_cost` is guaranteed fully listed at
  // snapshot time — trust that instead of re-deriving a live count (which
  // uses `all_checks.eth_price`, refreshed on a separate schedule and can
  // drift null between snapshots). But `fromTokenWorks === false` alone
  // isn't a reliable signal of that guarantee — Curated sets it on any
  // recipe mixing non-Token-Works tokens too, and never attaches
  // total_cost, so those rows must fall back to the same live per-leaf
  // check as Search.
  const hasMarketSnapshot = isOpenSea && result.total_cost != null
  // TokenStrategy reads say nothing about an OpenSea listing, so for a
  // known all-market recipe they would count 0/4 and wrongly disable the
  // button. Those rows are listed by construction — whether a listing is
  // still live is settled by the fulfillment fetch at mint time, which is
  // the only source that can actually answer it.
  const marketListed = hasMarketSnapshot || !!result.marketMintable
  const pricesStillLoading = pricesEnabled && pricesLoading && !marketListed
  const listedCount = marketListed
    ? 4
    : [id0, id1, id2, id3].reduce(
        (count, tid, idx) => count + (priceLabel(tid, idx) ? 1 : 0), 0
      )
  const allListed = listedCount === 4

  const nonMintCostDisplay = (() => {
    if (!allListed) return undefined
    if (hasMarketSnapshot) return result.total_cost!.toFixed(3)
    const prices = [id0, id1, id2, id3].map(
      (tid, idx) => tokenPriceMap?.get(tid) ?? (tokenPrices?.[idx]?.result as bigint | undefined)
    )
    const validPrices = prices.filter((p): p is bigint => p !== undefined && p > 0n)
    if (validPrices.length !== 4) return undefined
    return trimEth(validPrices.reduce((sum, p) => sum + p, 0n))
  })()

  const buttonLabel = (() => {
    if (pricesStillLoading) return 'Loading…'
    if (!allListed) return `${listedCount}/4 tokens listed`
    // Market recipes have no on-chain quote — the header shows the snapshot
    // cost, and the live figure arrives in the modal.
    if (isMarketRecipe) {
      if (isMined) return `✓ Minted #${id0}`
      return nonMintCostDisplay != null
        ? `Mint Recipe (${nonMintCostDisplay} ETH)`
        : 'Mint Recipe'
    }
    // Disconnected deliberately falls through to the priced label rather than
    // returning a connect prompt: `quote`'s enabled flag doesn't include
    // isConnected, so wagmi resolves it through the public client and the
    // price is real without a wallet. The connect prompt moves to the tooltip.
    if (quoteLoading) return 'Loading price…'
    if (tokensNotListed) return 'Tokens not available'
    if (isMined) return `✓ Minted #${id0}`
    if (totalCost) return `Mint Recipe (${trimEth(totalCost)} ETH)`
    return 'Mint Recipe'
  })()

  // Disconnected stays clickable — clicking opens the wallet modal, and the
  // tooltip says so. tokensNotListed sits outside the isConnected group: it
  // comes from the wallet-independent quote, and now that a disconnected user
  // can read "Tokens not available" on the button, that label shouldn't invite
  // a click. The rest are genuinely wallet-dependent.
  // Being short of ETH deliberately does NOT disable either button. The modal
  // is where the real cost breakdown lives, and refusing to open it means a
  // user who cannot afford a recipe cannot even find out what it costs. The
  // modal's own Confirm stays disabled and shows the shortfall, so nothing can
  // be signed by accident.
  const buttonDisabled = isMarketRecipe
    // No quote to wait on and no total to compare a balance against yet, so
    // the market button only gates on the things already known here.
    ? pricesStillLoading || !allListed || mintModalOpen || isMined
    : pricesStillLoading || !allListed || tokensNotListed || mintModalOpen || (isConnected && (quoteLoading || isMined || !totalCost))

  async function handleMintOrConnect() {
    if (!allListed) return
    if (!isConnected) {
      const { openWalletModal } = await import('../appkit')
      await openWalletModal('Connect')
      return
    }
    setMintModalOpen(true)
  }

  return (
    <div className="tree-panel" ref={panelRef}>
      <div className="tree-panel-header">
        <div className="tree-panel-header-content">
          <span className="tree-panel-header-label">Recipe</span>
          <div className="tree-panel-header-ids">
            <span className="tree-panel-id-chip">#{id0}</span>
            <span className="tree-panel-id-chip">#{id1}</span>
            <span className="tree-panel-header-sep">+</span>
            <span className="tree-panel-id-chip">#{id2}</span>
            <span className="tree-panel-id-chip">#{id3}</span>
          </div>
          {likeInfo?.curatorLabel && (
            <div className="tree-panel-curator" title={likeInfo.firstCurator}>
              Curated by <span className="tree-panel-curator-name">{likeInfo.curatorLabel}</span>
            </div>
          )}
        </div>
        <div className="tree-panel-header-actions">
          {isMintable || isMarketRecipe ? (
            <span className="tree-panel__mint-btn-wrap">
              <button
                className="tree-panel__mint-button"
                disabled={buttonDisabled}
                onClick={handleMintOrConnect}
              >
                {buttonLabel}
              </button>
              <div className={`tree-panel__mint-tooltip${(isMarketRecipe ? marketInsufficient : insufficientBalance) ? ' tree-panel__mint-tooltip--warning' : ''}`}>
                {!isConnected
                  ? 'Connect wallet to mint'
                  : isMarketRecipe
                    ? marketShortfall !== undefined
                      ? `Need ~${trimEth(marketShortfall)} more ETH`
                      : `Bought from OpenSea listings${marketFee !== undefined ? ` — includes a flat ${trimEth(marketFee)} ETH fee` : ''}`
                    : insufficientBalance && ethShortfall
                      ? `Need ${trimEth(ethShortfall)} more ETH`
                      : mintFee !== undefined
                        ? `All minting includes a flat ${trimEth(mintFee)} ETH fee`
                        : 'All minting includes a flat fee'}
              </div>
            </span>
          ) : (
            <span className="tree-panel__cost-badge">
              {pricesStillLoading
                ? 'Loading…'
                : allListed
                  ? (nonMintCostDisplay != null ? `Recipe cost: ${nonMintCostDisplay} ETH` : 'Recipe cost: —')
                  : `${listedCount}/4 tokens listed`}
            </span>
          )}
          {likeInfo && (
            <span className={likeInfo.canLike === false ? 'tree-panel-like-wrap--no-connect' : undefined}>
            <button
              className={`tree-panel-like-btn${likeInfo.isLiked ? ' tree-panel-like-btn--liked' : ''}`}
              onClick={likeInfo.onLike}
              aria-label={likeInfo.canLike === false ? 'Connect wallet to curate' : likeInfo.isLiked ? 'Unlike' : 'Like'}
            >
              {likeInfo.isLiked ? '♥' : '♡'}
              {!!likeInfo.likeCount && (
                <span className="tree-panel-like-count">{likeInfo.likeCount}</span>
              )}
            </button>
            </span>
          )}
          <button className="tree-panel-close" onClick={onClose} aria-label="Close">✕</button>
        </div>
      </div>

      <div className="tree-panel-body">
        <div className="tree-layout">
          {/* Row 0: two leaf pairs */}
          <div className="tree-row-leaves">
            <div className="tree-branch">
              <div className="tree-branch-pair">
                <CheckCard compact hideAttrs tooltip label="Keeper" sublabel={priceLabel(id0, 0)} href={checkHref(id0, 0)} {...cardProps(nodeA, liveSvgs[id0], liveAttrs[id0])} />
                <CheckCard compact hideAttrs tooltip label="Burn"   sublabel={priceLabel(id1, 1)} href={checkHref(id1, 1)} {...cardProps(nodeB, liveSvgs[id1], liveAttrs[id1])} />
              </div>
              <div className="tree-connector-v" />
              <CheckCard compact hideAttrs tooltip label="Composition" {...cardProps(nodeL1a)} />
              <div className="tree-connector-v" />
            </div>
            <div className="tree-branch">
              <div className="tree-branch-pair">
                <CheckCard compact hideAttrs tooltip label="Keeper" sublabel={priceLabel(id2, 2)} href={checkHref(id2, 2)} {...cardProps(nodeC, liveSvgs[id2], liveAttrs[id2])} />
                <CheckCard compact hideAttrs tooltip label="Burn"   sublabel={priceLabel(id3, 3)} href={checkHref(id3, 3)} {...cardProps(nodeD, liveSvgs[id3], liveAttrs[id3])} />
              </div>
              <div className="tree-connector-v" />
              <CheckCard compact hideAttrs tooltip label="Composition" {...cardProps(nodeL1b)} />
              <div className="tree-connector-v" />
            </div>
          </div>

          {/* Horizontal merge connector */}
          <div className="tree-connector-merge" />

          {/* Final result — attributes in hover tooltip */}
          <CheckCard label="Final Composite" {...cardProps(nodeAbcd)} />
        </div>

        {dbMode && !hideBuy && result.fromTokenWorks !== false && !!CHECKS_RECIPE_MINTER_ADDRESS && (
          <div className="tree-panel__mint">
            {isMined && txHash && (
              <a
                className="tree-panel__tx-link"
                href={`https://evm.now/tx/${txHash}`}
                target="_blank"
                rel="noreferrer"
              >
                View on evm.now ↗
              </a>
            )}
          </div>
        )}

      </div>

      {/* Market recipes open the modal immediately — costs are unknown until
          the fulfillment fetch returns, so the modal itself shows that wait. */}
      {mintModalOpen && isMarketRecipe && (
        <MintModal
          ids={[id0, id1, id2, id3]}
          totalCost={marketTotal ?? 0n}
          tokenCost={marketTokenCost ?? 0n}
          fee={marketFee ?? 0n}
          abcdSvg={nodeAbcd.svg}
          balanceWei={balance?.value}
          market={marketFulfillment}
          onMinted={setTxHash}
          onClose={() => setMintModalOpen(false)}
        />
      )}

      {mintModalOpen && !isMarketRecipe && totalCost !== undefined && tokenCost !== undefined && mintFee !== undefined && (
        <MintModal
          ids={[id0, id1, id2, id3]}
          totalCost={totalCost}
          tokenCost={tokenCost}
          fee={mintFee}
          abcdSvg={nodeAbcd.svg}
          balanceWei={balance?.value}
          onMinted={setTxHash}
          onClose={() => setMintModalOpen(false)}
        />
      )}
    </div>
  )
}
