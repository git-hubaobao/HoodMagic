import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'
import * as imageIpc from './registerImageIpc'

const sourceRoot = dirname(fileURLToPath(import.meta.url))
const productionModules = [
  'registerImageIpc.ts',
  'registerImageIpcContracts.ts',
  'registerImageIpcValidation.ts',
  'registerImageIpcProjection.ts',
  'registerImageIpcSafety.ts',
  'registerImageIpcMediaHandlers.ts',
  'registerImageIpcImageHandlers.ts',
] as const

const readModule = (name: (typeof productionModules)[number]): string => readFileSync(join(sourceRoot, name), 'utf8')

describe('image IPC module structure', () => {
  it('preserves the public runtime surface', () => {
    expect(Object.keys(imageIpc).sort()).toEqual(['ImageIpcValidationError', 'registerImageIpc'])
  })

  it('keeps every production module within the main-process line budget', () => {
    const lineCounts = Object.fromEntries(
      productionModules.map((name) => [name, readModule(name).trimEnd().split(/\r?\n/u).length]),
    )

    expect(Object.values(lineCounts).every((lines) => lines <= 500)).toBe(true)
  })

  it('keeps every production module within the strict fan-out budget', () => {
    const fanOut = Object.fromEntries(
      productionModules.map((name) => {
        const dependencies = new Set(
          [...readModule(name).matchAll(/from\s+['\x22]([^'\x22]+)['\x22]/gu)].map((match) => match[1]),
        )
        return [name, dependencies.size]
      }),
    )

    expect(Object.values(fanOut).every((dependencies) => dependencies <= 12)).toBe(true)
  })

  it('keeps the facade as the only composition root and prevents reverse imports', () => {
    const facadeSource = readModule('registerImageIpc.ts')
    expect(facadeSource).toContain("from './registerImageIpcMediaHandlers'")
    expect(facadeSource).toContain("from './registerImageIpcImageHandlers'")

    for (const name of productionModules.filter((candidate) => candidate !== 'registerImageIpc.ts')) {
      expect(readModule(name)).not.toMatch(/from\s+['\x22]\.\/registerImageIpc['\x22]/u)
    }
  })

  it('keeps unified-media and image-domain channel ownership separate', () => {
    const mediaSource = readModule('registerImageIpcMediaHandlers.ts')
    const imageSource = readModule('registerImageIpcImageHandlers.ts')

    expect(mediaSource).toContain('MEDIA_IPC_CHANNELS.listProviderCapabilityManifest')
    expect(mediaSource).toContain('MEDIA_IPC_CHANNELS.listProviderRuntimeCatalog')
    expect(mediaSource).not.toContain('IMAGE_IPC_CHANNELS.')
    expect(imageSource).toContain('IMAGE_IPC_CHANNELS.pickAndStageReferences')
    expect(imageSource).not.toContain('MEDIA_IPC_CHANNELS.')
  })
})
