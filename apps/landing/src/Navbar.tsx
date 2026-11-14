import { NavWallet } from '@checks-wiki/shared/wallet'
import { CHECKS_PATH } from './CheckGlyph'

/**
 * The same fixed 48px bar the other apps carry, so moving between checks.wiki,
 * calc and explore doesn't feel like moving between different sites.
 *
 * Just the brand and the wallet: the collection and contract links live in
 * the page footer (CollectionLinks). The brand is plain text on the homepage,
 * since that is where it would point, and a link home everywhere else.
 */
export function Navbar({ home = true }: { home?: boolean }) {
  const brand = (
    <>
      <svg viewBox="0 0 36 36" width="20" height="20" className="nav-brand-icon" aria-hidden="true">
        <path fillRule="evenodd" d={CHECKS_PATH} fill="#ffffff" />
      </svg>
      <span className="nav-brand-name">Checks.wiki</span>
    </>
  )
  return (
    <nav className="navbar" aria-label="main navigation">
      {home ? <span className="nav-brand">{brand}</span> : <a className="nav-brand" href="/">{brand}</a>}
      <div className="nav-collection">
        <NavWallet />
      </div>
    </nav>
  )
}
