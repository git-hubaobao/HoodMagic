import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLocalAssetUploadService } from './LocalAssetUploadService'
import { VideoToolDataStore } from '../videoToolDataStore'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup() })

const fixture = async () => {
  const root = resolve('../../tmp/canvas-readonly-original-facts')
  await mkdir(root, { recursive: true })
  const directory = await mkdtemp(join(root, 'case-'))
  cleanups.push(() => rm(directory, { recursive: true, force: true }))
  const store = new VideoToolDataStore(join(directory, 'data.json'))
  const readData = vi.fn(() => store.read())
  const service = createLocalAssetUploadService({
    dataStore: store, readData, localAssetResultsDir: join(directory, 'assets'),
    dialog: { showOpenDialog: vi.fn() }, objectStorageService: {}, assetService: {}, assetLibraryRuntime: {}, resolveAssetProviderContext: vi.fn(),
  } as unknown as Parameters<typeof createLocalAssetUploadService>[0])
  const bytes = await sharp({ create: { width: 14, height: 11, channels: 3, background: '#f00' } }).png().toBuffer()
  const uploaded = await service.uploadLocalAssetFile({
    targetLibrary: 'local', assetType: 'Image', fileName: 'source.png', mimeType: 'image/png', bytes: Uint8Array.from(bytes).buffer,
  })
  await store.transact(data => ({ ...data, assetCache: { ...data.assetCache, items: data.assetCache.items.map(asset => {
    const copy = { ...asset }; delete copy.videoInputMediaFacts; delete copy.width; delete copy.height
    return copy
  }) } }))
  const asset = (await store.read()).assetCache.items.find(item => item.id === uploaded.asset!.id)!
  const transaction = vi.spyOn(store, 'transact')
  return { store, readData, service, asset, transaction }
}

describe('readonly original media facts for locked graph admission', () => {
  it('measures the original image without publishing data and preserves the normal persistent upgrade path', async () => {
    const f = await fixture(), before = await f.store.readStrict()
    const measured = await f.service.ensureImportedOwnerMediaFacts(f.asset.id, { persist: false })
    expect(measured).toMatchObject({ id: f.asset.id, contentHash: f.asset.contentHash, width: 14, height: 11,
      videoInputMediaFacts: { width: 14, height: 11, mimeType: 'image/png', sizeBytes: f.asset.sizeBytes } })
    expect(f.transaction).not.toHaveBeenCalled()
    expect(await f.store.readStrict()).toEqual(before)
    expect(await f.service.ensureImportedOwnerMediaFacts(f.asset.id)).toEqual(measured)
    expect(f.transaction).toHaveBeenCalledOnce()
    expect((await f.store.readStrict()).assetCache.items[0]).toEqual(measured)
  })

  it('rejects changed original bytes before returning readonly facts', async () => {
    const f = await fixture()
    await writeFile(f.asset.localFilePath!, 'tampered')
    await expect(f.service.ensureImportedOwnerMediaFacts(f.asset.id, { persist: false })).rejects.toThrow('invalid_local_asset_original')
    expect(f.transaction).not.toHaveBeenCalled()
    expect((await f.store.readStrict()).assetCache.items[0]?.videoInputMediaFacts).toBeUndefined()
  })

  it.each(['deleted', 'changed'] as const)('does not return a stale original when its registration was %s during inspection', async change => {
    const f = await fixture(), before = await f.store.read()
    const after = { ...before, assetCache: { ...before.assetCache, items: change === 'deleted' ? [] :
      before.assetCache.items.map(asset => ({ ...asset, contentHash: 'f'.repeat(64) })) } }
    f.readData.mockResolvedValueOnce(before).mockResolvedValueOnce(after)
    const inspection = f.service.ensureImportedOwnerMediaFacts(f.asset.id, { persist: false })
    if (change === 'deleted') await expect(inspection).resolves.toBeUndefined()
    else await expect(inspection).rejects.toThrow('imported_asset_identity_conflict')
    expect(f.transaction).not.toHaveBeenCalled()
    expect((await f.store.readStrict()).assetCache.items[0]?.videoInputMediaFacts).toBeUndefined()
  })
})
