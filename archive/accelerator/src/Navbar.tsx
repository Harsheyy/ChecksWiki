import { useEffect, useRef, useState } from 'react'
import { NavLink, useNavigate } from 'react-router'
import { useAccelerator } from './data/useAccelerator'
import { formatAddress } from './data/format'
import { useEnsNames } from './data/useEnsNames'
import { CHECKS_PATH } from './checksPath'

const LINKS = [
  { label: 'Pool', to: '/' },
  { label: 'History', to: '/history' },
]

/**
 * The wallet takes the place the "You" tab used to hold.
 *
 * A nav tab is a poor home for a wallet: it reads as a section of the site
 * rather than as your connection to it, and it is a dead link until you
 * connect. This is the same control checks.wiki/explore carries — address or
 * "Connect Wallet", with a small menu behind it — carrying the two actions
 * this app has rather than that one's.
 */
export function Navbar() {
  const { account, isConnected, connect, disconnect } = useAccelerator()
  const navigate = useNavigate()

  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menuOpen) return
    function onPointerDown(e: MouseEvent) {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false)
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])

  // Same reverse lookup the holder ledger uses (chain mode only; cached per page).
  const ens = useEnsNames(account ? [account] : []).get(account?.toLowerCase() ?? '') ?? null

  return (
    <nav className="navbar" aria-label="main navigation">
      <a className="nav-brand" href="https://checks.wiki">
        <svg viewBox="0 0 36 36" width="20" height="20" className="nav-brand-icon" aria-hidden="true">
          <path fillRule="evenodd" d={CHECKS_PATH} fill="#ffffff" />
        </svg>
        Checks.wiki
      </a>

      <div className="nav-collection">
        {LINKS.map(({ label, to }) => (
          <NavLink
            key={to}
            to={to}
            end={to === '/'}
            className={({ isActive }) => (isActive ? 'is-active' : undefined)}
          >
            {label}
          </NavLink>
        ))}

        <div className="nav-wallet-wrap" ref={menuRef}>
          <button
            type="button"
            className="nav-wallet"
            aria-haspopup={isConnected ? 'menu' : undefined}
            aria-expanded={isConnected ? menuOpen : undefined}
            onClick={() => (isConnected ? setMenuOpen(o => !o) : connect())}
          >
            {isConnected && account ? formatAddress(account, ens) : 'Connect Wallet'}
          </button>

          {isConnected && menuOpen && (
            <div className="nav-wallet-menu" role="menu">
              <button
                type="button"
                role="menuitem"
                className="nav-wallet-menu-item"
                onClick={() => { setMenuOpen(false); navigate('/me') }}
              >
                Your pools
              </button>
              <button
                type="button"
                role="menuitem"
                className="nav-wallet-menu-item nav-wallet-menu-item--danger"
                onClick={() => { setMenuOpen(false); disconnect() }}
              >
                Disconnect
              </button>
            </div>
          )}
        </div>
      </div>
    </nav>
  )
}
