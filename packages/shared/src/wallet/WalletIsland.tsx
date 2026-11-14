// The wallet control plus the providers it needs, as one lazily loaded unit
// (see NavWallet.tsx). Tools that need the wallet elsewhere on a page should
// lift <WalletProviders> to that app's root instead of adding a second island.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { WagmiProvider, useAccount, useDisconnect, useEnsName } from 'wagmi'
import { mainnet } from 'wagmi/chains'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { wagmiConfig } from './config'
import { publishAddress } from './address'

const queryClient = new QueryClient()

// createAppKit must have run before anything calls open(), and wallet
// auto-reconnect needs it too — but it must not block first paint.
let appKitReady: Promise<typeof import('./appkit')> | undefined
function loadAppKit() {
  appKitReady ??= import('./appkit').then(m => { m.initAppKit(); return m })
  return appKitReady
}

// The /explore credits sign-in, kept in this origin's localStorage. Cleared
// on disconnect so a later, different wallet never inherits it.
const EXPLORE_SIWE_SESSION_KEY = 'checks-wiki-siwe-session'

export function WalletProviders({ children }: { children: ReactNode }) {
  useEffect(() => { void loadAppKit() }, [])
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </WagmiProvider>
  )
}

function shortAddress(a: string) {
  return `${a.slice(0, 6)}…${a.slice(-4)}`
}

export function WalletButton() {
  const { address, isConnected } = useAccount()
  const { disconnect } = useDisconnect()
  // Mainnet regardless of the wallet's current network — ENS lives there.
  const { data: ensName } = useEnsName({ address, chainId: mainnet.id })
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

  const connected = isConnected && !!address

  useEffect(() => { publishAddress(connected ? address : null) }, [connected, address])

  function onDisconnect() {
    setMenuOpen(false)
    disconnect()
    try { localStorage.removeItem(EXPLORE_SIWE_SESSION_KEY) } catch { /* storage unavailable */ }
  }

  return (
    <div className="nav-wallet-wrap" ref={menuRef}>
      <button
        type="button"
        className="nav-wallet"
        aria-haspopup={connected ? 'menu' : undefined}
        aria-expanded={connected ? menuOpen : undefined}
        onClick={() => (connected ? setMenuOpen(o => !o) : void loadAppKit().then(m => m.openWalletModal('Connect')))}
      >
        {connected ? ensName ?? shortAddress(address) : 'Connect Wallet'}
      </button>

      {connected && menuOpen && (
        <div className="nav-wallet-menu" role="menu">
          <button
            type="button"
            role="menuitem"
            className="nav-wallet-menu-item nav-wallet-menu-item--danger"
            onClick={onDisconnect}
          >
            Disconnect
          </button>
        </div>
      )}
    </div>
  )
}

export default function WalletIsland() {
  return (
    <WalletProviders>
      <WalletButton />
    </WalletProviders>
  )
}
