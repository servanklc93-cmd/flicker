import { defineConfig } from 'vitest/config'

// Tests that care about time measure CPU time themselves. This limit is for hangs.
export default defineConfig({ test: { testTimeout: 120_000 } })
