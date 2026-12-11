import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

const sourceRoot = dirname(fileURLToPath(import.meta.url))
const productionModules = [
  'video.ts',
  'videoContracts.ts',
  'videoIpcChannels.ts',
  'providerConfigurationV5Contracts.ts',
] as const

const readModule = (name: (typeof productionModules)[number]): string => readFileSync(join(sourceRoot, name), 'utf8')

const importSpecifiers = (source: string): string[] =>
  [
    ...source.matchAll(/(?:from\s+|import\s*)['\x22]([^'\x22]+)['\x22]|import\(\s*['\x22]([^'\x22]+)['\x22]\s*\)/gu),
  ].flatMap((match) => {
    const specifier = match[1] ?? match[2]
    return specifier === undefined ? [] : [specifier]
  })

describe('shared video structure', () => {
  it('keeps contract leaves independent from the public video facade', () => {
    const violations = productionModules
      .slice(2)
      .flatMap((name) =>
        importSpecifiers(readModule(name)).some((specifier) => specifier === './video') ? [name] : [],
      )

    expect(violations).toEqual([])
  })

  it('keeps the contracts facade limited to re-exporting cohesive leaves', () => {
    const facade = readModule('videoContracts.ts')

    expect(facade.trim().split(/\r?\n/u)).toEqual([`export * from './videoIpcChannels'`])
  })

  it('does not expose retired V4 media configuration DTOs from the active facade', () => {
    const source = readModule('video.ts')
    const retiredPublicTypes = [
      'MediaCatalogPublicDto',
      'MediaCredentialStatusPublicDto',
      'CreateMediaProviderRequest',
      'UpdateMediaProviderRequest',
      'CreateMediaModelRequest',
      'UpdateMediaModelRequest',
      'CreateImageProviderProfileRequest',
      'UpdateImageProviderProfileRequest',
      'CreateImageModelConfigRequest',
      'UpdateImageModelConfigRequest',
    ]

    expect(retiredPublicTypes.filter((typeName) => source.includes(typeName))).toEqual([])
    expect(source).not.toContain('baseUrl:')
  })
})
