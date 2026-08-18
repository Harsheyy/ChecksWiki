import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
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

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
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
  </StrictMode>,
)
