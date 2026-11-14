import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // Not the default "assets": checks.wiki/connect is this app proxied
  // through the landing project (see apps/landing/vercel.json), and the
  // landing app's own bundle already lives at /assets/. A distinct folder
  // lets checks.wiki forward only this app's files to explore.checks.wiki.
  build: { assetsDir: 'works-assets' },
})
