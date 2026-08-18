import { formatEth } from '../data/format'

interface CheckCardProps {
  tokenId: number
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
export function CheckCard({ tokenId, svg, priceWei, source, size = 'sm' }: CheckCardProps) {
  return (
    <div className={`check-card check-card--${size}`}>
      {/* The artwork is decorative: the price and id beneath it carry
        * everything a screen reader needs, and a Check's SVG is 60 nested
        * shapes with no text. */}
      <div className="check-card-art" aria-hidden="true">
        {svg ? <span dangerouslySetInnerHTML={{ __html: svg }} /> : <span className="check-card-empty" />}
      </div>
      {/* Price leads, id follows. What someone is deciding on when they read a
        * bag of sixty checks is what each one costs; the token id is how they
        * look it up afterwards. The tier is gone — every card in a rung shares
        * it, so repeating it sixty times said nothing. */}
      <div className="check-card-meta">
        {priceWei !== undefined ? (
          <span className="check-card-price">{formatEth(priceWei, 3)} ETH</span>
        ) : (
          <span className="check-card-price">#{tokenId}</span>
        )}
      </div>
      <div className="check-card-sub">
        {priceWei !== undefined && <span>#{tokenId}</span>}
        {source === 'tokenworks' && <span className="check-card-src">TW</span>}
      </div>
    </div>
  )
}
