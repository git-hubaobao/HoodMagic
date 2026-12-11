import { createHash } from 'node:crypto'
import { readFile, realpath, stat } from 'node:fs/promises'
import { isAbsolute, relative, sep } from 'node:path'
import sharp from 'sharp'
import type { AssetItem } from '@hoodmagic/video-core'
const MAX_IMAGE_BYTES = 30 * 1024 * 1024
const mimeForFormat: Readonly<Record<string, string>> = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' }
/** Produces ephemeral transport bytes only after Main-owned identity and actual image verification. */
export const createManagedVideoInlineImage = async (
  root: string,
  asset: Pick<AssetItem, 'assetType' | 'localFilePath' | 'mimeType' | 'contentHash' | 'sizeBytes' | 'width' | 'height'>,
  expectedIdentity: string,
  signal?: AbortSignal,
): Promise<string | undefined> => {
  if (
    signal?.aborted ||
    asset.assetType !== 'Image' ||
    !asset.localFilePath ||
    !asset.mimeType ||
    !Object.values(mimeForFormat).includes(asset.mimeType) ||
    !asset.contentHash ||
    expectedIdentity !== `sha256:${asset.contentHash}` ||
    !Number.isSafeInteger(asset.sizeBytes) ||
    !asset.sizeBytes ||
    asset.sizeBytes > MAX_IMAGE_BYTES
  )
    return undefined
  try {
    const [ownedRoot, file] = await Promise.all([realpath(root), realpath(asset.localFilePath)])
    const child = relative(ownedRoot, file)
    if (!child || child === '..' || child.startsWith(`..${sep}`) || isAbsolute(child)) return undefined
    const info = await stat(file)
    if (!info.isFile() || info.size !== asset.sizeBytes || info.size > MAX_IMAGE_BYTES || signal?.aborted)
      return undefined
    const bytes = await readFile(file)
    if (
      bytes.length !== info.size ||
      createHash('sha256').update(bytes).digest('hex') !== asset.contentHash ||
      signal?.aborted
    )
      return undefined
    const meta = await sharp(bytes, { limitInputPixels: 40_000_000, failOn: 'error' }).metadata()
    if (
      !meta.format ||
      mimeForFormat[meta.format] !== asset.mimeType ||
      !meta.width ||
      !meta.height ||
      (asset.width && asset.width !== meta.width) ||
      (asset.height && asset.height !== meta.height) ||
      (meta.pages ?? 1) > 1 ||
      signal?.aborted
    )
      return undefined
    return `data:${asset.mimeType};base64,${bytes.toString('base64')}`
  } catch {
    return undefined
  }
}
