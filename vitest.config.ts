import { defineConfig } from 'vitest/config'

// Security integration tests. They start the built server (.output) on a random loopback port with
// a throwaway data directory, so run `npm run build` first.
export default defineConfig({
  test: {
    environment: 'node',
    globalSetup: ['./tests/setup.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
})
