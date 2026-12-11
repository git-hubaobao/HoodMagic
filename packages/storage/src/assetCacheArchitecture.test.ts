import type { AssetItem } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import { createDefaultVideoToolData, sanitizeVideoToolData, toPersistedVideoToolData, updateAssetCache } from './index'

const item = (id: string, libraryKind: NonNullable<AssetItem['libraryKind']>): AssetItem => ({
  id,
  name: id,
  assetUrl: libraryKind === 'virtual_human' ? `asset://${id}` : `https://cdn.example/${id}`,
  assetType: 'Image',
  status: 'Active',
  libraryKind,
})

describe('asset cache architecture', () => {
  it('round-trips Main-owned retained input identity without collapsing equal-byte aliases', () => {
    const data = createDefaultVideoToolData()
    const source = { ...item('source', 'local'), contentHash: 'a'.repeat(64) }
    const input = {
      ...source,
      id: 'target',
      localAssetOwner: {
        kind: 'canvas_input' as const,
        workspaceItemId: 'canvas-A',
        operationId: 'transfer-A',
        dependencyKey: 'image:0',
      },
    }
    data.assetCache.items = [source, input]
    const restored = sanitizeVideoToolData(JSON.parse(JSON.stringify(toPersistedVideoToolData(data))))
    expect(restored.assetCache.items).toEqual([source, input])
    expect(updateAssetCache(restored, [], []).assetCache.items).toEqual([source, input])
  })
  it('preserves local and public assets when the remote virtual-human inventory refreshes', () => {
    const data = createDefaultVideoToolData()
    data.assetCache.groups = [
      { id: -1000, name: 'Local references', libraryKind: 'local' },
      { id: -1001, name: 'Cloud references', libraryKind: 'public_url' },
      { id: 7, name: 'Stale human', libraryKind: 'virtual_human' },
    ]
    data.assetCache.items = [
      item('local-1', 'local'),
      item('public-1', 'public_url'),
      item('stale-human', 'virtual_human'),
    ]

    const updated = updateAssetCache(
      data,
      [{ id: 8, name: 'Character group' }],
      [item('active-human', 'virtual_human')],
    )

    expect(updated.assetCache.items.map((asset) => asset.id)).toEqual(['local-1', 'public-1', 'active-human'])
    expect(updated.assetCache.items[2]).toMatchObject({
      libraryKind: 'virtual_human',
      sourceType: 'remote',
    })
    expect(updated.assetCache.groups).toEqual([
      { id: -1000, name: 'Local references', libraryKind: 'local' },
      { id: -1001, name: 'Cloud references', libraryKind: 'public_url' },
      {
        id: 8,
        name: 'Character group',
        libraryKind: 'virtual_human',
      },
    ])
  })
})
