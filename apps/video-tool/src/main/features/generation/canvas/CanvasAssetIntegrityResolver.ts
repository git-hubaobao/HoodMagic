import { createHash } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import { basename, extname, relative, resolve, sep } from 'node:path'

import type { AssetItem } from '@hoodmagic/video-core'

import { BoundedRegularFileReadError, readBoundedRegularFile } from '../../../images/readBoundedRegularFile'
import { MAX_IMAGE_BINARY_BYTES, validateImageBinary } from '../../../images/validateImageBinary'
import type { TrustedRemoteAssetIdentityResolver } from './TrustedRemoteAssetIdentityResolver'
import { CanvasAssetIntegrityError, type CanvasAssetIntegrityErrorCode } from './CanvasAssetIntegrityError'
import {
  canvasAssetExpectedIdentity,
  type CanvasAssetVerifiedFactsStore,
  CanvasAssetVerifiedFactsConflictError,
  hasCompleteCanvasAssetFacts,
  isVerifiedCanvasContentHash,
} from './CanvasAssetVerifiedFacts'

export { CanvasAssetIntegrityError, type CanvasAssetIntegrityErrorCode } from './CanvasAssetIntegrityError'

export type CanvasAssetIntegrityResolverDependencies = Readonly<{
  assets: CanvasAssetVerifiedFactsStore
  localAssetDirectory: string
  prepareRegisteredLocalAsset?: (asset: AssetItem) => Promise<AssetItem>
  remoteAssetIdentityResolver?: TrustedRemoteAssetIdentityResolver
  validateImage?: typeof validateImageBinary
  readLocalFile?: typeof readBoundedRegularFile
  inspectLocalFile?: (filePath: string) => Promise<Pick<Awaited<ReturnType<typeof lstat>>, 'isFile' | 'isSymbolicLink'>>
}>

const typed = (code: CanvasAssetIntegrityErrorCode): CanvasAssetIntegrityError => new CanvasAssetIntegrityError(code)

const isMainManagedLocalAsset = (asset: AssetItem, localAssetDirectory: string): string | undefined => {
  if (asset.sourceType !== 'local_file' || !asset.localFilePath) return undefined
  const path = resolve(asset.localFilePath)
  const relativePath = relative(resolve(localAssetDirectory), path)
  if (
    !relativePath ||
    relativePath === '..' ||
    relativePath.startsWith(`..${sep}`) ||
    /^[\\/]/u.test(relativePath) ||
    relativePath.includes(sep) ||
    basename(path, extname(path)) !== asset.id
  ) {
    return undefined
  }
  return path
}

/**
 * The Main-owned source of truth for the exact facts that Canvas adoption
 * needs. It never receives a URL, hash, local path, or dimensions from the
 * Renderer and deduplicates concurrent recovery for one asset identity.
 */
export class CanvasAssetIntegrityResolver {
  private readonly inFlight = new Map<string, Promise<AssetItem>>()
  private readonly validateImage: typeof validateImageBinary
  private readonly readLocalFile: typeof readBoundedRegularFile
  private readonly inspectLocalFile: NonNullable<CanvasAssetIntegrityResolverDependencies['inspectLocalFile']>

  constructor(private readonly dependencies: CanvasAssetIntegrityResolverDependencies) {
    this.validateImage = dependencies.validateImage ?? validateImageBinary
    this.readLocalFile = dependencies.readLocalFile ?? readBoundedRegularFile
    this.inspectLocalFile = dependencies.inspectLocalFile ?? lstat
  }

  resolveAndPersist(asset: AssetItem): Promise<AssetItem> {
    if (asset.sourceType !== 'local_file' && hasCompleteCanvasAssetFacts(asset)) return Promise.resolve(asset)
    const existing = this.inFlight.get(asset.id)
    if (existing) return existing
    const operation = this.resolveAndPersistInternal(asset).finally(() => this.inFlight.delete(asset.id))
    this.inFlight.set(asset.id, operation)
    return operation
  }

  private async resolveAndPersistInternal(asset: AssetItem): Promise<AssetItem> {
    if (asset.sourceType === 'local_file') return this.resolveLocalAsset(asset)
    if (asset.sourceType !== 'remote' || !this.dependencies.remoteAssetIdentityResolver) {
      throw typed('asset_identity_unavailable')
    }
    try {
      const resolved = await this.dependencies.remoteAssetIdentityResolver.resolveAndPersist(asset)
      if (resolved.id !== asset.id || !hasCompleteCanvasAssetFacts(resolved)) {
        throw typed(asset.assetType === 'Image' ? 'asset_metadata_unavailable' : 'asset_identity_unavailable')
      }
      return resolved
    } catch (error) {
      if (error instanceof CanvasAssetIntegrityError) throw error
      throw typed('asset_identity_unavailable')
    }
  }

  private async resolveLocalAsset(asset: AssetItem): Promise<AssetItem> {
    if (!isMainManagedLocalAsset(asset, this.dependencies.localAssetDirectory) && asset.directorExportId && this.dependencies.prepareRegisteredLocalAsset) {
      const prepared = await this.dependencies.prepareRegisteredLocalAsset(asset)
      if (prepared.id !== asset.id || prepared.contentHash !== asset.contentHash || prepared.directorExportId !== asset.directorExportId) throw typed('asset_identity_invalid')
      asset = prepared
    }
    const path = isMainManagedLocalAsset(asset, this.dependencies.localAssetDirectory)
    if (!path) throw typed('asset_identity_invalid')
    let bytes: Buffer
    try {
      const entry = await this.inspectLocalFile(path)
      if (!entry.isFile() || entry.isSymbolicLink()) throw typed('asset_identity_invalid')
      bytes = await this.readLocalFile(path, asset.assetType === 'Image' ? MAX_IMAGE_BINARY_BYTES : 50 * 1024 * 1024)
    } catch (error) {
      if (error instanceof CanvasAssetIntegrityError) throw error
      if (error instanceof BoundedRegularFileReadError && error.code === 'file_too_large') {
        throw typed(asset.assetType === 'Image' ? 'asset_metadata_unavailable' : 'asset_content_unreadable')
      }
      throw typed('asset_content_unreadable')
    }

    const contentHash = createHash('sha256').update(bytes).digest('hex')
    if (
      (asset.sizeBytes !== undefined && asset.sizeBytes !== bytes.byteLength) ||
      (isVerifiedCanvasContentHash(asset.contentHash) && asset.contentHash !== contentHash)
    ) {
      throw typed('asset_identity_invalid')
    }

    try {
      if (asset.assetType === 'Image') {
        const image = await this.validateImage(bytes, { maxBytes: MAX_IMAGE_BINARY_BYTES })
        if (image.sizeBytes !== bytes.byteLength) throw typed('asset_identity_invalid')
        return this.dependencies.assets.persistVerifiedFacts({
          assetId: asset.id,
          expectedIdentity: canvasAssetExpectedIdentity(asset),
          facts: {
            contentHash,
            mimeType: image.mimeType,
            sizeBytes: image.sizeBytes,
            width: image.width,
            height: image.height,
          },
        })
      }
      return this.dependencies.assets.persistVerifiedFacts({
        assetId: asset.id,
        expectedIdentity: canvasAssetExpectedIdentity(asset),
        facts: {
          contentHash,
          ...(asset.mimeType ? { mimeType: asset.mimeType } : {}),
          sizeBytes: bytes.byteLength,
        },
      })
    } catch (error) {
      if (error instanceof CanvasAssetIntegrityError) throw error
      if (error instanceof CanvasAssetVerifiedFactsConflictError) throw typed('asset_identity_invalid')
      throw typed(asset.assetType === 'Image' ? 'asset_metadata_unavailable' : 'asset_content_unreadable')
    }
  }
}
