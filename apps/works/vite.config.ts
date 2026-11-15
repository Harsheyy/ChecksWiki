import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // Served at checks.wiki/explore: apps/landing/scripts/build-site.mjs copies this
  // app's dist into the landing build under /explore/, and `base` makes the HTML
  // ask for its files under that prefix.
  base: '/explore/',
})
