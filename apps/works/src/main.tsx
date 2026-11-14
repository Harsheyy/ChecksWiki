import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { WagmiProvider } from 'wagmi'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router'
import { Analytics } from '@vercel/analytics/react'
import { wagmiConfig } from './wagmiConfig'
import './index.css'
import App from './App.tsx'
import { ConnectPage } from './components/ConnectPage'

const queryClient = new QueryClient()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter basename="/explore">
          <Routes>
            <Route path="/" element={<App />} />
            <Route path="/opensea" element={<App />} />
            <Route path="/curated" element={<App />} />
            <Route path="/search" element={<App />} />
            {/* MCP sign-in consent screen (Supabase OAuth 2.1 authorization path) */}
            <Route path="/connect" element={<ConnectPage />} />
            {/* legacy path from the first release of shareable URLs */}
            <Route path="/tokenworks" element={<Navigate to="/" replace />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
        <Analytics />
      </QueryClientProvider>
    </WagmiProvider>
  </StrictMode>,
)

// Prefetch + init the AppKit modal off the critical path: wallet session
// auto-reconnect needs createAppKit to have run, but the ~1.6 MB UI chunk
// must not block first paint. Safari has no requestIdleCallback.
const idle: (cb: () => void) => void =
  'requestIdleCallback' in window
    ? cb => requestIdleCallback(cb)
    : cb => setTimeout(cb, 1500)
idle(() => {
  import('./appkit').then(m => m.initAppKit())
})
