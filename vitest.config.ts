import { defineConfig } from 'vitest/config'

// Root-level suite for code that lives outside any app workspace — currently
// the pure halves of the Supabase edge functions, which have no Deno test
// runner available here. Each app keeps its own vitest config for its own
// tests; this one only picks up tests/.
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
  },
})
