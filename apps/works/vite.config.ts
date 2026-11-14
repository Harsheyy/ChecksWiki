import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  // Served at checks.wiki/explore: the landing project forwards /explore/*
  // here with the prefix stripped (apps/landing/vercel.json). `base` makes
  // the HTML ask for its files under that prefix.
  base: '/explore/',
})
