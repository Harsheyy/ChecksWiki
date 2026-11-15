import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // Served at checks.wiki/calc: apps/landing/scripts/build-site.mjs copies this
  // app's dist into the landing build under /calc/, and `base` makes the HTML
  // ask for its files under that prefix.
  base: '/calc/',
})
