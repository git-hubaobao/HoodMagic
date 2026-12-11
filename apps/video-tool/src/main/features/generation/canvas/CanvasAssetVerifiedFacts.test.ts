import type { AssetItem } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import {
  canvasAssetExpectedIdentity,
  CanvasAssetVerifiedFactsConflictError,
  createMainCanvasAssetVerifiedFactsStore,
} from './CanvasAssetVerifiedFacts'

const asset = (overrides: Partial<AssetItem> = {}): AssetItem => ({
  id: 'asset-1',
  name: 'source.png',
  assetUrl: 'hoodmagic-image://artifact/asset-1',
  assetType: 'Image',
  status: 'Active',
  sourceType: 'local_file',
  libraryKind: 'local',
  localFilePath: 'C:\\managed\\asset-1.png',
  ...overrides,
})

const hash = 'a'.repeat(64)

describe('Canvas asset verified facts store', () => {
  it('atomically fills absent verified facts and returns the persisted record', async () => {
    let data = {
      assetCache: { groups: [], items: [asset()], updatedAt: '2026-08-28T00:00:00.000Z' },
    }
    const transact = vi.fn(async (mutate: (current: typeof data) => typeof data) => {
      data = mutate(data)
      return data
    })
    const store = createMainCanvasAssetVerifiedFactsStore({ transact } as never)
    const initialAsset = data.assetCache.items[0]
    if (!initialAsset) throw new Error('Expected initial asset.')

    const persisted = await store.persistVerifiedFacts({
      assetId: 'asset-1',
      expectedIdentity: canvasAssetExpectedIdentity(initialAsset),
      facts: {
        contentHash: hash,
        mimeType: 'image/png',
        sizeBytes: 31,
        width: 7,
        height: 5,
      },
    })

    expect(persisted).toEqual(
      expect.objectContaining({
        contentHash: hash,
        mimeType: 'image/png',
        sizeBytes: 31,
        width: 7,
        height: 5,
      }),
    )
    expect(data.assetCache.items[0]).toEqual(persisted)
    expect(data.assetCache.updatedAt).not.toBe('2026-08-28T00:00:00.000Z')
  })

  it('is idempotent for exact facts but rejects fact or identity conflicts without changing the stored asset', async () => {
    const complete = asset({ contentHash: hash, mimeType: 'image/png', sizeBytes: 31, width: 7, height: 5 })
    let data = { assetCache: { groups: [], items: [complete], updatedAt: '2026-08-28T00:00:00.000Z' } }
    const transact = vi.fn(async (mutate: (current: typeof data) => typeof data) => {
      data = mutate(data)
      return data
    })
    const store = createMainCanvasAssetVerifiedFactsStore({ transact } as never)
    const request = {
      assetId: complete.id,
      expectedIdentity: canvasAssetExpectedIdentity(complete),
      facts: { contentHash: hash, mimeType: 'image/png', sizeBytes: 31, width: 7, height: 5 },
    }

    await expect(store.persistVerifiedFacts(request)).resolves.toBe(complete)
    await expect(
      store.persistVerifiedFacts({ ...request, facts: { ...request.facts, width: 8, height: 5 } }),
    ).rejects.toBeInstanceOf(CanvasAssetVerifiedFactsConflictError)
    await expect(
      store.persistVerifiedFacts({
        ...request,
        expectedIdentity: { ...request.expectedIdentity, assetUrl: 'hoodmagic-image://artifact/replaced' },
      }),
    ).rejects.toBeInstanceOf(CanvasAssetVerifiedFactsConflictError)
    expect(data.assetCache.items).toEqual([complete])
    expect(data.assetCache.updatedAt).toBe('2026-08-28T00:00:00.000Z')
  })
})
