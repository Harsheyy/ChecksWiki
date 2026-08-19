// apps/works/src/components/MintModal.tsx
//
// The confirm-and-track surface for ChecksRecipeMinter.mintRecipe. Before this
// existed the entire flow was communicated by the label on an 11px header
// button — "Confirm in wallet…" -> "Minting recipe…" -> "✓ Minted" — with the
// Etherscan link appearing only *after* the receipt landed, so the minutes
// where a user actually wants that link had none. Errors were invisible: the
// write hook's `error` was never read, so a revert or a wallet rejection just
// reset the button with no explanation.
//
// This owns the write now. TreePanel opens it and is told the hash on success
// so its header button and existing Etherscan link keep working after close.
import { useEffect } from 'react'
import { useWriteContract, useWaitForTransactionReceipt } from 'wagmi'
import { checksRecipeMinterAbi, CHECKS_RECIPE_MINTER_ADDRESS } from '../checksRecipeMinterAbi'
import { checksMarketMinterAbi, CHECKS_MARKET_MINTER_ADDRESS } from '../checksMarketMinterAbi'
import type { MarketFulfillment } from '../useMarketFulfillment'
import { trimEth } from '../utils'
import { Confetti } from './Confetti'

export type MintPhase = 'preparing' | 'review' | 'signing' | 'mining' | 'success'

interface MintModalProps {
  ids: [string, string, string, string]
  totalCost: bigint
  tokenCost: bigint
  fee: bigint
  abcdSvg?: string
  balanceWei?: bigint
  onMinted: (hash: `0x${string}`) => void
  onClose: () => void
  /** Present for OpenSea recipes. Its calldata is fetched live at mint time,
   *  so the modal opens in a `preparing` phase while that resolves — the
   *  Token Works path has an on-chain `quote` and needs no such step. */
  market?: MarketFulfillment
  /** Holds the modal in `preparing` for a cost the caller is still fetching
   *  (the Token Works `quote`), so a mint opened straight from a card doesn't
   *  have to wait behind a closed modal for its price. */
  preparing?: boolean
  /** Suppresses the four token ids. Set when the mint was started from the
   *  locked panel: the buyer is paying for the composite, not for the recipe,
   *  and printing the ids here would hand over the thing they didn't buy.
   *  The ids still travel in the transaction the wallet shows — this is about
   *  not selling something the app then gives away. */
  hideIds?: boolean
}

// viem wraps the provider's 4001 into a named error; treat it as "changed my
// mind", which is not a failure worth a red box.
function isUserRejection(err: unknown): boolean {
  if (!err) return false
  const name = (err as { name?: string }).name ?? ''
  const message = (err as { message?: string }).message ?? ''
  return name === 'UserRejectedRequestError'
    || /user rejected|user denied/i.test(message)
}

function shortHash(hash: string): string {
  return `${hash.slice(0, 10)}…${hash.slice(-8)}`
}

export function MintModal({
  ids, totalCost, tokenCost, fee, abcdSvg, balanceWei,
  onMinted, onClose, market, preparing, hideIds,
}: MintModalProps) {
  const [id0, id1, id2, id3] = ids

  const { writeContract, data: writeHash, isPending: isSigning, error: writeError, reset } = useWriteContract()
  const { isLoading: isMining, isSuccess: isMined } = useWaitForTransactionReceipt({ hash: writeHash })

  const txHash = writeHash

  const phase: MintPhase =
    isMined ? 'success'
    : isMining ? 'mining'
    : isSigning ? 'signing'
    // Only before a transaction exists — once signing starts, a late
    // re-fetch must not drag the modal backwards.
    : (market?.fetching || preparing) ? 'preparing'
    : 'review'

  // A rejection returns quietly to review; anything else is a real failure the
  // user needs to read.
  const rejected = isUserRejection(writeError)
  const errorMessage = writeError && !rejected
      ? (writeError as { shortMessage?: string }).shortMessage ?? writeError.message
      // A failed calldata fetch is the market path's most likely failure —
      // usually a listing that sold since the last price sync.
      : market?.error || undefined

  const inFlight = phase === 'signing' || phase === 'mining'
  const insufficient = balanceWei !== undefined && balanceWei < totalCost

  // Report the hash upward once, when it lands.
  useEffect(() => {
    if (phase === 'success' && txHash) onMinted(txHash)
    // onMinted is a parent setState wrapper; re-firing on identity change would
    // loop. Hash + phase are the real trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, txHash])

  // Escape closes, but never mid-transaction — a signed tx must not end up
  // orphaned behind a dismissed modal.
  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape' && !inFlight) onClose()
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [onClose, inFlight])

  function handleConfirm() {
    if (preparing) return
    if (market) {
      if (!CHECKS_MARKET_MINTER_ADDRESS) return
      if (!market.seaport || !market.calls?.length || !market.values?.length) return
      writeContract({
        address: CHECKS_MARKET_MINTER_ADDRESS,
        abi: checksMarketMinterAbi,
        functionName: 'mintRecipe',
        args: [
          market.seaport,
          market.calls,
          market.values,
          BigInt(id0), BigInt(id1), BigInt(id2), BigInt(id3),
          // The fee shown in the breakdown is the ceiling we accept. If the
          // owner raised it between this read and the transaction landing,
          // the contract reverts rather than quietly charging more.
          fee,
        ],
        value: totalCost,
      })
      return
    }

    if (!CHECKS_RECIPE_MINTER_ADDRESS) return
    writeContract({
      address: CHECKS_RECIPE_MINTER_ADDRESS,
      abi: checksRecipeMinterAbi,
      functionName: 'mintRecipe',
      args: [BigInt(id0), BigInt(id1), BigInt(id2), BigInt(id3)],
      value: totalCost,
    })
  }

  const canConfirm = preparing
    ? false
    : market
      ? Boolean(market.seaport && market.calls?.length && market.values?.length)
      : true

  const heading = phase === 'success' ? 'Minted' : phase === 'mining' ? 'Minting…' : 'Mint Recipe'

  return (
    <div className="mint-modal-overlay" onClick={() => { if (!inFlight) onClose() }}>
      <div className="mint-modal" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={heading}>
        {phase === 'success' && <Confetti />}

        <div className="mint-modal__header">
          <h3 className="mint-modal__title">
            {heading}
          </h3>
          {!inFlight && (
            <button type="button" className="mint-modal__close" onClick={onClose} aria-label="Close">✕</button>
          )}
        </div>

        {abcdSvg && (
          <div className="mint-modal__art" dangerouslySetInnerHTML={{ __html: abcdSvg }} />
        )}

        {!hideIds && (
          <div className="mint-modal__ids">
            <span className="mint-modal__id">#{id0}</span>
            <span className="mint-modal__id">#{id1}</span>
            <span className="mint-modal__sep">+</span>
            <span className="mint-modal__id">#{id2}</span>
            <span className="mint-modal__id">#{id3}</span>
          </div>
        )}

        {/* `totalCost > 0` matters for the market path: if the fulfillment
            fetch failed there is no cost to show, and rendering a 0.000 ETH
            breakdown next to an error would be actively misleading. */}
        {phase === 'review' && totalCost > 0n && (
          <>
            <dl className="mint-modal__costs">
              <div className="mint-modal__cost-row">
                <dt>Tokens</dt><dd>{trimEth(tokenCost)} ETH</dd>
              </div>
              <div className="mint-modal__cost-row">
                <dt>Mint fee</dt><dd>{trimEth(fee)} ETH</dd>
              </div>
              <div className="mint-modal__cost-row mint-modal__cost-row--total">
                <dt>Total</dt><dd>{trimEth(totalCost)} ETH</dd>
              </div>
            </dl>
            {balanceWei !== undefined && (
              <p className={`mint-modal__balance${insufficient ? ' mint-modal__balance--short' : ''}`}>
                {insufficient
                  ? `Need ${trimEth(totalCost - balanceWei)} more ETH — balance ${trimEth(balanceWei)} ETH`
                  : `Balance: ${trimEth(balanceWei)} ETH`}
              </p>
            )}
          </>
        )}

        {phase === 'preparing' && (
          <p className="mint-modal__status">
            <span className="mint-modal__spinner" aria-hidden="true" />
            {market ? 'Checking the listings are still live…' : 'Fetching the current price…'}
          </p>
        )}

        {phase === 'signing' && (
          <p className="mint-modal__status">
            <span className="mint-modal__spinner" aria-hidden="true" />
            Confirm the transaction in your wallet…
          </p>
        )}

        {phase === 'mining' && (
          <p className="mint-modal__status">
            <span className="mint-modal__spinner" aria-hidden="true" />
            Waiting for the transaction to confirm…
          </p>
        )}

        {phase === 'success' && (
          <p className="mint-modal__success">✓ Minted #{id0}</p>
        )}

        {/* The link is live from the moment a hash exists — the whole point of
            the modal is that the pending minutes have somewhere to look. */}
        {txHash && (
          <a className="mint-modal__tx" href={`https://etherscan.io/tx/${txHash}`} target="_blank" rel="noreferrer">
            {shortHash(txHash)} — View on Etherscan ↗
          </a>
        )}

        {errorMessage && (
          <p className="mint-modal__error">{errorMessage}</p>
        )}

        <div className="mint-modal__actions">
          {phase === 'review' && (
            <>
              {errorMessage ? (
                <button
                  type="button"
                  className="mint-modal__confirm"
                  onClick={() => {
                    reset()
                    // A market failure means the calldata is stale or the
                    // listings moved — re-fetch rather than resubmitting the
                    // same payload, which would fail identically.
                    if (market?.error) market.retry()
                    else handleConfirm()
                  }}
                >
                  Try again
                </button>
              ) : (
                <button
                  type="button"
                  className="mint-modal__confirm"
                  disabled={
                    insufficient
                    || !canConfirm
                    || (market ? !CHECKS_MARKET_MINTER_ADDRESS : !CHECKS_RECIPE_MINTER_ADDRESS)
                  }
                  onClick={handleConfirm}
                >
                  Confirm &amp; Mint ({trimEth(totalCost)} ETH)
                </button>
              )}
              <button type="button" className="mint-modal__cancel" onClick={onClose}>Cancel</button>
            </>
          )}
          {phase === 'preparing' && (
            <button type="button" className="mint-modal__cancel" onClick={onClose}>Cancel</button>
          )}
          {phase === 'success' && (
            <button type="button" className="mint-modal__confirm" onClick={onClose}>Done</button>
          )}
        </div>
      </div>
    </div>
  )
}
