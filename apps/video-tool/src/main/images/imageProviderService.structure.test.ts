import { readdir, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

const directory = fileURLToPath(new URL('.', import.meta.url))
const productionPattern = /^imageProviderService(?:\.(?!test$)[a-z]+)?\.ts$/

const readProductionModules = async () => {
  const names = (await readdir(directory))
    .filter((name) => productionPattern.test(name) && !name.endsWith('.test.ts'))
    .sort()
  return Promise.all(
    names.map(async (name) => ({
      name,
      source: await readFile(new URL(name, import.meta.url), 'utf8'),
    })),
  )
}

describe('image provider service module structure', () => {
  it('keeps every production module below the strict line budget', async () => {
    const modules = await readProductionModules()

    expect(modules.map(({ name }) => name)).toEqual([
      'imageProviderService.configuration.ts',
      'imageProviderService.errors.ts',
      'imageProviderService.transport.ts',
      'imageProviderService.ts',
      'imageProviderService.types.ts',
      'imageProviderService.validation.ts',
    ])
    for (const module of modules) {
      expect(module.source.trimEnd().split(/\r?\n/).length, module.name).toBeLessThan(500)
    }
  })

  it('uses the public module as a one-way facade without sibling cycles', async () => {
    const modules = await readProductionModules()
    const facade = modules.find(({ name }) => name === 'imageProviderService.ts')
    const siblingModules = modules.filter(({ name }) => name !== 'imageProviderService.ts')

    expect(facade?.source).toContain('export { ImageProviderServiceError }')
    expect(facade?.source).toContain('export { createBoundedProviderFetch }')
    expect(facade?.source).toContain('export class ImageProviderService')
    for (const module of siblingModules) {
      expect(module.source, module.name).not.toMatch(/from ['"]\.\/imageProviderService['"]/)
    }
  })
})
