import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@checks-wiki/shared/theme.css'
import './index.css'
import './board.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
