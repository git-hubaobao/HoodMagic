import { describe, expect, it } from 'vitest'

import { createCompleteLegacyVideoToolDataV2 } from '../test/__tests__/fixtures/legacyVideoToolDataV2.fixture'
import { parseLegacyVideoToolDataV2 } from './legacyVideoToolDataV2'

describe('parseLegacyVideoToolDataV2', () => {
  it('accepts a complete V2 document without changing its fields', () => {
    const document = createCompleteLegacyVideoToolDataV2()

    expect(parseLegacyVideoToolDataV2(document)).toBe(document)
  })

  it.each([
    { version: 2 },
    { ...createCompleteLegacyVideoToolDataV2(), workspaceItems: undefined },
    { ...createCompleteLegacyVideoToolDataV2(), tasks: null },
    { ...createCompleteLegacyVideoToolDataV2(), assetCache: { groups: [] } },
  ])('rejects an incomplete or malformed V2 document', (document) => {
    expect(() => parseLegacyVideoToolDataV2(document)).toThrow(TypeError)
  })
})
