import { describe, expect, it } from 'vitest'

import { sanitizeEmbeddedAsset, sanitizeImageArtifactSnapshot } from './workflowSanitizerPrimitives'

const safeSnapshot = {
  id: 'artifact-1',
  taskId: 'task-1',
  outputId: 'output-1',
  outputIndex: 0,
  fileUrl: 'hoodmagic-image://artifact/artifact-1',
  mimeType: 'image/png',
  sizeBytes: 128,
  source: 'provider_base64',
  promotions: [],
  createdAt: '2026-07-17T00:00:00.000Z',
}

describe('workflow sanitizer artifact boundary', () => {
  it('accepts a renderer-safe image snapshot and keeps only safe artifact/display fields', () => {
    const sanitized = sanitizeImageArtifactSnapshot(safeSnapshot)

    expect(sanitized).toEqual(safeSnapshot)
    expect(sanitized).not.toHaveProperty('contentHash')
    expect(sanitized).not.toHaveProperty('contentIdentity')
  })

  it('rejects a snapshot carrying Main-only content identity fields', () => {
    expect(
      sanitizeImageArtifactSnapshot({
        ...safeSnapshot,
        contentHash: 'a'.repeat(64),
        contentIdentity: `sha256:${'a'.repeat(64)}`,
      }),
    ).toBeUndefined()
  })
})


it('retains bounded original display dimensions through embedded asset restoration', () => {
  const asset = {assetId: 'original', assetUrl: 'asset://original', name: 'Portrait', status: 'Active', namespace: 'hoodmagic', width: 1080, height: 1920}
  expect(sanitizeEmbeddedAsset(asset)).toEqual(asset)
  for(const width of [0, -1, Infinity, NaN, 65537]) expect(sanitizeEmbeddedAsset({...asset, width})).toBeUndefined()
})
