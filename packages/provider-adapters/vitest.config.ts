import { defineConfig } from 'vitest/config'

// Windows can require a different pool for protocol-only suites than for the
// App's native SQLite/Electron suites. Keep both defaults and the global opt-in.
const testPool = process.env.HOODMAGIC_PROVIDER_TEST_POOL ?? process.env.HOODMAGIC_TEST_POOL

export default defineConfig({
  test: {
    environment: 'node',
    pool: testPool === 'threads' ? 'threads' : 'forks',
    poolOptions: testPool === 'single-fork' ? { forks: { singleFork: true } } : undefined,
    include: ['src/**/*.test.ts'],
  },
})
