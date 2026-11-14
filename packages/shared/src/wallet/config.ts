// packages/shared/src/wallet/config.ts
//
// The wallet connection for apps that only need "who is connected" — the
// landing page and Checkmath. Every app is served from checks.wiki, so wagmi
// and AppKit keep their state in the same localStorage: a wallet connected
// here is already connected on /explore and /blkchk, and the other way round.
// That only holds while every app uses the same Reown project and network
// list, so keep this in step with apps/works/src/wagmiConfig.ts and
// apps/accelerator/src/data/chain.ts.
//
// No sign-in (SIWE) here on purpose: credits belong to /explore, which runs
// its own sign-in when it needs one.
import { WagmiAdapter } from '@reown/appkit-adapter-wagmi'
import { mainnet } from '@reown/appkit/networks'
import { http } from 'wagmi'
import type { AppKitNetwork } from '@reown/appkit/networks'

export const projectId = import.meta.env.VITE_WALLETCONNECT_PROJECT_ID as string | undefined
if (!projectId) {
  console.error(
    'VITE_WALLETCONNECT_PROJECT_ID is not set — WalletConnect (mobile) connections will not work',
  )
}

export const networks: [AppKitNetwork, ...AppKitNetwork[]] = [mainnet]

const alchemyKey = import.meta.env.VITE_ALCHEMY_API_KEY as string | undefined

export const wagmiAdapter = new WagmiAdapter({
  networks,
  projectId: projectId ?? 'MISSING_PROJECT_ID',
  transports: {
    [mainnet.id]: http(alchemyKey ? `https://eth-mainnet.g.alchemy.com/v2/${alchemyKey}` : undefined),
  },
})

export const wagmiConfig = wagmiAdapter.wagmiConfig
