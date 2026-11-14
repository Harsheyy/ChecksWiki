import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../index.css'
import './mcp.css'
import { McpPage } from './McpPage'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <McpPage />
  </StrictMode>,
)
