import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

const sourceRoot = dirname(fileURLToPath(import.meta.url))
const productionModules = [
  'videoTaskCoordinator.ts',
  'videoTaskCoordinatorContracts.ts',
  'videoTaskCoordinatorRouting.ts',
  'videoTaskLocalFiles.ts',
  'videoTaskLocalResults.ts',
  'videoTaskPersistence.ts',
] as const

const readModule = (name: (typeof productionModules)[number]): string => readFileSync(join(sourceRoot, name), 'utf8')

const importSpecifiers = (source: string): string[] =>
  [...source.matchAll(/(?:from\s+|import\s*)['"]([^'"]+)['"]/gu)].flatMap((match) =>
    match[1] === undefined ? [] : [match[1]],
  )

describe('video task coordinator structure', () => {
  it('keeps task transport and persistence independent from Renderer and Preload modules', () => {
    const violations = productionModules.flatMap((name) => {
      return importSpecifiers(readModule(name)).filter(specifier => /(?:^|\/)(renderer|preload)(?:\/|$)/u.test(specifier)).map(specifier=>({name,specifier}))
    })

    expect(violations).toEqual([])
  })

  it('keeps helper modules independent from the coordinator facade', () => {
    const violations = productionModules
      .slice(1)
      .flatMap((name) => (importSpecifiers(readModule(name)).includes('./videoTaskCoordinator') ? [name] : []))

    expect(violations).toEqual([])
  })
})
