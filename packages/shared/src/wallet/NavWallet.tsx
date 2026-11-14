// The navbar wallet control for apps that are otherwise wallet-free (landing,
// Checkmath). wagmi and AppKit are heavy, so they load after first paint; until
// then this renders the same-sized button, which simply waits for the chunk.
import { lazy, Suspense } from 'react'
import './wallet.css'

const WalletIsland = lazy(() => import('./WalletIsland'))

function Placeholder() {
  return (
    <div className="nav-wallet-wrap">
      <button type="button" className="nav-wallet" disabled aria-busy="true">Connect Wallet</button>
    </div>
  )
}

export function NavWallet() {
  return (
    <Suspense fallback={<Placeholder />}>
      <WalletIsland />
    </Suspense>
  )
}
