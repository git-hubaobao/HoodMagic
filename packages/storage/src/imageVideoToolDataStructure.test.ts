import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

const sourceRoot = dirname(fileURLToPath(import.meta.url))
const productionModules = [
  'imageVideoToolData.ts',
  'imageVideoToolDataValidation.ts',
  'imageProviderProfileData.ts',
  'imageTaskArtifactData.ts',
  'imageVideoToolDataMutations.ts',
] as const

const readModule = (name: (typeof productionModules)[number]): string => readFileSync(join(sourceRoot, name), 'utf8')

describe('image video tool data structure', () => {
  it('keeps every production module within the strict architecture line budget', () => {
    const lineCounts = Object.fromEntries(
      productionModules.map((name) => [name, readModule(name).trimEnd().split(/\r?\n/u).length]),
    )

    expect(lineCounts).toEqual(
      expect.objectContaining(Object.fromEntries(productionModules.map((name) => [name, expect.any(Number)]))),
    )
    expect(Object.values(lineCounts).every((lines) => lines <= 500)).toBe(true)
  })

  it('keeps leaf modules off the package root barrel', () => {
    const selfImports = productionModules.flatMap((name) =>
      /from\s+['"]@hoodmagic\/storage(?:['"]|\/)/u.test(readModule(name)) ? [name] : [],
    )

    expect(selfImports).toEqual([])
  })

  it('re-exports V4 provider parsing only from the explicit retired boundary', () => {
    const barrel = readModule('imageVideoToolData.ts')
    expect(barrel).toContain('./legacy/retired/legacyV4MediaProviderProfileParsing')
    expect(() => readFileSync(join(sourceRoot, 'mediaProviderProfileData.ts'), 'utf8')).toThrow()
  })
})
