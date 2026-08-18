import { formatEth } from '../data/format'
import type { Tier } from '../data/types'

interface CheckCardProps {
  tokenId: number
  tier: Tier
  svg?: string
  priceWei?: bigint
  source?: 'opensea' | 'tokenworks'
  size?: 'sm' | 'lg'
}

/**
 * One check: its artwork, its id, and what it costs.
 *
 * The SVG is the real one from `all_checks`. When it has not arrived yet the
 * card holds its space with an empty frame rather than collapsing, so a grid
 * of 54 does not reflow as images stream in.
 */
export function CheckCard({ tokenId, tier, svg, priceWei, source, size = 'sm' }: CheckCardProps) {
  return (
    <div className={`check-card check-card--${size}`}>
      {/* The artwork is decorative: the id, tier and price beneath it carry
        * everything a screen reader needs, and a Check's SVG is 60 nested
        * shapes with no text. */}
      <div className="check-card-art" aria-hidden="true">
        {svg ? <span dangerouslySetInnerHTML={{ __html: svg }} /> : <span className="check-card-empty" />}
      </div>
      {/* Two fixed rows: id and price, then tier and venue. A single flex row
        * with margin-auto re-wrapped differently per card, which made a grid of
        * 60 look ragged. */}
      <div className="check-card-meta">
        <span className="check-card-id">#{tokenId}</span>
        {priceWei !== undefined && (
          <span className="check-card-price">{formatEth(priceWei, 3)} Ξ</span>
        )}
      </div>
      <div className="check-card-sub">
        <span>{tier === 1 ? 'single' : `${tier}-check`}</span>
        {source === 'tokenworks' && <span className="check-card-src">TW</span>}
      </div>
    </div>
  )
}
