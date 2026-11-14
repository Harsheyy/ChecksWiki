/* Both addresses are the ones the rest of the codebase already uses — the
 * originals from the Checks VV contract, editions from apps/checkmath/tiers.ts.
 * OpenSea resolves /assets/ethereum/<contract> to the collection page, so
 * neither link depends on a collection slug that could be renamed. The
 * contract opens on evm.now, Jalil's explorer. */
const ORIGINALS = '0x036721e5a769cc48b3189efbb9cce4471e8a48b1'
const EDITIONS = '0x34eebee6942d8def3c125458d1a86e0a897fd6f9'

const LINKS = [
  { label: 'Originals on OpenSea', href: `https://opensea.io/assets/ethereum/${ORIGINALS}` },
  { label: 'Editions on OpenSea', href: `https://opensea.io/assets/ethereum/${EDITIONS}` },
  { label: 'Contract on evm.now', href: `https://evm.now/address/${ORIGINALS}` },
]

export function CollectionLinks() {
  return (
    <nav className="collection-links" aria-label="Collection">
      <span className="collection-links-h">THE COLLECTION</span>
      {LINKS.map(l => (
        <a key={l.href} href={l.href} target="_blank" rel="noopener noreferrer">
          {l.label} ↗
        </a>
      ))}
    </nav>
  )
}
