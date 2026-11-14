/**
 * The ONLY module that may statically import `@reown/appkit/react`'s
 * createAppKit — everything else must reach it via `import('./appkit')`
 * so the ~1.6 MB modal UI stays out of the entry chunk.
 */
import { createAppKit } from '@reown/appkit/react'
import { wagmiAdapter, projectId, networks } from './wagmiConfig'
import { siweConfig } from './siweConfig'

type AppKitModal = ReturnType<typeof createAppKit>

let modal: AppKitModal | undefined

export function initAppKit(): AppKitModal {
  modal ??= createAppKit({
    adapters: [wagmiAdapter],
    networks,
    projectId: projectId ?? 'MISSING_PROJECT_ID',
    // Not on /connect (the MCP consent page): it proves ownership with its
    // own Supabase web3 sign-in, so the site sign-in would only add a second,
    // pointless signature prompt when the wallet connects. (siweConfig's
    // `enabled` flag can't do this: appkit-siwe's SIWX mapping ignores it.)
    ...(window.location.pathname.replace(/\/$/, '').endsWith('/connect') ? {} : { siweConfig }),
    metadata: {
      name: 'Checks Wiki',
      description: 'Checks VV permutation browser',
      url: window.location.origin,
      icons: [],
    },
    themeMode: 'dark',
    themeVariables: {
      '--w3m-accent': '#ffffff',
      '--w3m-border-radius-master': '1px',
    },
    features: { analytics: false, email: false, socials: false },
  })
  return modal
}

export async function openWalletModal(view: 'Connect' | 'Account'): Promise<void> {
  await initAppKit().open({ view })
}
