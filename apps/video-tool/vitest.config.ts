import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    // Allow avoiding Windows child-process IPC failures without changing defaults.
    pool: process.env.HOODMAGIC_TEST_POOL === 'threads' ? 'threads' : 'forks',
    poolOptions: process.env.HOODMAGIC_TEST_POOL === 'single-fork' ? { forks: { singleFork: true } } : undefined,
    // Real Electron and durable multi-profile suites compete for GPU and flushed
    // disk writes. Serialize by default; r9's combined run reproduced 5s timeouts
    // that did not occur in the isolated 0.4–1.5s template cases. Keep individual
    // test deadlines intact. Dedicated CI machines may explicitly opt into 1–4.
    maxWorkers: Math.max(1, Math.min(4, Number(process.env.HOODMAGIC_TEST_WORKERS) || 1)),
    minWorkers: 1,
    include: [
      'src/main/**/*.test.ts',
      'src/preload/**/*.test.ts',
      'src/renderer/src/**/*.test.{ts,tsx}',
      'src/shared/**/*.test.ts',
    ],
  },
})
