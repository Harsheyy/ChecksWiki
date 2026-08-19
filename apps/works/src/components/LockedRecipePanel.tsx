// apps/works/src/components/LockedRecipePanel.tsx
//
// Shown in place of TreePanel when a recipe view was not paid for.
//
// Deliberately renders NO recipe data — not blurred, not hidden, not present.
// A blurred TreePanel would look the same while putting the token ids, the
// tree and the costs in the DOM behind one removable CSS class, and it would
// fire the panel's Supabase queries and contract reads for someone who has not
// paid. The actual lock is server-side, where credits are charged; this is just
// the explanation.
//
// The CTA is the reason this exists rather than a banner: a wallet modal that
// opens by itself on a card click is an ambush, but one behind a button the
// user chose to press is not.
import { useEffect, useRef } from 'react'
import { CHECKS_PATH } from '../checksArtJS'
import { useClickOutside } from '../useClickOutside'

export type LockReason = 'needs-wallet' | 'needs-credits' | 'error'

interface LockedRecipePanelProps {
  reason: LockReason
  priceCredits: number
  /** Present when `reason` is 'error' — the charge failed for some other cause. */
  errorMessage?: string
  onConnect: () => void
  onBuyCredits: (actionType: 'recipe_view', priceCredits: number) => void
  /** Buy the composite itself instead of the recipe behind it — omitted when
   *  no minter can fill this row, so the button never promises a mint that
   *  would revert. */
  onBuyComposite?: () => void
  /** Snapshot cost of the composite in ETH, when one is known. Excludes the
   *  mint fee, which is why the button reads "from" — the exact total lands in
   *  the mint modal. */
  buyPriceEth?: number | null
  onRetry: () => void
  onClose: () => void
  /** False while the mint modal is open over this panel: that modal is a
   *  sibling in the DOM, so an outside-click or Escape aimed at it would
   *  otherwise dismiss the panel out from under a transaction. */
  dismissible?: boolean
}

export function LockedRecipePanel({
  reason, priceCredits, errorMessage, onConnect, onBuyCredits,
  onBuyComposite, buyPriceEth, onRetry, onClose, dismissible = true,
}: LockedRecipePanelProps) {
  const credits = `${priceCredits} credit${priceCredits === 1 ? '' : 's'}`

  const panelRef = useRef<HTMLDivElement>(null)
  useClickOutside(panelRef, onClose, dismissible)

  useEffect(() => {
    if (!dismissible) return
    function handleKey(e: KeyboardEvent) { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [onClose, dismissible])

  const { body, cta, action } = reason === 'needs-wallet'
    ? {
        // Just the ask. What stays free is the footnote's job — keeping it
        // out of the headline leaves one clear sentence to act on.
        body: `Unlock this recipe for ${credits}.`,
        cta: 'Connect wallet',
        action: onConnect,
      }
    : reason === 'needs-credits'
      ? {
          body: `Unlocking this recipe costs ${credits}. Your balance is too low.`,
          cta: 'Buy credits',
          action: () => onBuyCredits('recipe_view', priceCredits),
        }
      : {
          body: errorMessage || "That didn't go through. Nothing was charged.",
          cta: 'Try again',
          action: onRetry,
        }

  return (
    <div className="tree-panel locked-panel" ref={panelRef}>
      <div className="tree-panel-header">
        <div className="tree-panel-header-content">
          <span className="tree-panel-header-label">Recipe</span>
        </div>
        <div className="tree-panel-header-actions">
          <button className="tree-panel-close" onClick={onClose} aria-label="Close">✕</button>
        </div>
      </div>

      <div className="locked-panel__body">
        <svg className="locked-panel__glyph" viewBox="0 0 36 36" aria-hidden="true">
          {/* evenodd knocks the tick out of the disc — the same shape the
              on-chain art draws; nonzero fills it to a featureless blob. */}
          <path d={CHECKS_PATH} fillRule="evenodd" />
        </svg>
        <p className="locked-panel__message">{body}</p>
        <div className="locked-panel__actions">
          <button type="button" className="locked-panel__cta" onClick={action}>
            {cta}
          </button>
          {/* Only in the needs-credits state: the wallet is connected there,
              which minting requires, and it is the one case where the user has
              already decided they want this output. */}
          {reason === 'needs-credits' && onBuyComposite && (
            <button type="button" className="locked-panel__cta locked-panel__cta--secondary" onClick={onBuyComposite}>
              {buyPriceEth != null
                ? `Buy this composite (from ${buyPriceEth.toFixed(3)} ETH)`
                : 'Buy this composite'}
            </button>
          )}
        </div>
        {reason === 'needs-credits' && onBuyComposite && (
          <p className="locked-panel__note">
            Mints the output straight to your wallet. The recipe stays locked.
          </p>
        )}
        {reason === 'needs-wallet' && (
          <p className="locked-panel__note">
            Browsing every feed is free, and Token Works recipes are always free to open.
          </p>
        )}
      </div>
    </div>
  )
}
