import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'
import type {
  Image2AdapterErrorShape,
  Image2EditImage,
  Image2EditMaskColorMode,
  Image2EditMaskSemantic,
  Image2EditRequest,
  Image2EditSubmitMode,
  Image2Fetch,
  Image2GeneratedImage,
  Image2GenerateRequest,
  Image2GenerateResult,
  Image2ProviderConfig,
  Image2RequestOptions,
  Image2RequestSummary,
  Image2RetryHint,
} from './index'
import * as image2 from './index'

type PublicTypeSurface = [
  Image2ProviderConfig,
  Image2Fetch,
  Image2RequestOptions,
  Image2RetryHint,
  Image2GenerateRequest,
  Image2EditImage,
  Image2EditSubmitMode,
  Image2EditMaskSemantic,
  Image2EditMaskColorMode,
  Image2EditRequest,
  Image2GeneratedImage,
  Image2GenerateResult,
  Image2RequestSummary,
  Image2AdapterErrorShape,
]

const sourceRoot = dirname(fileURLToPath(import.meta.url))
const productionModules = [
  'index.ts',
  'client.ts',
  'imagePayload.ts',
  'request.ts',
  'response.ts',
  'transport.ts',
  'types.ts',
  'boundedSse.ts',
  'imageStreams.ts',
] as const

const readModule = (name: (typeof productionModules)[number]): string => readFileSync(join(sourceRoot, name), 'utf8')

describe('image2 module structure', () => {
  it('keeps the public entry as a compatibility facade with the stable runtime and type surface', () => {
    const facade = readModule('index.ts')
    const executableStatements = facade
      .split(/\r?\n/u)
      .filter((line) => line.trim().length > 0)
      .filter((line) => !/^\s*export(?:\s+type)?\s/u.test(line))
      .filter((line) => !/^\s*[A-Za-z][A-Za-z0-9]*,?\s*$/u.test(line))
      .filter((line) => !/^\s*\}\s+from\s/u.test(line))
    const publicTypeSurface: PublicTypeSurface | undefined = undefined

    void publicTypeSurface
    expect(executableStatements).toEqual([])
    expect(Object.keys(image2).sort()).toEqual([
      'Image2AdapterError',
      'generateImageEditWithImage2',
      'generateImageWithImage2',
      'isDataUrl',
      'isHttpUrl',
      'looksLikeBase64Image',
      'normalizeImagePayload',
    ])
  })
  it('keeps framing, provider events and request compilation behind their respective boundaries', () => {
    const framing = readModule('boundedSse.ts')
    const events = readModule('imageStreams.ts')
    const request = readModule('request.ts')
    expect(framing).not.toMatch(/from\s+['"]\.\/(?:client|request|response|transport|imageStreams)['"]/u)
    expect(events).not.toMatch(/from\s+['"]\.\/(?:client|request|transport)['"]/u)
    expect(request).not.toMatch(/from\s+['"]\.\/(?:client|response|transport|imageStreams)['"]/u)
    expect(framing).not.toMatch(/\bfetch\s*\(/u)
    expect(events).not.toMatch(/\bfetch\s*\(/u)
    expect(request).not.toMatch(/\bfetch\s*\(/u)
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

  it('keeps implementation modules independent from the public facade', () => {
    const leafModules = productionModules.filter((name) => name !== 'index.ts')
    const violations = leafModules.filter((name) => /from\s+['\x22]\.\/index['\x22]/u.test(readModule(name)))

    expect(violations).toEqual([])
  })
})
