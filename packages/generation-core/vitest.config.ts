import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  root: import.meta.dirname,
  test: {
    environment: 'node',
    pool: process.env.HOODMAGIC_TEST_POOL === 'threads' ? 'threads' : 'forks',
    poolOptions: process.env.HOODMAGIC_TEST_POOL === 'single-fork' ? { forks: { singleFork: true } } : undefined,
    include: configDefaults.include,
  },
})
