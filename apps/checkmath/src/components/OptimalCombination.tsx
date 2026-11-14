import { useId, useState } from 'react'
import type { CombinationVariant } from '../useCheckmathSnapshot'
import { groupIntoTiers, marketUrl, tierCountLabel, tierLabel } from '../tiers'

export type VariantKey = 'noEditions' | 'withEditions'

interface OptimalCombinationProps {
  withEditions: CombinationVariant
  noEditions: CombinationVariant
  variant: VariantKey
  onVariantChange: (variant: VariantKey) => void
  checksSvgByTokenId: Map<number, string>
  editionsImageByTokenId: Map<number, string>
  /** Tier key lit on the unit board; hovering a tier lights it there too. */
  highlightKey?: string | null
  onTierHover?: (key: string | null) => void
}

/**
 * The build side of buy-vs-compose, in two variants.
 *
 * Editions are a separate, non-mergeable collection. Pooling them in as
 * weight-1 pieces is a fair read of the market, but not a plan anyone can
 * execute: an Edition has to be minted into a Checks Original first, a step
 * the combination never models. So the default position is the Editions-free
 * number — the honest answer to "the cheapest way to own a Check" — and the
 * Editions view is opt-in.
 *
 * The toggle is card-local on purpose. The history chart below keeps plotting
 * the with-Editions series regardless (its pool is a superset, so it is the
 * lower of the two every single day, which is what keeps that line
 * continuous across its full history).
 */
export function OptimalCombination({
  withEditions,
  noEditions,
  variant,
  onVariantChange,
  checksSvgByTokenId,
  editionsImageByTokenId,
  highlightKey = null,
  onTierHover,
}: OptimalCombinationProps) {
  // Multi-open: comparing two tiers side by side is the whole reason to open
  // one, so opening a second no longer closes the first.
  const [openTiers, setOpenTiers] = useState<ReadonlySet<string>>(() => new Set())
  const panelIdBase = useId()

  const active = variant === 'withEditions' ? withEditions : noEditions
  // Both variants priced and equal means no Edition was cheap enough to be
  // selected this hour. Saying so beats showing the same number twice and
  // letting the reader wonder if the toggle is broken.
  const variantsAgree =
    withEditions.totalCost !== null &&
    noEditions.totalCost !== null &&
    withEditions.totalCost === noEditions.totalCost

  const toggle = (
    <div className="cm-variant-toggle" role="group" aria-label="Editions in the combination">
      <button
        type="button"
        className="cm-variant-option"
        aria-pressed={variant === 'noEditions'}
        onClick={() => onVariantChange('noEditions')}
      >
        Checks only
      </button>
      <button
        type="button"
        className="cm-variant-option"
        aria-pressed={variant === 'withEditions'}
        onClick={() => onVariantChange('withEditions')}
      >
        With Editions
      </button>
    </div>
  )

  if (active.totalCost === null) {
    return (
      <div className="cm-combination">
        <div className="cm-combination-headline cm-combination-headline--empty">{toggle}</div>
        <p className="cm-empty">
          {variant === 'noEditions'
            ? 'No Checks-only number for this snapshot — not enough Checks are listed to compose a single without Editions.'
            : 'Not enough is listed to compose a single right now.'}
        </p>
      </div>
    )
  }

  const tiers = groupIntoTiers(active.items)

  function toggleTier(key: string) {
    setOpenTiers(prev => {
      const next = new Set(prev)
      if (!next.delete(key)) next.add(key)
      return next
    })
  }

  return (
    <div className="cm-combination">
      {/* Toggle rides the price line, right-aligned: it qualifies this number,
        * and pairing them keeps the price on the same baseline as the cheapest
        * single in the column beside it. */}
      <div className="cm-combination-headline">
        <p className="cm-combination-total">{active.totalCost.toFixed(3)} ETH</p>
        {toggle}
      </div>
      <p className="cm-combination-sub">
        {active.items.length} tokens across {tiers.length} tiers
        {variantsAgree ? ' — same either way; no Edition was cheap enough to be picked' : ''}
      </p>

      <div className="cm-tiers" onMouseLeave={() => onTierHover?.(null)}>
        {tiers.map(tier => {
          const isOpen = openTiers.has(tier.key)
          const panelId = `${panelIdBase}-${tier.key}`

          return (
            <div
              key={tier.key}
              className={`cm-tier${highlightKey === tier.key ? ' is-lit' : ''}`}
              onMouseEnter={() => onTierHover?.(tier.key)}
              onFocus={() => onTierHover?.(tier.key)}
            >
              <h4 className="cm-tier-heading">
                <button
                  type="button"
                  className="cm-tier-header"
                  aria-expanded={isOpen}
                  aria-controls={panelId}
                  onClick={() => toggleTier(tier.key)}
                >
                  <span className="cm-path-swatch" style={{ background: `var(--tier-${tier.collection === 'editions' ? 'ed' : tier.checksCount})` }} aria-hidden="true" />
                  <span className="cm-tier-name">
                    {tierCountLabel(tier.checksCount, tier.collection, tier.items.length, tier.tokenWorks)}
                  </span>
                  <span className="cm-tier-subtotal">{tier.subtotal.toFixed(3)} ETH</span>
                  <span className="cm-tier-chevron" aria-hidden="true" />
                </button>
              </h4>

              <div id={panelId} className="cm-tier-panel" hidden={!isOpen}>
                <ul className="cm-tier-items">
                  {tier.items.map(item => {
                    const image =
                      item.collection === 'editions'
                        ? editionsImageByTokenId.get(item.tokenId)
                        : checksSvgByTokenId.get(item.tokenId)
                    return (
                      <li key={`${item.collection}-${item.tokenId}`}>
                        <a
                          className="cm-tier-item"
                          href={marketUrl(item)}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`${tierLabel(item.checksCount, item.collection, item.tokenWorks)} #${item.tokenId}, ${item.ethPrice.toFixed(3)} ETH — view on ${item.tokenWorks ? 'Token Works' : 'OpenSea'} (opens in a new tab)`}
                        >
                          {image ? (
                            item.collection === 'editions' ? (
                              <img
                                className="cm-token-image"
                                src={image}
                                alt=""
                                width={40}
                                height={40}
                                loading="lazy"
                                decoding="async"
                              />
                            ) : (
                              <span
                                className="cm-token-image"
                                dangerouslySetInnerHTML={{ __html: image }}
                              />
                            )
                          ) : (
                            <span className="cm-token-image" aria-hidden="true" />
                          )}
                          <span className="cm-tier-item-id">#{item.tokenId}</span>
                          <span className="cm-tier-item-price">{item.ethPrice.toFixed(3)} ETH</span>
                        </a>
                      </li>
                    )
                  })}
                </ul>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
