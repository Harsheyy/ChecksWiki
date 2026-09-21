/**
 * The ONLY module that may statically import `@reown/appkit/react`'s
 * createAppKit — everything else must reach it via `import('../appkit')` so the
 * ~1.6 MB modal UI stays out of the entry chunk.
 *
 * Copied from apps/works, minus SIWE: the accelerator has no sign-in. A wallet
 * connects to deposit and to claim, and the contract is the only authority over
 * either.
 */
import { createAppKit } from '@reown/appkit/react'
import { wagmiAdapter, projectId, networks } from './data/chain'

type AppKitModal = ReturnType<typeof createAppKit>

let modal: AppKitModal | undefined

export function initAppKit(): AppKitModal {
  modal ??= createAppKit({
    adapters: [wagmiAdapter],
    networks,
    projectId: projectId ?? 'MISSING_PROJECT_ID',
    metadata: {
      name: 'Black Check Accelerator',
      description: 'Many wallets, one check',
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
