import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'
import * as coordinator from './imageTaskCoordinator'

const sourceRoot = dirname(fileURLToPath(import.meta.url))
const productionModules = [
  'imageTaskCoordinator.ts',
  'imageTaskCoordinatorContracts.ts',
  'imageTaskPersistence.ts',
] as const

const readModule = (name: (typeof productionModules)[number]): string => readFileSync(join(sourceRoot, name), 'utf8')

describe('image task coordinator module structure', () => {
  it('preserves the coordinator public runtime surface', () => {
    expect(Object.keys(coordinator).sort()).toEqual(['ImageTaskCoordinator', 'ImageTaskCoordinatorError'])
  })

  it('keeps file, transport and Renderer concerns outside coordinator modules', () => {
    for (const name of productionModules) {
      const source = readModule(name)
      const dependencies = [...source.matchAll(/from\s+['\x22]([^'\x22]+)['\x22]/gu)].map((match) => match[1] ?? '')
      // Responsibilities, not line/import counts, define the boundary.
      expect(
        dependencies.filter(
          (dependency) =>
            /^(?:node:)?(?:fs|https?|child_process)(?:\/|$)/u.test(dependency) ||
            dependency === 'electron' ||
            /(?:^|\/)renderer(?:\/|$)/u.test(dependency),
        ),
        name,
      ).toEqual([])
      expect(source, name).not.toMatch(/\bfetch\s*\(/u)
    }
  })

  it('uses injected provider and staging ports while persistence owns durable state', () => {
    const source = readModule('imageTaskCoordinator.ts')
    expect(source).toContain('this.providerService = dependencies.providerService')
    expect(source).toContain('this.stagingService = dependencies.stagingService')
    expect(source).toContain('this.persistence = new ImageTaskPersistence(dependencies)')
    expect(source).toContain('this.providerService.prepare(')
    expect(source).toContain('this.providerService.execute(')
    expect(source).toContain('this.stagingService.acquire(')
    expect(source).not.toContain('this.dataStore')
    expect(readModule('imageTaskPersistence.ts')).toContain('this.dataStore.transact(mutator)')
  })

  it('keeps persistence below the coordinator without a facade import cycle', () => {
    const coordinatorSource = readModule('imageTaskCoordinator.ts')
    const contractsSource = readModule('imageTaskCoordinatorContracts.ts')
    const persistenceSource = readModule('imageTaskPersistence.ts')

    expect(coordinatorSource).toContain("from './imageTaskPersistence'")
    expect(coordinatorSource).not.toContain("from '@hoodmagic/storage'")
    expect(contractsSource).not.toMatch(/from\s+['\x22]\.\/imageTaskCoordinator['\x22]/u)
    expect(persistenceSource).not.toMatch(/from\s+['\x22]\.\/imageTaskCoordinator['\x22]/u)
  })
})
