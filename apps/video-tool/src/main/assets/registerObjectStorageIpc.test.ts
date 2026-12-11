import { describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({
  ipcMain: { handle: vi.fn() },
}))

vi.mock('electron', () => ({ ipcMain: electron.ipcMain }))

import { registerObjectStorageIpc } from './registerObjectStorageIpc'

const contentHash = 'a'.repeat(64)
const asset = {
  id: 'public-smoke-image',
  name: 'Canvas remote asset smoke image.png',
  assetUrl: 'https://cdn.example.test/smoke/image.png',
  assetType: 'Image' as const,
  status: 'Active' as const,
  sourceType: 'remote' as const,
  libraryKind: 'public_url' as const,
  sizeBytes: 12,
  contentHash,
  width: 2,
  height: 2,
  objectStorageVendor: 'aliyun-oss' as const,
  objectStorageBucket: 'smoke-bucket',
  objectStorageKey: 'smoke/image.png',
}

const data = () => ({
  assetCache: { groups: [], items: [asset] },
  settings: {
    objectStorage: {
      enabled: true,
      vendor: 'aliyun-oss' as const,
      authMode: 'sts' as const,
      credentialRefreshBeforeExpireSeconds: 60,
      region: 'cn-test',
      endpoint: 'https://oss.example.test',
      bucket: 'smoke-bucket',
      publicDomain: 'https://cdn.example.test',
      generatePublicUrl: true,
      autoCreateSeedanceAsset: false,
      autoPollAssetActive: false,
    },
  },
})

const register = () => {
  electron.ipcMain.handle.mockClear()
  const objectStorageService = { deleteObject: vi.fn(), headObject: vi.fn(), testConnection: vi.fn() }
  const dataStore = { transact: vi.fn(async (mutate) => mutate(data())) }
  registerObjectStorageIpc({
    dataStore,
    readData: vi.fn(async () => data()),
    objectStorageService,
    getTemporaryCredentials: vi.fn(),
    uploadTestFile: vi.fn(),
  } as never)
  const handler = (channel: string) => {
    const candidate = electron.ipcMain.handle.mock.calls.find(([registered]) => registered === channel)?.[1]
    if (!candidate) throw new Error(`Missing handler ${channel}.`)
    return candidate as (event: unknown, payload: unknown) => Promise<unknown>
  }
  return { dataStore, handler, objectStorageService }
}

describe('registerObjectStorageIpc remote asset smoke boundary', () => {
  it('is unavailable outside the explicit smoke environment', async () => {
    const previous = process.env.HOODMAGIC_CANVAS_REMOTE_ASSET_SMOKE
    delete process.env.HOODMAGIC_CANVAS_REMOTE_ASSET_SMOKE
    const { handler, objectStorageService } = register()

    await expect(handler('video-tool:canvas-remote-asset-smoke-verify')({}, asset.id)).rejects.toThrow(
      'canvas_remote_asset_smoke_unavailable',
    )
    expect(objectStorageService.headObject).not.toHaveBeenCalled()
    if (previous === undefined) delete process.env.HOODMAGIC_CANVAS_REMOTE_ASSET_SMOKE
    else process.env.HOODMAGIC_CANVAS_REMOTE_ASSET_SMOKE = previous
  })

  it('verifies only Main-owned smoke assets against the exact object metadata', async () => {
    const previous = process.env.HOODMAGIC_CANVAS_REMOTE_ASSET_SMOKE
    process.env.HOODMAGIC_CANVAS_REMOTE_ASSET_SMOKE = '1'
    const { handler, objectStorageService } = register()
    objectStorageService.headObject.mockResolvedValue({ exists: true, size: asset.sizeBytes, contentHash })

    await expect(handler('video-tool:canvas-remote-asset-smoke-verify')({}, asset.id)).resolves.toEqual({
      contentHashMatchesHead: true,
      imageDimensions: { width: 2, height: 2 },
    })
    expect(objectStorageService.headObject).toHaveBeenCalledWith(
      asset.objectStorageKey,
      expect.objectContaining(data().settings.objectStorage),
    )
    if (previous === undefined) delete process.env.HOODMAGIC_CANVAS_REMOTE_ASSET_SMOKE
    else process.env.HOODMAGIC_CANVAS_REMOTE_ASSET_SMOKE = previous
  })

  it('deletes unique Main-verified smoke objects before removing their cache records', async () => {
    const previous = process.env.HOODMAGIC_CANVAS_REMOTE_ASSET_SMOKE
    process.env.HOODMAGIC_CANVAS_REMOTE_ASSET_SMOKE = '1'
    const { dataStore, handler, objectStorageService } = register()
    objectStorageService.deleteObject.mockResolvedValue(undefined)

    await expect(handler('video-tool:canvas-remote-asset-smoke-cleanup')({}, [asset.id])).resolves.toEqual({
      deletedObjectCount: 1,
      removedAssetCount: 1,
    })
    expect(objectStorageService.deleteObject).toHaveBeenCalledWith(
      asset.objectStorageKey,
      expect.objectContaining(data().settings.objectStorage),
    )
    expect(dataStore.transact).toHaveBeenCalledOnce()
    if (previous === undefined) delete process.env.HOODMAGIC_CANVAS_REMOTE_ASSET_SMOKE
    else process.env.HOODMAGIC_CANVAS_REMOTE_ASSET_SMOKE = previous
  })
})
