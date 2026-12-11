import type { AssetItem } from '@hoodmagic/video-core'

import { readBoundedRegularFile } from '../images/readBoundedRegularFile'
import {
  assertFileSize,
  extensionFromMimeType,
  getAssetTypeFromMimeType,
  toControlledImageArtifactUrl,
  toControlledMediaArtifactUrl,
  validateImageBinary,
} from './LocalAssetUploadDomain'
import { basename, constants, copyFile, createHash, join, mkdir } from './LocalAssetUploadInfrastructure'

export type LocalAssetPromotionMaterializerOptions = Readonly<{
  asset: AssetItem
  localAssetResultsDir: string
  upsertManagedAsset(asset: AssetItem): Promise<AssetItem>
  removeManagedFile(filePath: string): Promise<void>
}>

/**
 * Moves a verified generation result into the asset-library authority before
 * it is exposed as a reusable local material.
 */
export const materializePromotedGenerationAsset = async ({
  asset,
  localAssetResultsDir,
  upsertManagedAsset,
  removeManagedFile,
}: LocalAssetPromotionMaterializerOptions): Promise<AssetItem> => {
  const sizeBytes = asset.sizeBytes
  const contentHash = asset.contentHash
  if (
    asset.sourceType !== 'local_file' ||
    asset.libraryKind !== 'local' ||
    !asset.localFilePath ||
    !asset.mimeType ||
    typeof sizeBytes !== 'number' ||
    !Number.isSafeInteger(sizeBytes) ||
    sizeBytes <= 0 ||
    typeof contentHash !== 'string' ||
    !/^[a-f0-9]{64}$/u.test(contentHash) ||
    getAssetTypeFromMimeType(asset.mimeType) !== asset.assetType
  ) {
    throw new Error('The generated asset cannot be saved to the local library.')
  }
  assertFileSize(asset.assetType, sizeBytes)
  const extension = extensionFromMimeType(asset.mimeType)
  if (extension === '.bin') {
    throw new Error('The generated asset format is not supported by the local library.')
  }

  const localFilePath = join(localAssetResultsDir, `${asset.id}${extension}`)
  let wroteFile = false
  try {
    await mkdir(localAssetResultsDir, { recursive: true })
    try {
      await copyFile(asset.localFilePath, localFilePath, constants.COPYFILE_EXCL)
      wroteFile = true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw new Error('The generated asset could not be saved to the local library.')
      }
    }

    const bytes = await readBoundedRegularFile(localFilePath, sizeBytes)
    const persistedContentHash = createHash('sha256').update(bytes).digest('hex')
    if (bytes.byteLength !== sizeBytes || persistedContentHash !== contentHash) {
      throw new Error('The generated asset changed before it could be saved to the local library.')
    }
    if (asset.assetType === 'Image') {
      const image = await validateImageBinary(bytes, {
        maxBytes: 30 * 1024 * 1024,
        expectedMimeType: asset.mimeType,
      })
      if (
        image.sizeBytes !== bytes.byteLength ||
        (asset.width !== undefined && asset.width !== image.width) ||
        (asset.height !== undefined && asset.height !== image.height)
      ) {
        throw new Error('The generated image facts are invalid.')
      }
    }

    const controlledUrl =
      asset.assetType === 'Image' ? toControlledImageArtifactUrl(asset.id) : toControlledMediaArtifactUrl(asset.id)
    const persistedAsset = await upsertManagedAsset({
      ...asset,
      assetUrl: controlledUrl,
      url: controlledUrl,
      localFilePath,
      fileName: asset.fileName ?? basename(localFilePath),
    })
    if (persistedAsset.id !== asset.id && wroteFile) {
      await removeManagedFile(localFilePath)
    }
    return persistedAsset
  } catch (error) {
    if (wroteFile) await removeManagedFile(localFilePath)
    throw error
  }
}
