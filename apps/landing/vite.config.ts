import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      // A second page, served at /mcp through the rewrite in vercel.json.
      input: { main: 'index.html', mcp: 'mcp.html', stats: 'stats.html' },
    },
  },
})
