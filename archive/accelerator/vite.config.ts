import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // Served at checks.wiki/blkchk: apps/landing/scripts/build-site.mjs copies this
  // app's dist into the landing build under /blkchk/, and `base` makes the HTML
  // ask for its files under that prefix.
  base: '/blkchk/',
})
