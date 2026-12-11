import type { AssetItem } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import { createMainVideoStaticAssetContentIdentityResolver } from './MainWorkflowRuntimeDependencies'

const contentHash = 'a'.repeat(64)

const asset = (overrides: Partial<AssetItem> = {}): AssetItem => ({
  id: 'asset-local-image',
  name: 'Local frame',
  assetUrl: 'hoodmagic-media://assets/asset-local-image',
  assetType: 'Image',
  status: 'Active',
  libraryKind: 'local',
  localFilePath: 'C:\\hoodmagic\\assets\\asset-local-image.png',
  contentHash,
  ...overrides,
})

const assetWithoutLocalFile = (): AssetItem => {
  const candidate = asset()
  delete candidate.localFilePath
  return candidate
}

describe('createMainVideoStaticAssetContentIdentityResolver', () => {
  it('returns a canonical identity only for an active locally owned asset with Main-verified bytes', async () => {
    const readData = vi.fn(async () => ({ assetCache: { items: [asset()] } }))
    const resolveIdentity = createMainVideoStaticAssetContentIdentityResolver(readData)

    await expect(
      resolveIdentity({ workflowId: 'workflow-1', assetId: 'asset-local-image', mediaKind: 'image' }),
    ).resolves.toBe(`sha256:${contentHash}`)
    expect(readData).toHaveBeenCalledExactlyOnceWith()
  })

  it.each([
    ['a mismatched media type', asset({ assetType: 'Video' }), 'image'],
    ['a non-active asset', asset({ status: 'Failed' }), 'image'],
    ['a public remote asset', asset({ libraryKind: 'public_url' }), 'image'],
    ['an asset without owned local bytes', assetWithoutLocalFile(), 'image'],
    ['a non-canonical content hash', asset({ contentHash: contentHash.toUpperCase() }), 'image'],
  ] as const)('fails closed for %s', async (_label, candidate, mediaKind) => {
    const resolveIdentity = createMainVideoStaticAssetContentIdentityResolver(async () => ({
      assetCache: { items: [candidate] },
    }))

    await expect(
      resolveIdentity({ workflowId: 'workflow-1', assetId: candidate.id, mediaKind }),
    ).resolves.toBeUndefined()
  })

  it('fails closed when the requested asset no longer exists in Main-owned state', async () => {
    const resolveIdentity = createMainVideoStaticAssetContentIdentityResolver(async () => ({
      assetCache: { items: [] },
    }))

    await expect(
      resolveIdentity({ workflowId: 'workflow-1', assetId: 'deleted-asset', mediaKind: 'image' }),
    ).resolves.toBeUndefined()
  })
})
