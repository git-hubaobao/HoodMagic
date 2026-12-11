import { join, resolve } from 'node:path'
import type { AssetItem } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({ ipcMain: { handle: vi.fn() } }))
vi.mock('electron', () => ({ ipcMain: electron.ipcMain }))
import { registerAssetLibraryIpc } from './assets/registerAssetLibraryIpc'

import {
  collapseEquivalentLocalAssets,
  equivalentLocalAssetIds,
  findEquivalentLocalAsset,
} from './localAssetDeduplication'

const localAsset = (id: string, overrides: Partial<AssetItem> = {}): AssetItem => ({
  id,
  name: `${id}.png`,
  assetUrl: `hoodmagic-image://artifact/${id}`,
  assetType: 'Image',
  status: 'Active',
  sourceType: 'local_file',
  libraryKind: 'local',
  contentHash: 'same-content',
  ...overrides,
})

describe('local asset deduplication', () => {
  it('returns persistent filtered and deduplicated lists for local and historical library kinds', async () => {
    electron.ipcMain.handle.mockClear()
    const local = localAsset('local')
    const duplicate = localAsset('duplicate')
    const grouped = localAsset('grouped', { groupId: -1000 })
    const publicAsset = localAsset('public', { sourceType: 'remote', libraryKind: 'public_url' })
    const historical = localAsset('historical', { sourceType: 'remote', libraryKind: 'virtual_human' })
    const pendingImport = localAsset('pending', { pendingProjectImportId: 'unpublished-project' })
    const readData = vi.fn(async () => ({ assetCache: { groups: [], items: [local, duplicate, grouped, publicAsset, historical, pendingImport] } }))
    registerAssetLibraryIpc({
      readData,
      localAssets: { toRendererAsset: (asset: AssetItem) => asset },
      localAssetResultsDir: resolve('tmp', 'dedup-local-assets'),
    } as unknown as Parameters<typeof registerAssetLibraryIpc>[0])
    const handler = electron.ipcMain.handle.mock.calls.find(([channel]) => channel === 'video-tool:list-assets')![1]
    for (const [libraryKind, expected] of [
      ['all', [local, grouped, publicAsset, historical]],
      ['local', [local, grouped]],
      ['public_url', [publicAsset]],
      ['virtual_human', [historical]],
    ] as const) {
      await expect(handler({}, { libraryKind, forceRefresh: true, allPages: true })).resolves.toEqual({
        items: expected, rejectedItems: [], totalCount: expected.length, pageNumber: 1, pageSize: expected.length,
      })
    }
    await expect(handler({}, { libraryKind: 'all', groupId: -1000 })).resolves.toMatchObject({ items: [grouped], totalCount: 1 })
    expect(readData).toHaveBeenCalledTimes(5)
  })

  it('keeps the first local asset for the same content and group', () => {
    const first = localAsset('first')
    const duplicate = localAsset('duplicate')

    expect(findEquivalentLocalAsset([first], duplicate)).toBe(first)
    expect(collapseEquivalentLocalAssets([first, duplicate])).toEqual([first])
  })

  it('keeps identical content when it belongs to different groups or media types', () => {
    const ungrouped = localAsset('ungrouped')
    const grouped = localAsset('grouped', { groupId: -1000 })
    const video = localAsset('video', { assetType: 'Video' })

    expect(collapseEquivalentLocalAssets([ungrouped, grouped, video])).toEqual([ungrouped, grouped, video])
  })

  it('returns every equivalent id so one delete clears historical duplicates', () => {
    const first = localAsset('first')
    const duplicate = localAsset('duplicate')
    const other = localAsset('other', { contentHash: 'other-content' })

    expect(equivalentLocalAssetIds([first, duplicate, other], first)).toEqual(new Set(['first', 'duplicate']))
  })

  it('isolates Main-owned Canvas inputs from source and other retained input identities', () => {
    const source = localAsset('source')
    const owner = {
      kind: 'canvas_input' as const,
      workspaceItemId: 'canvas-A',
      operationId: 'transfer-A',
      dependencyKey: 'image:0',
    }
    const target = { ...localAsset('target'), localAssetOwner: owner }
    const other = { ...localAsset('other-target'), localAssetOwner: { ...owner, operationId: 'transfer-B' } }
    const assets = [source, target, other]

    expect(findEquivalentLocalAsset([source], target)).toBeUndefined()
    expect(collapseEquivalentLocalAssets(assets)).toEqual(assets)
    expect(equivalentLocalAssetIds(assets, source)).toEqual(new Set([source.id]))
    expect(equivalentLocalAssetIds(assets, target)).toEqual(new Set([target.id]))
  })

  it('does not grant ownership just because an ordinary duplicate has a chat-input prefix', () => {
    const source = localAsset('source')
    const duplicate = localAsset('chat-input-not-a-retained-owner')
    expect(collapseEquivalentLocalAssets([source, duplicate])).toEqual([source])
    expect(equivalentLocalAssetIds([source, duplicate], source)).toEqual(new Set([source.id, duplicate.id]))
  })

  it('only recognizes legacy project identities inside the exact controlled import directory', () => {
    const root = resolve('tmp', 'dedup-local-assets'), owner = '00000000-0000-4000-8000-000000000001'
    const source = localAsset('source', { contentHash: 'a'.repeat(64) })
    for (const path of [join(root, 'elsewhere', owner, 'target.png'), join(root, 'project-imports', owner, 'different.png'), join(root, 'project-imports', 'not-an-owner', 'target.png')]) {
      const target = localAsset('target', { contentHash: source.contentHash!, localFilePath: path })
      expect(collapseEquivalentLocalAssets([source, target], root)).toEqual([source])
    }
  })

  it('does not collapse remote or hashless local assets', () => {
    const remote = localAsset('remote', {
      sourceType: 'remote',
      libraryKind: 'public_url',
    })
    const { contentHash: _contentHash, ...hashless } = localAsset('hashless')

    expect(collapseEquivalentLocalAssets([remote, remote, hashless, hashless])).toEqual([
      remote,
      remote,
      hashless,
      hashless,
    ])
  })
})
