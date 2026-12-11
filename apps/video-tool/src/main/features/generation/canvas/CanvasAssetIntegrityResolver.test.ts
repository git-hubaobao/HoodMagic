import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import type { AssetItem } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { CanvasAssetIntegrityResolver } from './CanvasAssetIntegrityResolver'

const directories: string[] = []
const temporaryRoot = resolve(process.cwd(), '..', '..', 'tmp')

const createDirectory = async (): Promise<string> => {
  await mkdir(temporaryRoot, { recursive: true })
  const directory = await mkdtemp(join(temporaryRoot, 'canvas-asset-integrity-resolver-'))
  directories.push(directory)
  return directory
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

const remoteImage = (overrides: Partial<AssetItem> = {}): AssetItem => ({
  id: 'remote-image-1',
  name: 'remote.png',
  assetUrl: 'https://canvas-assets.example.test/canvas/remote.png',
  assetType: 'Image',
  status: 'Active',
  sourceType: 'remote',
  libraryKind: 'public_url',
  mimeType: 'image/png',
  sizeBytes: 18,
  contentHash: 'a'.repeat(64),
  objectStorageVendor: 'aliyun-oss',
  objectStorageBucket: 'canvas-assets',
  objectStorageKey: 'canvas/remote.png',
  ...overrides,
})

describe('CanvasAssetIntegrityResolver', () => {
  it('uses the Main-only remote resolver to recover missing image dimensions even when the content hash exists', async () => {
    const asset = remoteImage()
    const complete = Object.freeze({ ...asset, width: 5, height: 4 })
    const remoteAssetIdentityResolver = { resolveAndPersist: vi.fn(async () => complete) }
    const resolver = new CanvasAssetIntegrityResolver({
      assets: { persistVerifiedFacts: vi.fn() },
      localAssetDirectory: await createDirectory(),
      remoteAssetIdentityResolver,
    })

    await expect(resolver.resolveAndPersist(asset)).resolves.toEqual(complete)
    expect(remoteAssetIdentityResolver.resolveAndPersist).toHaveBeenCalledWith(asset)
  })

  it('does not ask the remote resolver to download a public image whose persisted facts are complete', async () => {
    const asset = remoteImage({ width: 5, height: 4 })
    const remoteAssetIdentityResolver = { resolveAndPersist: vi.fn() }
    const resolver = new CanvasAssetIntegrityResolver({
      assets: { persistVerifiedFacts: vi.fn() },
      localAssetDirectory: await createDirectory(),
      remoteAssetIdentityResolver,
    })

    await expect(resolver.resolveAndPersist(asset)).resolves.toEqual(asset)
    expect(remoteAssetIdentityResolver.resolveAndPersist).not.toHaveBeenCalled()
  })

  it('validates a Main-controlled legacy local image and persists its exact hash, MIME type, size, and dimensions', async () => {
    const localAssetDirectory = await createDirectory()
    const bytes = Buffer.from('trusted-image-content')
    const asset: AssetItem = {
      id: 'local-image-1',
      name: 'local.png',
      assetUrl: 'hoodmagic-image://artifact/local-image-1',
      assetType: 'Image',
      status: 'Active',
      sourceType: 'local_file',
      libraryKind: 'local',
      localFilePath: join(localAssetDirectory, 'local-image-1.png'),
    }
    if (!asset.localFilePath) throw new Error('Expected test local path.')
    await writeFile(asset.localFilePath, bytes)
    const persisted = Object.freeze({
      ...asset,
      contentHash: createHash('sha256').update(bytes).digest('hex'),
      mimeType: 'image/png',
      sizeBytes: bytes.byteLength,
      width: 8,
      height: 6,
    })
    const persistVerifiedFacts = vi.fn(async () => persisted)
    const validateImage = vi.fn(async () => ({
      bytes,
      mimeType: 'image/png' as const,
      sizeBytes: bytes.byteLength,
      width: 8,
      height: 6,
      pixelCount: 48,
    }))
    const resolver = new CanvasAssetIntegrityResolver({
      assets: { persistVerifiedFacts },
      localAssetDirectory,
      validateImage,
    })

    await expect(resolver.resolveAndPersist(asset)).resolves.toEqual(persisted)
    expect(validateImage).toHaveBeenCalledWith(bytes, { maxBytes: 52428800 })
    expect(persistVerifiedFacts).toHaveBeenCalledWith(
      expect.objectContaining({
        assetId: asset.id,
        facts: {
          contentHash: persisted.contentHash,
          mimeType: 'image/png',
          sizeBytes: bytes.byteLength,
          width: 8,
          height: 6,
        },
      }),
    )
  })

  it('revalidates a complete local image and rejects bytes that no longer match its persisted hash', async () => {
    const localAssetDirectory = await createDirectory()
    const trustedBytes = Buffer.from('trusted-image-content')
    const asset: AssetItem = {
      id: 'local-image-1',
      name: 'local.png',
      assetUrl: 'hoodmagic-image://artifact/local-image-1',
      assetType: 'Image',
      status: 'Active',
      sourceType: 'local_file',
      libraryKind: 'local',
      localFilePath: join(localAssetDirectory, 'local-image-1.png'),
      contentHash: createHash('sha256').update(trustedBytes).digest('hex'),
      mimeType: 'image/png',
      sizeBytes: trustedBytes.byteLength,
      width: 8,
      height: 6,
    }
    if (!asset.localFilePath) throw new Error('Expected test local path.')
    await writeFile(asset.localFilePath, Buffer.from('replaced-image-content'))

    const resolver = new CanvasAssetIntegrityResolver({
      assets: { persistVerifiedFacts: vi.fn() },
      localAssetDirectory,
    })

    await expect(resolver.resolveAndPersist(asset)).rejects.toMatchObject({ code: 'asset_identity_invalid' })
  })

  it('does not allow complete local facts to bypass Main-controlled path validation', async () => {
    const localAssetDirectory = await createDirectory()
    const bytes = Buffer.from('trusted-image-content')
    const asset: AssetItem = {
      id: 'local-image-1',
      name: 'local.png',
      assetUrl: 'hoodmagic-image://artifact/local-image-1',
      assetType: 'Image',
      status: 'Active',
      sourceType: 'local_file',
      libraryKind: 'local',
      localFilePath: join(resolve(localAssetDirectory, '..'), 'local-image-1.png'),
      contentHash: createHash('sha256').update(bytes).digest('hex'),
      mimeType: 'image/png',
      sizeBytes: bytes.byteLength,
      width: 8,
      height: 6,
    }
    const readLocalFile = vi.fn()
    const resolver = new CanvasAssetIntegrityResolver({
      assets: { persistVerifiedFacts: vi.fn() },
      localAssetDirectory,
      readLocalFile,
    })

    await expect(resolver.resolveAndPersist(asset)).rejects.toMatchObject({ code: 'asset_identity_invalid' })
    expect(readLocalFile).not.toHaveBeenCalled()
  })

  it('rejects a Main-controlled symbolic-link local record before reading its bytes', async () => {
    const localAssetDirectory = await createDirectory()
    const asset: AssetItem = {
      id: 'local-image-1',
      name: 'local.png',
      assetUrl: 'hoodmagic-image://artifact/local-image-1',
      assetType: 'Image',
      status: 'Active',
      sourceType: 'local_file',
      libraryKind: 'local',
      localFilePath: join(localAssetDirectory, 'local-image-1.png'),
      contentHash: 'a'.repeat(64),
      mimeType: 'image/png',
      sizeBytes: 20,
      width: 8,
      height: 6,
    }
    const readLocalFile = vi.fn()
    const resolver = new CanvasAssetIntegrityResolver({
      assets: { persistVerifiedFacts: vi.fn() },
      localAssetDirectory,
      inspectLocalFile: vi.fn(async () => ({ isFile: () => true, isSymbolicLink: () => true })),
      readLocalFile,
    })

    await expect(resolver.resolveAndPersist(asset)).rejects.toMatchObject({ code: 'asset_identity_invalid' })
    expect(readLocalFile).not.toHaveBeenCalled()
  })
})
