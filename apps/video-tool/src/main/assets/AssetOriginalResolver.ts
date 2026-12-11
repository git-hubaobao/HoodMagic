import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import type { AssetItem } from '@hoodmagic/video-core'
import { parseManagedContentLocator } from '../../shared/workbench/managedContentLocator'
import { WorkbenchInputError } from '../../shared/workbench/libraryValidation'
import type { ManagedContentStore } from '../workbench/library/ManagedContentStore'

export type AssetOriginal = Readonly<{
  filePath: string
  mimeType: string
  sizeBytes: number
  originalName: string
}>
export type AssetOriginalDependencies = Readonly<{
  managed: Pick<ManagedContentStore, 'resolve'>
  /** Resolve exact Main-owned generated/history locators; never accept renderer paths. */
  resolveControlledLocator?(url: string, asset: AssetItem): Promise<Pick<AssetOriginal, 'filePath' | 'mimeType'> | undefined>
}>
const verifiedOriginals = new Map<string, string>()
const isControlledOriginalLocator = (value: string | undefined): value is string => {
  if (!value || !/^hoodmagic-(image|media):\/\//u.test(value)) return false
  try {
    const url = new URL(value)
    // Identity-only locators; the Main hook must match an exact recorded original.
    return !url.username && !url.password && !url.port && !url.search && !url.hash &&
      Boolean(url.hostname) && url.pathname !== '/'
  } catch { return false }
}

/** Call only with an exact persisted AssetItem. Listing never downloads remote originals. */
export async function resolveAssetOriginal(
  asset: AssetItem,
  dependencies: AssetOriginalDependencies,
): Promise<AssetOriginal> {
  const locator = parseManagedContentLocator(asset.assetUrl) ??
    (asset.url ? parseManagedContentLocator(asset.url) : undefined)
  const controlledUrls = [...new Set([asset.assetUrl, asset.url])].filter(isControlledOriginalLocator)
  if (asset.localFilePath) {
    try {
      return await verifyAssetOriginal(asset.localFilePath, asset)
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException)?.code ?? '')) throw error
      // A verified managed/generated copy can outlive the old import/staging path.
      if (!locator && !(dependencies.resolveControlledLocator && controlledUrls.length > 0)) throw error
    }
  }
  if (locator) {
    const resolved = await dependencies.managed.resolve(locator.id)
    const kind = asset.assetType === 'Image' ? 'image' : asset.assetType === 'Video' ? 'video' : 'audio'
    if (resolved.content.contentKind !== kind ||
      asset.contentHash && asset.contentHash !== resolved.content.sha256 ||
      asset.sizeBytes !== undefined && asset.sizeBytes !== resolved.content.sizeBytes)
      throw new WorkbenchInputError('content_identity_conflict', 'The original does not match this asset.')
    return {
      filePath: resolved.filePath, mimeType: resolved.content.mimeType,
      sizeBytes: resolved.content.sizeBytes, originalName: resolved.content.originalName,
    }
  }
  for (const url of controlledUrls) {
    const resolved = await dependencies.resolveControlledLocator?.(url, asset)
    if (resolved) return verifyAssetOriginal(resolved.filePath, asset, resolved.mimeType)
  }
  throw new WorkbenchInputError('local_content_missing', 'This asset has no prepared local original.')
}

/** Remote preparation is an explicit Main orchestration step, outside all list projections. */
export async function prepareAssetOriginal(
  asset: AssetItem,
  dependencies: AssetOriginalDependencies,
  prepareRemote: (asset: AssetItem) => Promise<AssetItem>,
): Promise<AssetOriginal> {
  try { return await resolveAssetOriginal(asset, dependencies) }
  catch (error) {
    if (!['local_content_missing', 'ENOENT', 'ENOTDIR', 'content_missing'].includes((error as { code?: string }).code ?? '') ||
      !/^https:\/\//u.test(asset.url ?? asset.assetUrl)) throw error
    return resolveAssetOriginal(await prepareRemote(asset), dependencies)
  }
}

async function verifyAssetOriginal(filePath: string, asset: AssetItem, fallbackMime?: string): Promise<AssetOriginal> {
  const info = await lstat(filePath)
  if (!info.isFile() || info.isSymbolicLink())
    throw new WorkbenchInputError('unsafe_content', 'The original is not a regular local file.')
  const canonical = await realpath(filePath), handle = await open(canonical, 'r')
  await handle.close()
  if (asset.sizeBytes !== undefined && asset.sizeBytes !== info.size)
    throw new WorkbenchInputError('content_integrity_failed', 'The original size has changed.')
  const signature = `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`
  const key = `${canonical}:${asset.contentHash ?? ''}`
  if (asset.contentHash && /^[a-f0-9]{64}$/u.test(asset.contentHash) && verifiedOriginals.get(key) !== signature) {
    const hash = createHash('sha256')
    for await (const bytes of createReadStream(canonical)) hash.update(bytes as Buffer)
    if (hash.digest('hex') !== asset.contentHash)
      throw new WorkbenchInputError('content_integrity_failed', 'The original content has changed.')
  }
  const after = await lstat(filePath)
  if (after.isSymbolicLink() || info.dev !== after.dev || info.ino !== after.ino ||
    info.size !== after.size || info.mtimeMs !== after.mtimeMs || info.ctimeMs !== after.ctimeMs ||
    await realpath(filePath) !== canonical)
    throw new WorkbenchInputError('source_changed', 'The original changed while being checked.')
  if (asset.contentHash) {
    const oldest = verifiedOriginals.keys().next().value
    if (verifiedOriginals.size >= 512 && oldest) verifiedOriginals.delete(oldest)
    verifiedOriginals.set(key, signature)
  }
  return {
    filePath: canonical, sizeBytes: info.size, originalName: asset.fileName ?? asset.name,
    mimeType: asset.mimeType ?? fallbackMime ?? (asset.assetType === 'Video' ? 'video/mp4' : 'application/octet-stream'),
  }
}
