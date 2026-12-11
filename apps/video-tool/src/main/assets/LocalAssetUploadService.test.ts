import { createHash } from 'node:crypto'
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { AssetItem } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createLocalAssetUploadService } from './LocalAssetUploadService'

const temporaryDirectories: string[] = []
const temporaryRoot = resolve(process.cwd(), 'tmp', 'LocalAssetUploadService.test')

const createTemporaryDirectory = async (prefix: string): Promise<string> => {
  await mkdir(temporaryRoot, { recursive: true })
  return mkdtemp(join(temporaryRoot, prefix))
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

const createService = (localAssetResultsDir: string, transact = vi.fn()) =>
  createLocalAssetUploadService({
    dataStore: { transact },
    readData: vi.fn(),
    localAssetResultsDir,
    dialog: { showOpenDialog: vi.fn() },
    objectStorageService: {},
    assetService: {},
    assetLibraryRuntime: {},
    resolveAssetProviderContext: vi.fn(),
  } as unknown as Parameters<typeof createLocalAssetUploadService>[0])

const localAsset = (id: string): AssetItem => ({
  id,
  name: 'local.png',
  assetUrl: 'hoodmagic-image://artifact/local',
  assetType: 'Image',
  status: 'Active',
  sourceType: 'local_file',
  libraryKind: 'local',
  localFilePath: 'C:/private/local.png',
  contentHash: 'secret-content-hash',
})

describe('LocalAssetUploadService', () => {
  it('removes main-only file paths and hashes from renderer DTOs', () => {
    const service = createService('C:/hoodmagic/local-assets')

    expect(service.toRendererAsset(localAsset('asset-1'))).toEqual({
      id: 'asset-1',
      name: 'local.png',
      assetUrl: 'hoodmagic-image://artifact/local',
      assetType: 'Image',
      status: 'Active',
      sourceType: 'local_file',
      libraryKind: 'local',
      originalAvailability: 'missing',
    })
  })

  it('projects existing originals and safe previews, but never paths or authenticated URLs', async () => {
    const directory = await createTemporaryDirectory('preview-projection-')
    temporaryDirectories.push(directory)
    const path = join(directory, 'original.png')
    await writeFile(path, 'fixture')
    const service = createService(directory)
    const projected = service.toRendererAsset({ ...localAsset('valid'), localFilePath: path,
      url: 'hoodmagic-image://artifact/valid', thumbnailUrl: 'https://cdn.example/cover?token=private' })
    expect(projected.originalAvailability).toBe('available')
    expect(projected.url).toBe('hoodmagic-image://artifact/valid')
    expect(projected.thumbnailUrl).toBeUndefined()
    expect(projected.localFilePath).toBeUndefined()
  })

  it('keeps bytes-upload staging inside the owned local asset directory and removes it after persistence', async () => {
    const directory = await createTemporaryDirectory('bytes-upload-')
    temporaryDirectories.push(directory)
    const managedDirectory = join(directory, 'managed')
    let data = { assetCache: { groups: [], items: [] as AssetItem[] } }
    const transact = vi.fn(async (mutate: (current: typeof data) => typeof data) => {
      data = mutate(data)
      return data
    })
    const service = createLocalAssetUploadService({
      dataStore: { transact },
      readData: vi.fn(),
      localAssetResultsDir: managedDirectory,
      dialog: { showOpenDialog: vi.fn() },
      objectStorageService: {},
      assetService: {},
      assetLibraryRuntime: {},
      resolveAssetProviderContext: vi.fn(),
    } as unknown as Parameters<typeof createLocalAssetUploadService>[0])

    const result = await service.uploadLocalAssetFile({
      assetType: 'Audio',
      bytes: Uint8Array.from(Buffer.from('RIFFfixture-audio')).buffer,
      fileName: 'reference.wav',
      mimeType: 'audio/wav',
      name: 'Reference audio',
      targetLibrary: 'local',
    })

    expect(result.cancelled).toBe(false)
    expect(result.asset).toEqual(
      expect.objectContaining({
        assetType: 'Audio',
        libraryKind: 'local',
        sourceType: 'local_file',
      }),
    )
    expect(result.asset).not.toHaveProperty('localFilePath')
    expect(result.asset).not.toHaveProperty('contentHash')
    expect(data.assetCache.items).toHaveLength(1)
    expect(data.assetCache.items[0]?.localFilePath).toMatch(
      new RegExp(`^${managedDirectory.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}`),
    )
    expect(await readdir(join(managedDirectory, '.upload-tmp'))).toEqual([])
  })

  it.each([
    ['Image', 'image/png', 'public-image.png'],
    ['Video', 'video/mp4', 'public-video.mp4'],
    ['Audio', 'audio/mpeg', 'public-audio.mp3'],
  ] as const)(
    'persists and uploads a streaming SHA-256 for public %s assets',
    async (assetType, mimeType, fileName) => {
      const directory = await createTemporaryDirectory('public-upload-')
      temporaryDirectories.push(directory)
      const filePath = join(directory, fileName)
      const bytes =
        assetType === 'Image'
          ? await (await import('sharp'))
              .default({
                create: { width: 7, height: 5, channels: 4, background: { r: 12, g: 34, b: 56, alpha: 1 } },
              })
              .png()
              .toBuffer()
          : Buffer.from(`public ${assetType} bytes`)
      const contentHash = (await import('node:crypto')).createHash('sha256').update(bytes).digest('hex')
      await writeFile(filePath, bytes)

      let data = { assetCache: { groups: [], items: [] as AssetItem[] } }
      const transact = vi.fn(async (mutate: (current: typeof data) => typeof data) => {
        data = mutate(data)
        return data
      })
      const uploadFile = vi.fn(async (input: { fileName: string; size: number; mimeType: string }) => ({
        vendor: 'aliyun-oss' as const,
        bucket: 'test-bucket',
        key: `public/${input.fileName}`,
        publicUrl: `https://cdn.example.test/public/${input.fileName}`,
        size: input.size,
        mimeType: input.mimeType,
      }))
      const service = createLocalAssetUploadService({
        dataStore: { transact },
        readData: vi.fn(async () => ({ settings: { objectStorage: { enabled: true } } })),
        localAssetResultsDir: join(directory, 'managed'),
        dialog: { showOpenDialog: vi.fn() },
        objectStorageService: { uploadFile },
        assetService: {},
        assetLibraryRuntime: {},
        resolveAssetProviderContext: vi.fn(),
      } as unknown as Parameters<typeof createLocalAssetUploadService>[0])

      const result = await service.uploadLocalAssetFile({
        assetType,
        targetLibrary: 'public_url',
        filePath,
        fileName,
        mimeType,
      })

      expect(uploadFile).toHaveBeenCalledWith(expect.objectContaining({ filePath, contentHash }), expect.anything())
      expect(data.assetCache.items).toEqual([
        expect.objectContaining({
          assetType,
          sourceType: 'remote',
          libraryKind: 'public_url',
          contentHash,
          ...(assetType === 'Image' ? { mimeType: 'image/png', sizeBytes: bytes.byteLength, width: 7, height: 5 } : {}),
        }),
      ])
      expect(result.asset).not.toHaveProperty('contentHash')
      expect(result.asset).not.toHaveProperty('objectStorageVendor')
      expect(result.asset).not.toHaveProperty('objectStorageBucket')
      expect(result.asset).not.toHaveProperty('objectStorageKey')
    },
  )

  it('preserves the first equivalent managed asset during idempotent upsert', async () => {
    const existing = localAsset('existing')
    const duplicate = localAsset('duplicate')
    const transact = vi.fn(async (mutate: (data: unknown) => unknown) =>
      mutate({ assetCache: { groups: [], items: [existing] } }),
    )
    const service = createService('C:/hoodmagic/local-assets', transact)

    await expect(service.upsertManagedAsset(duplicate)).resolves.toBe(existing)
    expect(transact).toHaveBeenCalledOnce()
  })

  it('materializes a verified generated audio asset into the managed local directory', async () => {
    const directory = await createTemporaryDirectory('promoted-audio-')
    temporaryDirectories.push(directory)
    const sourcePath = join(directory, 'generation', 'audio.mp3')
    const managedDirectory = join(directory, 'managed')
    const bytes = Buffer.from('49443304000000000000fffb9064', 'hex')
    const contentHash = createHash('sha256').update(bytes).digest('hex')
    await mkdir(join(directory, 'generation'), { recursive: true })
    await writeFile(sourcePath, bytes)
    let data = { assetCache: { groups: [], items: [] as AssetItem[] } }
    const transact = vi.fn(async (mutate: (current: typeof data) => typeof data) => {
      data = mutate(data)
      return data
    })
    const service = createLocalAssetUploadService({
      dataStore: { transact },
      readData: vi.fn(),
      localAssetResultsDir: managedDirectory,
      dialog: { showOpenDialog: vi.fn() },
      objectStorageService: {},
      assetService: {},
      assetLibraryRuntime: {},
      resolveAssetProviderContext: vi.fn(),
    } as unknown as Parameters<typeof createLocalAssetUploadService>[0])

    const persisted = await service.materializePromotedGenerationAsset({
      id: 'artifact-promoted-audio-1',
      name: 'Generated audio.mp3',
      assetUrl: 'hoodmagic-media://artifact/generation-audio-1',
      url: 'hoodmagic-media://artifact/generation-audio-1',
      assetType: 'Audio',
      status: 'Active',
      sourceType: 'local_file',
      libraryKind: 'local',
      localFilePath: sourcePath,
      fileName: 'audio.mp3',
      mimeType: 'audio/mpeg',
      sizeBytes: bytes.byteLength,
      contentHash,
      importedAt: '2026-09-03T00:00:00.000Z',
      createdAt: '2026-09-03T00:00:00.000Z',
      updatedAt: '2026-09-03T00:00:00.000Z',
    })

    expect(persisted).toMatchObject({
      id: 'artifact-promoted-audio-1',
      assetUrl: 'hoodmagic-media://artifact/artifact-promoted-audio-1',
      localFilePath: join(managedDirectory, 'artifact-promoted-audio-1.mp3'),
      contentHash,
    })
    if (!persisted.localFilePath) throw new Error('Expected a Main-owned promoted audio path.')
    await expect(readFile(persisted.localFilePath)).resolves.toEqual(bytes)
    expect(data.assetCache.items).toEqual([persisted])
    expect(service.toRendererAsset(persisted)).not.toHaveProperty('localFilePath')
    expect(service.toRendererAsset(persisted)).not.toHaveProperty('contentHash')
  })

  it('cleans only files directly owned by the local asset directory', async () => {
    const root = await createTemporaryDirectory('local-assets-')
    temporaryDirectories.push(root)
    const localDirectory = join(root, 'managed')
    const outsideFile = join(root, 'outside.png')
    const localFile = join(localDirectory, 'inside.png')
    await (await import('node:fs/promises')).mkdir(localDirectory, { recursive: true })
    await Promise.all([writeFile(localFile, 'inside'), writeFile(outsideFile, 'outside')])
    const service = createService(localDirectory)

    await service.removeLocalAssetFiles([localFile, outsideFile])

    await expect(access(localFile)).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(access(outsideFile)).resolves.toBeUndefined()
  })
})
