import { NavLink } from 'react-router'
import { CHECKS_PATH } from './CheckGlyph'

const LINKS = [
  { label: 'Pool', to: '/' },
  { label: 'History', to: '/history' },
  { label: 'You', to: '/me' },
]

export function Navbar() {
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
      </div>
    </nav>
  )
}
