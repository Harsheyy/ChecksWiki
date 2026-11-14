import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { WagmiProvider } from 'wagmi'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { wagmiConfig } from './data/chain'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router'
import './index.css'
import { hydrateFromDb } from './mock/store'
import App from './App.tsx'
import { LivePool } from './routes/LivePool'
import { History } from './routes/History'
import { PoolDetail } from './routes/PoolDetail'
import { Me } from './routes/Me'
import { Operator } from './routes/Operator'

// Pull shared mock state before first interaction, when it is enabled.
hydrateFromDb()

const queryClient = new QueryClient()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WagmiProvider config={wagmiConfig}>
    <QueryClientProvider client={queryClient}>
    <BrowserRouter basename="/blkchk">
      <Routes>
        <Route element={<App />}>
          <Route path="/" element={<LivePool />} />
          <Route path="/history" element={<History />} />
          <Route path="/history/:id" element={<PoolDetail />} />
          <Route path="/me" element={<Me />} />
          <Route path="/operator" element={<Operator />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
    </QueryClientProvider>
    </WagmiProvider>
  </StrictMode>,
)

// Prefetch + init the AppKit modal off the critical path.
//
// `createAppKit` has to have run before anything calls `open()`: it registers
// the modal's custom elements, and an element that has not upgraded yet accepts
// the call and does nothing. Initialising inside the click handler looks
// correct and silently fails — the modal appears in the DOM with an empty
// shadow root, no error anywhere, and the button does nothing. That is exactly
// what shipped.
//
// It also gives wallet session auto-reconnect what it needs, while keeping the
// ~1.6 MB modal chunk off first paint. Safari has no requestIdleCallback.
const idle: (cb: () => void) => void =
  'requestIdleCallback' in window
    ? cb => requestIdleCallback(cb)
    : cb => setTimeout(cb, 1500)
idle(() => {
  void import('./appkit').then(m => m.initAppKit())
})
