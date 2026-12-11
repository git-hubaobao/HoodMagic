import { createHash } from 'node:crypto'
import type { AssetItem } from '@hoodmagic/video-core'
import type { AssetOriginal } from '../../../assets/AssetOriginalResolver'

export type TextAssetOriginal =
  | AssetOriginal
  | Readonly<{
      bytes: Uint8Array
      mimeType: string
      sizeBytes: number
      originalName: string
    }>

type Dependencies = Readonly<{
  resolveLocal(asset: AssetItem): Promise<AssetOriginal>
  /** The shared Main downloader owns proxy, address policy, limits and timeout. */
  download(url: string, options: { maxBytes: number; timeoutMs: number }): Promise<{ bytes: Uint8Array }>
}>

const missingOriginalCodes = new Set(['local_content_missing', 'content_missing', 'ENOENT', 'ENOTDIR'])
const fail = (
  code: 'text_material_original_missing' | 'text_material_download_failed' | 'text_material_identity_changed',
): never => {
  throw Object.assign(new Error(code), { code })
}

/** Explicit generation may prepare a persisted remote original; listing and node picking never download. */
export const readTextAssetOriginal = async (
  asset: AssetItem,
  maxBytes: number,
  dependencies: Dependencies,
): Promise<TextAssetOriginal> => {
  try {
    return await dependencies.resolveLocal(asset)
  } catch (error) {
    const code = (error as { code?: string })?.code
    if (!missingOriginalCodes.has(code ?? '')) {
      if (code === 'content_integrity_failed' || code === 'content_identity_conflict' || code === 'source_changed')
        return fail('text_material_identity_changed')
      throw error
    }
  }
  // These are Main's persisted URLs, never graph preview/resolvedUrl claims.
  const url = [asset.assetUrl, asset.url].find((value) => {
    if (!value) return false
    try {
      const parsed = new URL(value)
      return parsed.protocol === 'https:' && !!parsed.hostname && !parsed.username && !parsed.password
    } catch {
      return false
    }
  })
  if (!url || asset.status !== 'Active' || !/^[a-f0-9]{64}$/u.test(asset.contentHash ?? ''))
    return fail('text_material_original_missing')
  let bytes: Uint8Array
  try {
    bytes = (await dependencies.download(url, { maxBytes, timeoutMs: 30_000 })).bytes
  } catch {
    return fail('text_material_download_failed')
  }
  if (
    bytes.byteLength > maxBytes ||
    bytes.byteLength === 0 ||
    (asset.sizeBytes !== undefined && bytes.byteLength !== asset.sizeBytes) ||
    createHash('sha256').update(bytes).digest('hex') !== asset.contentHash
  )
    return fail('text_material_identity_changed')
  return {
    bytes,
    mimeType: asset.mimeType ?? 'application/octet-stream',
    sizeBytes: bytes.byteLength,
    originalName: asset.fileName ?? asset.name,
  }
}
