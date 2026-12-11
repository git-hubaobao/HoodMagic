import type { BrowserWindow } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { createLocalAssetUploadService } from './LocalAssetUploadService'

describe('existing local importer window ownership', () => {
  it.each(['Image', 'Video', 'Audio'] as const)(
    'binds %s selection to its caller window and preserves cancellation',
    async (assetType) => {
      const showOpenDialog = vi.fn(async () => ({ canceled: true, filePaths: [] }))
      const service = createLocalAssetUploadService({
        dataStore: {},
        readData: vi.fn(),
        localAssetResultsDir: 'tmp/owned-import-no-writes',
        dialog: { showOpenDialog },
        objectStorageService: {},
        assetService: {},
        assetLibraryRuntime: {},
        resolveAssetProviderContext: vi.fn(),
      } as unknown as Parameters<typeof createLocalAssetUploadService>[0])
      const owner = { webContents: { id: 20 } } as BrowserWindow
      await expect(service.importLocalAssets({ assetType, allowMultiple: false }, owner)).resolves.toEqual({
        cancelled: true,
        items: [],
      })
      expect(showOpenDialog).toHaveBeenCalledExactlyOnceWith(
        owner,
        expect.objectContaining({
          properties: ['openFile'],
          filters: [
            {
              name: assetType === 'Image' ? '图片素材' : assetType === 'Video' ? '视频素材' : '音频素材',
              extensions:
                assetType === 'Image'
                  ? ['png', 'jpg', 'jpeg', 'webp']
                  : assetType === 'Video'
                    ? ['mp4', 'mov']
                    : ['mp3', 'wav'],
            },
          ],
        }),
      )
    },
  )

  it('leaves the existing Canvas/library default unowned picker and multi-select behavior unchanged', async () => {
    const showOpenDialog = vi.fn(async () => ({ canceled: true, filePaths: [] }))
    const service = createLocalAssetUploadService({
      dataStore: {},
      readData: vi.fn(),
      localAssetResultsDir: 'tmp/owned-import-no-writes',
      dialog: { showOpenDialog },
      objectStorageService: {},
      assetService: {},
      assetLibraryRuntime: {},
      resolveAssetProviderContext: vi.fn(),
    } as unknown as Parameters<typeof createLocalAssetUploadService>[0])
    await expect(service.importLocalAssets()).resolves.toEqual({ cancelled: true, items: [] })
    expect(showOpenDialog).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: '图片素材', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
      }),
    )
  })
})
