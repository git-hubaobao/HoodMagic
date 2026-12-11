import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdir, rm } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'

import type { AssetItem, ObjectStorageConfig } from '@hoodmagic/video-core'

import { downloadSafeRemoteImage } from '../../../images/safeRemoteImageDownload'
import {
  ImageBinaryValidationError,
  MAX_IMAGE_BINARY_BYTES,
  validateImageBinary,
} from '../../../images/validateImageBinary'
import type { ObjectStorageService } from '../../../services/objectStorage/objectStorageService'
import { buildPublicUrl } from '../../../services/objectStorage/objectStorageService'
import { VideoResultStore } from '../../../videos/videoResultStore'
import { CanvasAssetIntegrityError, type CanvasAssetIntegrityErrorCode } from './CanvasAssetIntegrityError'
import {
  CanvasAssetVerifiedFactsConflictError,
  type CanvasAssetVerifiedFactsStore,
  canvasAssetExpectedIdentity,
  hasCompleteCanvasImageFacts,
  isVerifiedCanvasContentHash,
  type VerifiedCanvasAssetFacts,
} from './CanvasAssetVerifiedFacts'

export type TrustedRemoteAssetIdentityResolver = Readonly<{
  resolveAndPersist(asset: AssetItem): Promise<AssetItem>
}>

type VideoDownloadPort = Pick<VideoResultStore, 'persist'>

export type TrustedRemoteAssetIdentityResolverDependencies = Readonly<{
  downloadImage?: typeof downloadSafeRemoteImage
  objectStorage: Pick<ObjectStorageService, 'headObject'>
  assets: CanvasAssetVerifiedFactsStore
  resolveObjectStorageConfig: (asset?: AssetItem) => Promise<ObjectStorageConfig>
  temporaryDirectory: string
  validateImage?: typeof validateImageBinary
  createVideoDownloadStore?: (directory: string, maximumBytes: number) => VideoDownloadPort
}>

const SHA256 = /^[a-f0-9]{64}$/u

const validHash = (value: string | undefined): value is string => typeof value === 'string' && SHA256.test(value)

const validSize = (value: number | undefined): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

const ownedPath = (directory: string, candidate: string): boolean => {
  const relativePath = relative(resolve(directory), resolve(candidate))
  return (
    relativePath.length > 0 &&
    relativePath !== '..' &&
    !relativePath.startsWith(`..${sep}`) &&
    !isAbsolute(relativePath)
  )
}

const isExactHttpsPublicUrl = (value: string): boolean => {
  try {
    const parsed = new URL(value)
    return (
      parsed.protocol === 'https:' &&
      !parsed.username &&
      !parsed.password &&
      !parsed.search &&
      !parsed.hash &&
      Boolean(parsed.hostname)
    )
  } catch {
    return false
  }
}

const sha256File = async (filePath: string, expectedSize: number): Promise<string> => {
  const hash = createHash('sha256')
  let size = 0
  for await (const chunk of createReadStream(filePath)) {
    const bytes = chunk as Uint8Array
    size += bytes.byteLength
    if (size > expectedSize) throw new TrustedRemoteAssetIdentityError()
    hash.update(bytes)
  }
  if (size !== expectedSize) throw new TrustedRemoteAssetIdentityError()
  return hash.digest('hex')
}

/** Intentionally carries no locator, storage, or network detail across the use-case boundary. */
export class TrustedRemoteAssetIdentityError extends CanvasAssetIntegrityError {
  constructor(code: CanvasAssetIntegrityErrorCode = 'asset_identity_unavailable') {
    super(code)
    this.name = 'TrustedRemoteAssetIdentityError'
  }
}

/**
 * Main-only identity recovery for historic public-library assets. It accepts
 * only an AssetItem loaded by Main and re-derives every remote locator from the
 * active object-storage configuration before it reads either metadata or bytes.
 */
export class MainTrustedRemoteAssetIdentityResolver implements TrustedRemoteAssetIdentityResolver {
  private readonly downloadImage: typeof downloadSafeRemoteImage
  private readonly validateImage: typeof validateImageBinary
  private readonly createVideoDownloadStore: (directory: string, maximumBytes: number) => VideoDownloadPort

  constructor(private readonly dependencies: TrustedRemoteAssetIdentityResolverDependencies) {
    this.downloadImage = dependencies.downloadImage ?? downloadSafeRemoteImage
    this.validateImage = dependencies.validateImage ?? validateImageBinary
    this.createVideoDownloadStore =
      dependencies.createVideoDownloadStore ??
      ((directory: string, maximumBytes: number) => new VideoResultStore({ directory, maxBytes: maximumBytes }))
  }

  async resolveAndPersist(asset: AssetItem): Promise<AssetItem> {
    try {
      const config = await this.controlledConfigFor(asset)
      const sizeBytes = asset.sizeBytes
      if (!validSize(sizeBytes)) throw new TrustedRemoteAssetIdentityError('asset_identity_invalid')

      const objectKey = asset.objectStorageKey
      if (!objectKey) throw new TrustedRemoteAssetIdentityError('asset_identity_invalid')
      const head = await this.dependencies.objectStorage.headObject(objectKey, config)
      if (!head.exists || head.size !== sizeBytes) throw new TrustedRemoteAssetIdentityError('asset_identity_invalid')
      const headHash = validHash(head.contentHash) ? head.contentHash : undefined
      if (validHash(asset.contentHash) && headHash && asset.contentHash !== headHash) {
        throw new TrustedRemoteAssetIdentityError('asset_identity_invalid')
      }

      if (asset.assetType === 'Image') {
        if (hasCompleteCanvasImageFacts(asset)) return asset
        return this.calculateAndPersistImage(asset, sizeBytes, headHash)
      }

      const contentHash = validHash(asset.contentHash)
        ? asset.contentHash
        : (headHash ?? (await this.calculateLegacyHash(asset, sizeBytes)))
      return this.persist(asset, {
        contentHash,
        ...(asset.mimeType ? { mimeType: asset.mimeType } : {}),
        sizeBytes,
      })
    } catch (error) {
      if (error instanceof TrustedRemoteAssetIdentityError) throw error
      if (error instanceof CanvasAssetVerifiedFactsConflictError) {
        throw new TrustedRemoteAssetIdentityError('asset_identity_invalid')
      }
      throw new TrustedRemoteAssetIdentityError('asset_identity_unavailable')
    }
  }

  private async controlledConfigFor(asset: AssetItem): Promise<ObjectStorageConfig> {
    const config = await this.dependencies.resolveObjectStorageConfig(asset)
    const vendor = asset.objectStorageVendor
    const bucket = asset.objectStorageBucket
    const objectKey = asset.objectStorageKey
    if (
      asset.sourceType !== 'remote' ||
      !config.enabled ||
      !vendor ||
      !bucket ||
      !objectKey ||
      vendor !== config.vendor ||
      bucket !== config.bucket
    ) {
      throw new TrustedRemoteAssetIdentityError('asset_identity_invalid')
    }

    let expectedUrl: string
    try {
      expectedUrl = buildPublicUrl(config, objectKey)
    } catch {
      throw new TrustedRemoteAssetIdentityError('asset_identity_unavailable')
    }
    if (asset.assetUrl !== expectedUrl || !isExactHttpsPublicUrl(expectedUrl)) {
      throw new TrustedRemoteAssetIdentityError('asset_identity_invalid')
    }
    return config
  }

  private async calculateLegacyHash(asset: AssetItem, sizeBytes: number): Promise<string> {
    if (asset.assetType === 'Image') return this.calculateLegacyImageHash(asset, sizeBytes)
    if (asset.assetType === 'Video') return this.calculateLegacyVideoHash(asset, sizeBytes)
    throw new TrustedRemoteAssetIdentityError('asset_identity_unavailable')
  }

  private async calculateAndPersistImage(
    asset: AssetItem,
    sizeBytes: number,
    headHash: string | undefined,
  ): Promise<AssetItem> {
    const expectedMimeType = asset.mimeType?.trim().toLowerCase()
    if (expectedMimeType !== undefined && !expectedMimeType.startsWith('image/')) {
      throw new TrustedRemoteAssetIdentityError('asset_identity_invalid')
    }
    if (sizeBytes > MAX_IMAGE_BINARY_BYTES) throw new TrustedRemoteAssetIdentityError('asset_metadata_unavailable')
    let downloaded: Awaited<ReturnType<typeof downloadSafeRemoteImage>>
    try {
      downloaded = await this.downloadImage(asset.assetUrl, { maxBytes: Math.min(sizeBytes, MAX_IMAGE_BINARY_BYTES) })
    } catch {
      throw new TrustedRemoteAssetIdentityError('asset_identity_unavailable')
    }
    if (downloaded.finalUrl !== asset.assetUrl) throw new TrustedRemoteAssetIdentityError('asset_identity_invalid')
    let image: Awaited<ReturnType<typeof validateImageBinary>>
    try {
      image = await this.validateImage(downloaded.bytes, {
        maxBytes: Math.min(sizeBytes, MAX_IMAGE_BINARY_BYTES),
        ...(expectedMimeType ? { expectedMimeType } : {}),
      })
    } catch (error) {
      if (error instanceof ImageBinaryValidationError) {
        if (error.code === 'image_mime_mismatch') throw new TrustedRemoteAssetIdentityError('asset_identity_invalid')
        if (error.code === 'image_too_large' || error.code === 'image_pixel_limit_exceeded') {
          throw new TrustedRemoteAssetIdentityError('asset_metadata_unavailable')
        }
      }
      throw new TrustedRemoteAssetIdentityError('asset_content_unreadable')
    }
    if (image.sizeBytes !== sizeBytes) throw new TrustedRemoteAssetIdentityError('asset_identity_invalid')
    const contentHash = createHash('sha256').update(image.bytes).digest('hex')
    if (
      (isVerifiedCanvasContentHash(asset.contentHash) && asset.contentHash !== contentHash) ||
      (headHash !== undefined && headHash !== contentHash)
    ) {
      throw new TrustedRemoteAssetIdentityError('asset_identity_invalid')
    }
    return this.persist(asset, {
      contentHash,
      mimeType: image.mimeType,
      sizeBytes: image.sizeBytes,
      width: image.width,
      height: image.height,
    })
  }

  private async calculateLegacyImageHash(asset: AssetItem, sizeBytes: number): Promise<string> {
    const resolved = await this.calculateAndPersistImage(asset, sizeBytes, undefined)
    if (!validHash(resolved.contentHash)) throw new TrustedRemoteAssetIdentityError('asset_identity_unavailable')
    return resolved.contentHash
  }

  private async calculateLegacyVideoHash(asset: AssetItem, sizeBytes: number): Promise<string> {
    const expectedMimeType = asset.mimeType?.trim().toLowerCase()
    if (expectedMimeType !== undefined && !expectedMimeType.startsWith('video/')) {
      throw new TrustedRemoteAssetIdentityError('asset_identity_invalid')
    }
    const directory = resolve(this.dependencies.temporaryDirectory)
    await mkdir(directory, { recursive: true })
    let filePath: string | undefined
    try {
      const persisted = await this.createVideoDownloadStore(directory, sizeBytes).persist(
        `canvas-asset-identity-${randomUUID()}`,
        asset.assetUrl,
      )
      filePath = persisted.filePath
      if (!ownedPath(directory, filePath)) throw new TrustedRemoteAssetIdentityError('asset_identity_invalid')
      const details = await lstat(filePath)
      if (!details.isFile() || details.isSymbolicLink() || details.size !== sizeBytes) {
        throw new TrustedRemoteAssetIdentityError('asset_identity_invalid')
      }
      return sha256File(filePath, sizeBytes)
    } finally {
      if (filePath && ownedPath(directory, filePath)) await rm(filePath, { force: true }).catch(() => undefined)
    }
  }

  private async persist(asset: AssetItem, facts: VerifiedCanvasAssetFacts): Promise<AssetItem> {
    if (!validHash(facts.contentHash)) throw new TrustedRemoteAssetIdentityError('asset_identity_invalid')
    const persisted = await this.dependencies.assets.persistVerifiedFacts({
      assetId: asset.id,
      expectedIdentity: canvasAssetExpectedIdentity(asset),
      facts,
    })
    if (
      persisted.id !== asset.id ||
      persisted.contentHash !== facts.contentHash ||
      (facts.mimeType !== undefined && persisted.mimeType !== facts.mimeType) ||
      (facts.sizeBytes !== undefined && persisted.sizeBytes !== facts.sizeBytes) ||
      (facts.width !== undefined && persisted.width !== facts.width) ||
      (facts.height !== undefined && persisted.height !== facts.height)
    ) {
      throw new TrustedRemoteAssetIdentityError('asset_identity_invalid')
    }
    return persisted
  }
}

export const createMainTrustedRemoteAssetIdentityResolver = (
  dependencies: TrustedRemoteAssetIdentityResolverDependencies,
): TrustedRemoteAssetIdentityResolver => new MainTrustedRemoteAssetIdentityResolver(dependencies)
