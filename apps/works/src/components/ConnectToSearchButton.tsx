// apps/works/src/components/ConnectToSearchButton.tsx
//
// The disconnected-visitor gate shared by the Search tabs and the Patterns
// tab. Both pages render their full form to logged-out visitors — only
// running a query is gated — so this replaces the submit button rather than
// the page, and carries the pricing disclosure with it: a tooltip on the
// button itself (no separate ⓘ), plus a persistent line for touch users who
// never get a hover.
import { useCallback } from 'react'
import { usePricing, type ActionType } from '../usePricing'

interface ConnectToSearchButtonProps {
  // Which charge this button is standing in front of — decides whether the
  // tooltip quotes the search or the pattern-query price.
  action: Extract<ActionType, 'search_query' | 'pattern_query'>
}

export function ConnectToSearchButton({ action }: ConnectToSearchButtonProps) {
  const { prices } = usePricing()

  const handleConnect = useCallback(async () => {
    const { openWalletModal } = await import('../appkit')
    await openWalletModal('Connect')
  }, [])

  // usePricing initialises to 0 and fills in from pricing_config, so the
  // figures are omitted until they've actually loaded rather than briefly
  // promising a free search.
  const actionPrice = prices[action]
  const noun = action === 'pattern_query' ? 'a pattern query' : 'a search'
  const tooltip = actionPrice > 0
    ? `Running ${noun} costs ${actionPrice} credits, and opening a recipe costs ${prices.recipe_view}. Credits are $1 each, bought with ETH in $10/$25/$50 packs once your wallet is connected.`
    : `Running ${noun} costs credits, bought with ETH once your wallet is connected. Browsing and setting filters is free.`

  const tipId = `connect-credits-tip-${action}`

  return (
    <div className="connect-to-search">
      {/* Deliberately never disabled: with no wallet there's nothing to
          validate the form against yet, and the button's only job here is to
          open the connect modal. The tooltip hangs off :focus-within rather
          than a tabIndex on the wrapper, which would double the tab stop. */}
      <span className="searchpage__submit-wrap">
        <button
          type="button"
          className="searchpage__submit"
          onClick={handleConnect}
          aria-describedby={tipId}
        >
          Connect wallet to search →
        </button>
        <span className="info-tooltip" id={tipId} role="tooltip">
          {tooltip}
        </span>
      </span>
      <div className="searchpage__credits-note">
        Search costs credits. Connect a wallet to buy them.
      </div>
    </div>
  )
}
