import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../index.css'
import './stats.css'
import { StatsPage } from './StatsPage'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <StatsPage />
  </StrictMode>,
)
