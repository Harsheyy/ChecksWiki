// The connected address, published by the lazily loaded WalletIsland so the
// rest of a wallet-free page (landing, Checkmath) can react to it without
// pulling wagmi into its first-paint bundle.
import { useSyncExternalStore } from 'react'

let current: string | null = null
const listeners = new Set<() => void>()

export function publishAddress(address: string | null): void {
  if (address === current) return
  current = address
  for (const l of listeners) l()
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** The connected wallet address, or null while disconnected or still loading. */
export function useConnectedAddress(): string | null {
  return useSyncExternalStore(subscribe, () => current, () => null)
}

/** Opens the connect modal, loading AppKit on demand. */
export async function openConnectModal(): Promise<void> {
  const m = await import('./appkit')
  m.initAppKit()
  await m.openWalletModal('Connect')
}
