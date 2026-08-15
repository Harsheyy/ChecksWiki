import { type FormEvent, useState, useRef, useEffect } from 'react'
import { useAccount, useEnsName, useDisconnect } from 'wagmi'
import { useCreditBalance } from '../useCreditBalance'
import { FundingPrompt } from './FundingPrompt'

type ViewMode = 'explore' | 'search' | 'curated'

const VIEW_LABELS: Record<ViewMode, string> = {
  explore: 'Explore',
  search:  'Search',
  curated: 'Curated',
}

interface NavbarProps {
  ids: string
  loading: boolean
  onIdsChange: (v: string) => void
  onPreview: () => void
  dbMode?: boolean
  viewMode?: ViewMode
  onViewModeChange?: (mode: ViewMode) => void
}

export function Navbar({ ids, loading, onIdsChange, onPreview, dbMode, viewMode, onViewModeChange }: NavbarProps) {
  const { address, isConnected } = useAccount()
  const { data: ensName }        = useEnsName({ address })
  const { disconnect } = useDisconnect()
  const { balance } = useCreditBalance(isConnected ? address : undefined)
  const [showFundingPrompt, setShowFundingPrompt] = useState(false)

  const [dropOpen, setDropOpen] = useState(false)
  const dropRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!dropOpen) return
    function handler(e: MouseEvent) {
      if (!dropRef.current?.contains(e.target as Node)) setDropOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [dropOpen])

  // Custom wallet-account menu (replaces AppKit's own Account modal) —
  // just the two actions this app actually needs, not Fund/Swap/Send/Activity.
  const [walletMenuOpen, setWalletMenuOpen] = useState(false)
  const walletMenuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!walletMenuOpen) return
    function handler(e: MouseEvent) {
      if (!walletMenuRef.current?.contains(e.target as Node)) setWalletMenuOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [walletMenuOpen])

  const availableModes: ViewMode[] = ['explore', 'search', 'curated']

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    onPreview()
  }

  async function handleWallet() {
    if (isConnected) {
      // Connected: our own minimal menu, not AppKit's full Account modal.
      setWalletMenuOpen(o => !o)
      return
    }
    // Dynamic import keeps the AppKit chunk lazy; if the idle prefetch
    // already ran this resolves instantly.
    const { openWalletModal } = await import('../appkit')
    await openWalletModal('Connect')
  }

  return (
    <nav className="navbar" aria-label="main navigation">
      <a href="https://checks.wiki" className="nav-brand">
        <svg viewBox="0 0 36 36" width="20" height="20" style={{ display: 'inline-block', verticalAlign: 'middle', marginRight: '6px', marginBottom: '1px' }}>
          <path fillRule="evenodd" d="M21.36 9.886A3.933 3.933 0 0 0 18 8c-1.423 0-2.67.755-3.36 1.887a3.935 3.935 0 0 0-4.753 4.753A3.933 3.933 0 0 0 8 18c0 1.423.755 2.669 1.886 3.36a3.935 3.935 0 0 0 4.753 4.753 3.933 3.933 0 0 0 4.863 1.59 3.953 3.953 0 0 0 1.858-1.589 3.935 3.935 0 0 0 4.753-4.754A3.933 3.933 0 0 0 28 18a3.933 3.933 0 0 0-1.887-3.36 3.934 3.934 0 0 0-1.042-3.711 3.934 3.934 0 0 0-3.71-1.043Zm-3.958 11.713 4.562-6.844c.566-.846-.751-1.724-1.316-.878l-4.026 6.043-1.371-1.368c-.717-.722-1.836.396-1.116 1.116l2.17 2.15a.788.788 0 0 0 1.097-.22Z" fill="#ffffff"/>
        </svg>
        Checks Wiki
      </a>
      <div className="nav-center">
        {/* dbMode's loading state lives in the loading banner now — the navbar
            slot held a bare "Loading…" over an otherwise black page. Chain mode
            keeps its form, where `loading` still disables the submit. */}
        {dbMode ? null : (
          <form onSubmit={handleSubmit} aria-label="form">
            <input
              type="text"
              className="nav-ids-input"
              placeholder="e.g. 1234, 5678, 9012, 3456"
              aria-label="Token IDs"
              value={ids}
              onChange={e => onIdsChange(e.target.value)}
            />
            <button type="submit" disabled={loading} className="nav-preview-btn">
              {loading ? 'Loading…' : 'Preview →'}
            </button>
          </form>
        )}
      </div>
      {viewMode && onViewModeChange && (
        <div className="view-toggle-row">
          {/* Desktop: button group */}
          <div className="view-toggle">
            <button
              className={`view-toggle-btn${viewMode === 'explore' ? ' view-toggle-btn--active' : ''}`}
              onClick={() => onViewModeChange('explore')}
            >Explore</button>
            <button
              className={`view-toggle-btn${viewMode === 'search' ? ' view-toggle-btn--active' : ''}`}
              onClick={() => onViewModeChange('search')}
            >Search</button>
            <button
              className={`view-toggle-btn${viewMode === 'curated' ? ' view-toggle-btn--active' : ''}`}
              onClick={() => onViewModeChange('curated')}
            >Curated</button>
          </div>

          {/* Mobile: custom dropdown */}
          <div className="view-toggle-custom" ref={dropRef}>
            <button
              type="button"
              className="view-toggle-custom-btn"
              onClick={() => setDropOpen(o => !o)}
              aria-haspopup="listbox"
              aria-expanded={dropOpen}
            >
              {VIEW_LABELS[viewMode]} <span className="view-toggle-custom-caret">{dropOpen ? '▴' : '▾'}</span>
            </button>
            {dropOpen && (
              <div className="view-toggle-custom-menu" role="listbox">
                {availableModes.map(mode => (
                  <button
                    key={mode}
                    type="button"
                    role="option"
                    aria-selected={viewMode === mode}
                    className={`view-toggle-custom-option${viewMode === mode ? ' view-toggle-custom-option--active' : ''}`}
                    onClick={() => { onViewModeChange(mode); setDropOpen(false) }}
                  >
                    <span className="view-toggle-custom-check">{viewMode === mode ? '✓' : ''}</span>
                    {VIEW_LABELS[mode]}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
      {isConnected && balance !== null && (
        <button
          type="button"
          className="nav-credit-balance"
          title="Add more credits"
          onClick={() => setShowFundingPrompt(true)}
        >
          {balance} credit{balance === 1 ? '' : 's'}
        </button>
      )}
      <div className="nav-wallet-wrap" ref={walletMenuRef}>
        <button type="button" className="nav-wallet" onClick={handleWallet}>
          {isConnected ? (ensName ?? `${address?.slice(0, 6)}…${address?.slice(-4)}`) : 'Connect Wallet'}
        </button>
        {walletMenuOpen && (
          <div className="nav-wallet-menu" role="menu">
            <button
              type="button"
              role="menuitem"
              className="nav-wallet-menu-item"
              onClick={() => { setWalletMenuOpen(false); setShowFundingPrompt(true) }}
            >
              Buy credits
            </button>
            <button
              type="button"
              role="menuitem"
              className="nav-wallet-menu-item nav-wallet-menu-item--danger"
              onClick={() => { setWalletMenuOpen(false); disconnect() }}
            >
              Disconnect
            </button>
          </div>
        )}
      </div>
      {showFundingPrompt && (
        <FundingPrompt
          receivingAddress={import.meta.env.VITE_CREDITS_RECEIVING_ADDRESS ?? ''}
          onClose={() => setShowFundingPrompt(false)}
        />
      )}
    </nav>
  )
}
