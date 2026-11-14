import { defineConfig } from 'vitest/config'
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
    environment: 'node',
    globalSetup: ['./vitest.global-setup.ts'],
    // Per-run Postgres database (see vitest.global-setup.ts), so tests never touch the dev database.
    setupFiles: ['./vitest.setup.ts'],
  },
})
