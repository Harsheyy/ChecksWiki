import { marketUrl } from '../tiers'

interface CheapestSingleProps {
  price: number | null
  tokenId: number | null
  /** Held by TokenStrategy: bought through Token Works, not listed on OpenSea. */
  isTokenWorks: boolean
  svg?: string
}

export function CheapestSingle({ price, tokenId, isTokenWorks, svg }: CheapestSingleProps) {
  if (price === null || tokenId === null) {
    return <p className="cm-empty">No single is listed right now.</p>
  }

  const venue = isTokenWorks ? 'Token Works' : 'OpenSea'

  return (
    <a
      className="cm-single"
      href={marketUrl({ tokenId, collection: 'checks-vv', tokenWorks: isTokenWorks })}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Check #${tokenId}, ${price.toFixed(3)} ETH — view on ${venue} (opens in a new tab)`}
    >
      {/* Price first, so it lands on the same line as the composition total in
       * the column beside it and the two figures can be read against each
       * other without scanning down. */}
      <span className="cm-single-meta">
        <span className="cm-single-price">{price.toFixed(3)} ETH</span>
        <span className="cm-single-id">
          Check #{tokenId}
          {isTokenWorks ? ' — on Token Works' : ''}
        </span>
      </span>
      <span className="cm-single-image">
        {svg ? <span dangerouslySetInnerHTML={{ __html: svg }} /> : null}
      </span>
    </a>
  )
}
