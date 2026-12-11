import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it, vi } from 'vitest'
import { createLocalAssetUploadService } from './LocalAssetUploadService'
import { VideoToolDataStore } from '../videoToolDataStore'
import { bundledVideoTranscoder } from '../videos/videoPreviewProxy'

const fixture = async (kind: 'Video' | 'Audio') => {
  const root = resolve('../../tmp/canvas-uploaded-media-facts')
  await mkdir(root, { recursive: true })
  const dir = await mkdtemp(join(root, 'case-')), file = join(dir, kind === 'Video' ? 'source.mp4' : 'source.mp3')
  await promisify(execFile)(bundledVideoTranscoder(), ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i',
    kind === 'Video' ? 'color=c=blue:s=1280x720:r=25:d=5' : 'sine=frequency=440:duration=5',
    ...(kind === 'Video' ? ['-c:v', 'libx264', '-pix_fmt', 'yuv420p'] : ['-c:a', 'libmp3lame']), file], { windowsHide: true })
  const store = new VideoToolDataStore(join(dir, 'data.json'))
  const service = createLocalAssetUploadService({ dataStore: store, readData: () => store.read(), localAssetResultsDir: join(dir, 'assets'),
    dialog: { showOpenDialog: vi.fn() }, objectStorageService: {}, assetService: {}, assetLibraryRuntime: {}, resolveAssetProviderContext: vi.fn(),
  } as unknown as Parameters<typeof createLocalAssetUploadService>[0])
  const bytes = await readFile(file)
  const uploaded = await service.uploadLocalAssetFile({ targetLibrary: 'local', assetType: kind, fileName: kind === 'Video' ? 'source.mp4' : 'source.mp3',
    mimeType: kind === 'Video' ? 'video/mp4' : 'audio/mpeg', bytes: Uint8Array.from(bytes).buffer })
  const clearFacts = () => store.transact(data => ({ ...data, assetCache: { ...data.assetCache, items: data.assetCache.items.map(a => {
    const copy = { ...a }
    delete copy.videoInputMediaFacts
    return copy
  }) } }))
  return { service, store, uploaded, clearFacts }
}

describe('Canvas byte uploads preserve authoritative decoded media facts', () => {
  it.each(['Video', 'Audio'] as const)('persists %s facts through the real byte upload path', async kind => {
    const f = await fixture(kind)
    expect(f.uploaded.asset?.videoInputMediaFacts).toMatchObject({ durationSeconds: expect.any(Number), mimeType: kind === 'Video' ? 'video/mp4' : 'audio/mpeg' })
    const asset = (await f.store.read()).assetCache.items[0]!
    expect(asset.videoInputMediaFacts!.durationSeconds).toBeGreaterThanOrEqual(5)
    if (kind === 'Video') expect(asset.videoInputMediaFacts).toMatchObject({ width: 1280, height: 720, framesPerSecond: 25, codec: 'avc1' })
  })
  it.each(['explicit-library', 'legacy-library'])('upgrades a historical %s upload from its exact original and rejects changed bytes', async library => {
    const f = await fixture('Video')
    await f.clearFacts()
    if (library === 'legacy-library') await f.store.transact(data => ({ ...data, assetCache: { ...data.assetCache, items: data.assetCache.items.map(a => {
      const copy = { ...a }
      delete copy.libraryKind
      return copy
    }) } }))
    expect((await f.service.ensureImportedOwnerMediaFacts(f.uploaded.asset!.id))?.videoInputMediaFacts).toMatchObject({ width: 1280, height: 720, durationSeconds: 5 })
    await f.clearFacts()
    const asset = (await f.store.read()).assetCache.items[0]!
    await writeFile(asset.localFilePath!, 'tampered')
    await expect(f.service.ensureImportedOwnerMediaFacts(asset.id)).rejects.toThrow()
  })
})
