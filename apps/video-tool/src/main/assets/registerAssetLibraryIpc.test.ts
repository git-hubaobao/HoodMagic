import { describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({
  ipcMain: { handle: vi.fn() },
}))

vi.mock('electron', () => ({ ipcMain: electron.ipcMain }))

import { registerAssetLibraryIpc } from './registerAssetLibraryIpc'

const expectedChannels = [
  'video-tool:list-asset-groups',
  'video-tool:create-asset-group',
  'video-tool:delete-asset-group',
  'video-tool:list-assets',
  'video-tool:get-asset',
  'video-tool:rename-asset',
  'video-tool:delete-asset',
  'video-tool:import-local-assets',
  'video-tool:upload-local-asset-file',
  'video-tool:plan-local-asset-upload',
  'video-tool:stage-local-asset-reference',
] as const

describe('registerAssetLibraryIpc', () => {
  it('awaits Main cover projection for managed lists/get and strips Main-only original fields afterwards', async () => {
    electron.ipcMain.handle.mockClear()
    const raw = { id: 'legacy-video', name: 'Clip', assetType: 'Video', status: 'Active', libraryKind: 'local',
      assetUrl: 'hoodmagic-media://artifact/legacy-video', localFilePath: 'C:/private/clip.mp4' }
    const projectAssetPreviews = vi.fn(async (assets: typeof raw[]) => assets.map(asset => ({
      ...asset, originalAvailability: 'available', previewState: 'ready', thumbnailUrl: 'hoodmagic-image://artifact/cover',
    })))
    const toRendererAsset = vi.fn((asset) => {
      const { localFilePath: _private, ...dto } = asset
      return dto
    })
    registerAssetLibraryIpc({
      readData: async () => ({ assetCache: { groups: [], items: [raw] } }),
      localAssets: { toRendererAsset }, projectAssetPreviews,
      localAssetResultsDir: 'C:/private',
    } as unknown as Parameters<typeof registerAssetLibraryIpc>[0])
    const handler = (channel: string) => electron.ipcMain.handle.mock.calls.find(([name]) => name === channel)![1]
    const result = await handler('video-tool:list-assets')({}, { libraryKind: 'local' })
    expect(result.items[0]).toMatchObject({ id: raw.id, thumbnailUrl: 'hoodmagic-image://artifact/cover', previewState: 'ready' })
    expect(result.items[0]).not.toHaveProperty('localFilePath')
    expect(await handler('video-tool:get-asset')({}, raw.id)).toEqual(result.items[0])
    expect(projectAssetPreviews).toHaveBeenCalledTimes(2)
    expect(toRendererAsset).toHaveBeenCalledTimes(2)
    expect(raw).not.toHaveProperty('thumbnailUrl')
  })
  it('owns the complete asset library IPC boundary without duplicate registration', () => {
    electron.ipcMain.handle.mockClear()

    registerAssetLibraryIpc({
      dataStore: {},
      readData: vi.fn(),
      assetService: {},
      assetLibraryRuntime: {},
      localAssets: {},
      localAssetResultsDir: 'C:/hoodmagic/local-assets',
      imageReferenceStagingService: {},
      getAssetConfig: vi.fn(),
      getAssetContext: vi.fn(),
    } as unknown as Parameters<typeof registerAssetLibraryIpc>[0])

    const channels = electron.ipcMain.handle.mock.calls.map(([channel]) => channel)
    expect(channels).toEqual(expectedChannels)
    expect(new Set(channels).size).toBe(expectedChannels.length)
  })

  it('lists local and retired historical groups without contacting any remote provider', async () => {
    electron.ipcMain.handle.mockClear()
    const getAssetContext = vi.fn(async () => {
      throw new Error('HoodMagic asset provider is not configured.')
    })
    const localGroup = { id: -1000, name: 'Local', libraryKind: 'local' as const, assetCount: 0 }
    const remoteGroup = { id: 7, name: 'Remote', libraryKind: 'virtual_human' as const, assetCount: 1 }
    registerAssetLibraryIpc({
      dataStore: {},
      readData: vi.fn(async () => ({
        assetCache: { groups: [localGroup, remoteGroup], items: [], updatedAt: '2026-08-02T00:00:00.000Z' },
      })),
      assetService: {},
      assetLibraryRuntime: {},
      localAssets: {},
      localAssetResultsDir: 'C:/hoodmagic/local-assets',
      imageReferenceStagingService: {},
      getAssetConfig: vi.fn(),
      getAssetContext,
    } as unknown as Parameters<typeof registerAssetLibraryIpc>[0])
    const handler = electron.ipcMain.handle.mock.calls.find(
      ([channel]) => channel === 'video-tool:list-asset-groups',
    )?.[1] as ((event: unknown, libraryKind: 'all') => Promise<unknown>) | undefined
    if (!handler) throw new Error('Asset group handler was not registered.')

    await expect(handler({}, 'all')).resolves.toMatchObject({
      groups: [localGroup, remoteGroup],
      cache: { source: 'persistent', offlineSnapshot: false, fetchedAt: '2026-08-02T00:00:00.000Z' },
    })

    await expect(handler({}, 'all')).resolves.toMatchObject({ groups: [localGroup, remoteGroup] })
    expect(getAssetContext).not.toHaveBeenCalled()
  })
})
