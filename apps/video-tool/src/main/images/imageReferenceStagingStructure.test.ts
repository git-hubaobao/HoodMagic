import { readdir, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

const directory = fileURLToPath(new URL('.', import.meta.url))
const productionPattern = /^imageReferenceStaging(?:Contracts|Errors|Index|Persistence|Service|Validation)\.ts$/
const expectedModules = [
  'imageReferenceStagingContracts.ts',
  'imageReferenceStagingErrors.ts',
  'imageReferenceStagingIndex.ts',
  'imageReferenceStagingPersistence.ts',
  'imageReferenceStagingService.ts',
  'imageReferenceStagingValidation.ts',
] as const

const importSpecifiers = (source: string): string[] =>
  [...source.matchAll(/(?:from\s+|import\s*)['"]([^'"]+)['"]/gu)].flatMap((match) =>
    match[1] === undefined ? [] : [match[1]],
  )

const readProductionModules = async () => {
  const names = (await readdir(directory)).filter((name) => productionPattern.test(name)).sort()
  return Promise.all(
    names.map(async (name) => ({
      name,
      source: await readFile(new URL(name, import.meta.url), 'utf8'),
    })),
  )
}

describe('image reference staging module structure', () => {
  it('keeps the production split within strict line and fan-out budgets', async () => {
    const modules = await readProductionModules()

    expect(modules.map(({ name }) => name)).toEqual(expectedModules)
    for (const module of modules) {
      expect(module.source.trimEnd().split(/\r?\n/u).length, module.name).toBeLessThan(500)
      expect(new Set(importSpecifiers(module.source)).size, module.name).toBeLessThanOrEqual(12)
    }
  })

  it('keeps validation and persistence behind the public service facade', async () => {
    const modules = await readProductionModules()
    const facade = modules.find(({ name }) => name === 'imageReferenceStagingService.ts')
    const helpers = modules.filter(({ name }) => name !== 'imageReferenceStagingService.ts')

    expect(facade?.source).toContain('export type { ImageReferenceStagingServiceOptions }')
    expect(facade?.source).toContain('export { ImageReferenceStagingServiceError }')
    expect(facade?.source).toContain('export class ImageReferenceStagingService')
    expect(facade?.source).not.toMatch(/node:fs|persistence\/atomicJson|\.\/validateImageBinary/u)
    for (const helper of helpers) {
      expect(importSpecifiers(helper.source), helper.name).not.toContain('./imageReferenceStagingService')
    }
  })

  it('keeps sibling dependencies acyclic', async () => {
    const modules = await readProductionModules()
    const names = new Set(modules.map(({ name }) => name))
    const dependencies = new Map(
      modules.map(({ name, source }) => [
        name,
        importSpecifiers(source)
          .filter((specifier) => specifier.startsWith('./imageReferenceStaging'))
          .map((specifier) => `${specifier.slice(2)}.ts`)
          .filter((dependency) => names.has(dependency)),
      ]),
    )
    const visiting = new Set<string>()
    const visited = new Set<string>()
    const visit = (name: string): boolean => {
      if (visiting.has(name)) return false
      if (visited.has(name)) return true
      visiting.add(name)
      for (const dependency of dependencies.get(name) ?? []) {
        if (!visit(dependency)) return false
      }
      visiting.delete(name)
      visited.add(name)
      return true
    }

    expect([...names].every(visit)).toBe(true)
  })
})
