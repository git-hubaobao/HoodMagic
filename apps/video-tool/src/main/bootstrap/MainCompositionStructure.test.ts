import { readFile } from 'node:fs/promises'

import { describe, expect, it } from 'vitest'

const productionModules = [
  '../index.ts',
  './MainProcessComposition.ts',
  './MainCoreRuntime.ts',
  './MainCoreAssetDependencies.ts',
  './MainCoreImageDependencies.ts',
  './MainCoreMediaDependencies.ts',
  './MainCorePlatformDependencies.ts',
  './MainCoreRuntimeContracts.ts',
  './MainWorkflowRuntime.ts',
  './MainIpcComposition.ts',
  '../images/ImageRuntimeLifecycle.ts',
] as const

describe('Main composition architecture', () => {
  it.each(productionModules)('keeps %s independent of Renderer implementation', async (relativePath) => {
    const source = await readFile(new URL(relativePath, import.meta.url), 'utf8')
    // Current project rules preserve the process boundary, not historical line-count gates.
    expect(source).not.toMatch(/from\s+['"][^'"]*renderer\//u)
    expect(source).not.toMatch(/from\s+['"](?:react|react-dom)(?:\/|['"])/u)
  })

  it('keeps the process entrypoint as a narrow Electron bootstrap', async () => {
    const source = await readFile(new URL('../index.ts', import.meta.url), 'utf8')
    const imports = source.match(/^import .+$/gmu) ?? []

    expect(imports).toHaveLength(4)
    expect(source).toContain("from './bootstrap/MainProcessComposition'")
    expect(source).not.toContain("from './assets/")
    expect(source).not.toContain("from './media/")
    expect(source).not.toContain("from './workflows/workflowRunner'")
  })
})
