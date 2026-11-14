import { NavWallet } from '@checks-wiki/shared/wallet'
import { CHECKS_PATH } from './CheckGlyph'

/* Both addresses are the ones the rest of the codebase already uses — the
 * originals from the Checks VV contract, editions from apps/checkmath/tiers.ts.
 * OpenSea resolves /assets/ethereum/<contract> to the collection page, so
 * neither link depends on a collection slug that could be renamed. */
const ORIGINALS = '0x036721e5a769cc48b3189efbb9cce4471e8a48b1'
const EDITIONS = '0x34eebee6942d8def3c125458d1a86e0a897fd6f9'

const COLLECTION = [
  { label: 'Originals', href: `https://opensea.io/assets/ethereum/${ORIGINALS}` },
  { label: 'Editions', href: `https://opensea.io/assets/ethereum/${EDITIONS}` },
  { label: 'Contract', href: `https://etherscan.io/address/${ORIGINALS}` },
]

/**
 * The same fixed 48px bar the other apps carry, so moving between checks.wiki,
 * calc and explore doesn't feel like moving between different sites.
 *
 * The brand is a link everywhere else; here it's plain text, since this page is
 * already what it would point at.
 */
export function Navbar() {
  return (
    <nav className="navbar" aria-label="main navigation">
      <span className="nav-brand">
        <svg viewBox="0 0 36 36" width="20" height="20" className="nav-brand-icon" aria-hidden="true">
          <path fillRule="evenodd" d={CHECKS_PATH} fill="#ffffff" />
        </svg>
        <span className="nav-brand-name">Checks.wiki</span>
      </span>

      <div className="nav-collection">
        {COLLECTION.map(({ label, href }) => (
          <a key={label} href={href} target="_blank" rel="noopener noreferrer">
            {label}
          </a>
        ))}
        <NavWallet />
      </div>
    </nav>
  )
}
