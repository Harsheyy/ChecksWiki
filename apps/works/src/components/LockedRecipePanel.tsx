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
  onRetry: () => void
  onClose: () => void
}

export function LockedRecipePanel({
  reason, priceCredits, errorMessage, onConnect, onBuyCredits, onRetry, onClose,
}: LockedRecipePanelProps) {
  const credits = `${priceCredits} credit${priceCredits === 1 ? '' : 's'}`

  const panelRef = useRef<HTMLDivElement>(null)
  useClickOutside(panelRef, onClose)

  useEffect(() => {
    function handleKey(e: KeyboardEvent) { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [onClose])

  const { body, cta, action } = reason === 'needs-wallet'
    ? {
        // Leads with what the user gets, then names what stays free, so the
        // gate reads as a boundary rather than a wall.
        body: `Unlock this recipe for ${credits}. Recipes on the Token Works feed are always free to open.`,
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
        <button type="button" className="locked-panel__cta" onClick={action}>
          {cta}
        </button>
        {reason === 'needs-wallet' && (
          <p className="locked-panel__note">
            Browsing every feed stays free — credits cover opening a specific recipe.
          </p>
        )}
      </div>
    </div>
  )
}
