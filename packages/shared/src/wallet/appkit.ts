// The only module here that statically imports createAppKit, so the ~1.6 MB
// modal UI stays in its own chunk (same rule as apps/works/src/appkit.ts).
import { createAppKit } from '@reown/appkit/react'
import { wagmiAdapter, projectId, networks } from './config'

type AppKitModal = ReturnType<typeof createAppKit>

let modal: AppKitModal | undefined

export function initAppKit(): AppKitModal {
  modal ??= createAppKit({
    adapters: [wagmiAdapter],
    networks,
    projectId: projectId ?? 'MISSING_PROJECT_ID',
    metadata: {
      name: 'Checks Wiki',
      description: 'A workbench for Checks VV',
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
