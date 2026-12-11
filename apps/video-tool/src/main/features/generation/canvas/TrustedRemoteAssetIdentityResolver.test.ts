import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import type { AssetItem, ObjectStorageConfig } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { buildPublicUrl } from '../../../services/objectStorage/objectStorageService'
import {
  MainTrustedRemoteAssetIdentityResolver,
  TrustedRemoteAssetIdentityError,
} from './TrustedRemoteAssetIdentityResolver'
import { ImageBinaryValidationError } from '../../../images/validateImageBinary'

const directories: string[] = []
const temporaryRoot = resolve(process.cwd(), '..', '..', 'tmp')
const metadataHash = 'a'.repeat(64)

const objectStorageConfig: ObjectStorageConfig = {
  enabled: true,
  vendor: 'aliyun-oss',
  authMode: 'sts',
  credentialRefreshBeforeExpireSeconds: 60,
  region: 'cn-beijing',
  endpoint: 'oss-cn-beijing.aliyuncs.com',
  bucket: 'hoodmagic-canvas-assets',
  keyPrefix: 'canvas',
  publicDomain: 'https://canvas-assets.example.test',
  generatePublicUrl: true,
  autoCreateSeedanceAsset: false,
  autoPollAssetActive: false,
}

const createDirectory = async (): Promise<string> => {
  await mkdir(temporaryRoot, { recursive: true })
  const directory = await mkdtemp(join(temporaryRoot, 'trusted-remote-asset-identity-'))
  directories.push(directory)
  return directory
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

const remoteAsset = (
  assetType: AssetItem['assetType'],
  sizeBytes: number,
  overrides: Partial<AssetItem> = {},
): AssetItem => {
  const objectStorageKey = `canvas/legacy-${assetType.toLowerCase()}.${assetType === 'Image' ? 'png' : 'mp4'}`
  return {
    id: `asset-${assetType.toLowerCase()}`,
    name: `legacy.${assetType === 'Image' ? 'png' : 'mp4'}`,
    assetUrl: buildPublicUrl(objectStorageConfig, objectStorageKey),
    assetType,
    status: 'Active',
    sourceType: 'remote',
    libraryKind: 'public_url',
    mimeType: assetType === 'Image' ? 'image/png' : 'video/mp4',
    sizeBytes,
    objectStorageVendor: objectStorageConfig.vendor,
    objectStorageBucket: objectStorageConfig.bucket,
    objectStorageKey,
    ...overrides,
  }
}

const dependencies = () => {
  const objectStorage = { headObject: vi.fn() }
  const persistVerifiedFacts = vi.fn(
    async ({
      assetId,
      facts,
    }: {
      assetId: string
      facts: Readonly<{ contentHash: string; mimeType?: string; sizeBytes?: number; width?: number; height?: number }>
    }): Promise<AssetItem> =>
      Object.freeze({
        id: assetId,
        name: 'persisted-asset',
        assetUrl: 'https://canvas-assets.example.test/persisted-asset',
        assetType: 'Image',
        status: 'Active',
        ...facts,
      }),
  )
  const downloadImage = vi.fn()
  const validateImage = vi.fn()
  const createVideoDownloadStore = vi.fn()
  return {
    objectStorage,
    assets: { persistVerifiedFacts },
    persistVerifiedFacts,
    downloadImage,
    validateImage,
    createVideoDownloadStore,
  }
}

describe('MainTrustedRemoteAssetIdentityResolver', () => {
  it('backfills a hashless public video from matching controlled object metadata', async () => {
    const options = dependencies()
    const directory = await createDirectory()
    const asset = remoteAsset('Video', 17)
    options.objectStorage.headObject.mockResolvedValue({ exists: true, size: 17, contentHash: metadataHash })
    const resolver = new MainTrustedRemoteAssetIdentityResolver({
      ...options,
      resolveObjectStorageConfig: async () => objectStorageConfig,
      temporaryDirectory: directory,
    })

    await expect(resolver.resolveAndPersist(asset)).resolves.toMatchObject({ contentHash: metadataHash })
    expect(options.objectStorage.headObject).toHaveBeenCalledWith(asset.objectStorageKey, objectStorageConfig)
    expect(options.persistVerifiedFacts).toHaveBeenCalledWith(
      expect.objectContaining({
        assetId: asset.id,
        facts: { contentHash: metadataHash, mimeType: 'video/mp4', sizeBytes: 17 },
      }),
    )
    expect(options.downloadImage).not.toHaveBeenCalled()
    expect(options.createVideoDownloadStore).not.toHaveBeenCalled()
  })

  it('uses the existing Main-safe image download and binary validation to backfill a legacy object with no metadata', async () => {
    const options = dependencies()
    const directory = await createDirectory()
    const bytes = Buffer.from('verified image bytes')
    const asset = remoteAsset('Image', bytes.byteLength)
    const expectedHash = createHash('sha256').update(bytes).digest('hex')
    options.objectStorage.headObject.mockResolvedValue({ exists: true, size: bytes.byteLength })
    options.downloadImage.mockResolvedValue({ bytes, finalUrl: asset.assetUrl })
    options.validateImage.mockResolvedValue({
      bytes,
      mimeType: 'image/png',
      width: 1,
      height: 1,
      sizeBytes: bytes.byteLength,
      pixelCount: 1,
    })
    const resolver = new MainTrustedRemoteAssetIdentityResolver({
      ...options,
      resolveObjectStorageConfig: async () => objectStorageConfig,
      temporaryDirectory: directory,
    })

    await expect(resolver.resolveAndPersist(asset)).resolves.toMatchObject({
      contentHash: expectedHash,
      mimeType: 'image/png',
      sizeBytes: bytes.byteLength,
      width: 1,
      height: 1,
    })
    expect(options.downloadImage).toHaveBeenCalledWith(asset.assetUrl, { maxBytes: bytes.byteLength })
    expect(options.validateImage).toHaveBeenCalledWith(bytes, {
      maxBytes: bytes.byteLength,
      expectedMimeType: 'image/png',
    })
    expect(options.persistVerifiedFacts).toHaveBeenCalledWith(
      expect.objectContaining({
        assetId: asset.id,
        facts: {
          contentHash: expectedHash,
          mimeType: 'image/png',
          sizeBytes: bytes.byteLength,
          width: 1,
          height: 1,
        },
      }),
    )
  })

  it('downloads an existing-hash public image with missing dimensions and atomically recovers the complete facts', async () => {
    const options = dependencies()
    const directory = await createDirectory()
    const bytes = Buffer.from('historic image with dimensions omitted')
    const contentHash = createHash('sha256').update(bytes).digest('hex')
    const asset = remoteAsset('Image', bytes.byteLength, { contentHash })
    options.objectStorage.headObject.mockResolvedValue({ exists: true, size: bytes.byteLength, contentHash })
    options.downloadImage.mockResolvedValue({ bytes, finalUrl: asset.assetUrl })
    options.validateImage.mockResolvedValue({
      bytes,
      mimeType: 'image/png',
      width: 9,
      height: 7,
      sizeBytes: bytes.byteLength,
      pixelCount: 63,
    })
    const resolver = new MainTrustedRemoteAssetIdentityResolver({
      ...options,
      resolveObjectStorageConfig: async () => objectStorageConfig,
      temporaryDirectory: directory,
    })

    await expect(resolver.resolveAndPersist(asset)).resolves.toMatchObject({
      contentHash,
      width: 9,
      height: 7,
    })
    expect(options.downloadImage).toHaveBeenCalledTimes(1)
    expect(options.persistVerifiedFacts).toHaveBeenCalledWith(
      expect.objectContaining({
        facts: { contentHash, mimeType: 'image/png', sizeBytes: bytes.byteLength, width: 9, height: 7 },
      }),
    )
  })

  it('reports corrupt downloaded image bytes as unreadable content rather than an identity conflict', async () => {
    const options = dependencies()
    const directory = await createDirectory()
    const bytes = Buffer.from('not an image')
    const asset = remoteAsset('Image', bytes.byteLength, {
      contentHash: createHash('sha256').update(bytes).digest('hex'),
    })
    options.objectStorage.headObject.mockResolvedValue({
      exists: true,
      size: bytes.byteLength,
      contentHash: asset.contentHash,
    })
    options.downloadImage.mockResolvedValue({ bytes, finalUrl: asset.assetUrl })
    options.validateImage.mockRejectedValue(new ImageBinaryValidationError('invalid_image_binary'))
    const resolver = new MainTrustedRemoteAssetIdentityResolver({
      ...options,
      resolveObjectStorageConfig: async () => objectStorageConfig,
      temporaryDirectory: directory,
    })

    await expect(resolver.resolveAndPersist(asset)).rejects.toMatchObject({ code: 'asset_content_unreadable' })
    expect(options.persistVerifiedFacts).not.toHaveBeenCalled()
  })

  it('downloads an old video through VideoResultStore, hashes it as a stream, and removes the temporary file', async () => {
    const options = dependencies()
    const directory = await createDirectory()
    const bytes = Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 1, 2, 3, 4])
    const videoPath = join(directory, 'temporary-video.mp4')
    await writeFile(videoPath, bytes)
    const asset = remoteAsset('Video', bytes.byteLength)
    const expectedHash = createHash('sha256').update(bytes).digest('hex')
    options.objectStorage.headObject.mockResolvedValue({ exists: true, size: bytes.byteLength })
    const persist = vi.fn(async () => ({ filePath: videoPath, fileUrl: 'hoodmagic-media://artifact/temporary-video' }))
    options.createVideoDownloadStore.mockReturnValue({ persist })
    const resolver = new MainTrustedRemoteAssetIdentityResolver({
      ...options,
      resolveObjectStorageConfig: async () => objectStorageConfig,
      temporaryDirectory: directory,
    })

    await expect(resolver.resolveAndPersist(asset)).resolves.toMatchObject({ contentHash: expectedHash })
    expect(options.createVideoDownloadStore).toHaveBeenCalledWith(directory, bytes.byteLength)
    expect(persist).toHaveBeenCalledWith(expect.stringMatching(/^canvas-asset-identity-/u), asset.assetUrl)
    expect(options.persistVerifiedFacts).toHaveBeenCalledWith(
      expect.objectContaining({
        assetId: asset.id,
        facts: { contentHash: expectedHash, mimeType: 'video/mp4', sizeBytes: bytes.byteLength },
      }),
    )
    await expect(async () => rm(videoPath)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('rejects a controlled-object size mismatch before any download, persistence, or graph mutation can follow', async () => {
    const options = dependencies()
    const directory = await createDirectory()
    const asset = remoteAsset('Image', 8)
    options.objectStorage.headObject.mockResolvedValue({ exists: true, size: 9, contentHash: metadataHash })
    const resolver = new MainTrustedRemoteAssetIdentityResolver({
      ...options,
      resolveObjectStorageConfig: async () => objectStorageConfig,
      temporaryDirectory: directory,
    })

    await expect(resolver.resolveAndPersist(asset)).rejects.toBeInstanceOf(TrustedRemoteAssetIdentityError)
    expect(options.downloadImage).not.toHaveBeenCalled()
    expect(options.persistVerifiedFacts).not.toHaveBeenCalled()
  })

  it('rejects a hashless record whose URL is not the exact Main-derived public object URL', async () => {
    const options = dependencies()
    const directory = await createDirectory()
    const asset = remoteAsset('Image', 8, { assetUrl: 'https://untrusted.example.test/legacy.png' })
    const resolver = new MainTrustedRemoteAssetIdentityResolver({
      ...options,
      resolveObjectStorageConfig: async () => objectStorageConfig,
      temporaryDirectory: directory,
    })

    await expect(resolver.resolveAndPersist(asset)).rejects.toBeInstanceOf(TrustedRemoteAssetIdentityError)
    expect(options.objectStorage.headObject).not.toHaveBeenCalled()
    expect(options.persistVerifiedFacts).not.toHaveBeenCalled()
  })

  it('rejects an otherwise exact object URL when the active storage configuration would produce HTTP', async () => {
    const options = dependencies()
    const directory = await createDirectory()
    const insecureConfig = { ...objectStorageConfig, publicDomain: 'http://canvas-assets.example.test' }
    const asset = remoteAsset('Video', 8, {
      assetUrl: buildPublicUrl(insecureConfig, 'canvas/legacy-video.mp4'),
    })
    const resolver = new MainTrustedRemoteAssetIdentityResolver({
      ...options,
      resolveObjectStorageConfig: async () => insecureConfig,
      temporaryDirectory: directory,
    })

    await expect(resolver.resolveAndPersist(asset)).rejects.toBeInstanceOf(TrustedRemoteAssetIdentityError)
    expect(options.objectStorage.headObject).not.toHaveBeenCalled()
    expect(options.persistVerifiedFacts).not.toHaveBeenCalled()
  })
})
