import { createHash, randomUUID } from 'node:crypto'
import { mkdir, writeFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import type { ResolvedImageReferenceInput } from '@hoodmagic/image-core'
import type { ObjectStorageConfig } from '@hoodmagic/video-core'
import { isPublicHttpUrl } from '../assets/LocalAssetUploadDomain'
import { buildPublicUrl, type ObjectStorageService } from '../services/objectStorage/objectStorageService'
import { fail } from './imageProviderService.errors'

/** Receives only references already resolved and byte-validated by Main. */
export const createThirdPartyImageReferenceUpload = (options: {
  directory(): string
  config(): Promise<ObjectStorageConfig>
  storage: Pick<ObjectStorageService, 'headObject' | 'uploadFile'>
}) => async (references: readonly ResolvedImageReferenceInput[], signal?: AbortSignal): Promise<readonly string[]> => {
  const config = await options.config()
  if (!config.enabled || config.archived) return fail('image_reference_storage_unavailable', 'Public object storage is required for this image reference protocol.')
  const urls: string[] = []
  for (const reference of references) {
    signal?.throwIfAborted()
    const bytes = reference.bytes instanceof Uint8Array ? reference.bytes : reference.bytes instanceof ArrayBuffer ? new Uint8Array(reference.bytes) : undefined
    const extension = ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' } as const)[reference.mimeType as 'image/png']
    if (!bytes?.byteLength || bytes.byteLength !== reference.size || !extension) return fail('image_reference_content_invalid', 'The resolved image reference bytes are invalid.')
    const hash = createHash('sha256').update(bytes).digest('hex')
    const objectKey = `image-inputs/sha256/${hash.slice(0, 2)}/${hash}.${extension}`
    let publicUrl = buildPublicUrl(config, objectKey)
    const existing = await options.storage.headObject(objectKey, config)
    signal?.throwIfAborted()
    if (existing.exists) {
      if (existing.size !== bytes.byteLength || existing.contentHash !== hash) return fail('image_reference_content_invalid', 'Existing reference object identity does not match.')
    } else {
      const directory = options.directory()
      await mkdir(directory, { recursive: true })
      const filePath = join(directory, `upload-${randomUUID()}.${extension}`)
      try {
        await writeFile(filePath, bytes, { flag: 'wx' })
        const uploaded = await options.storage.uploadFile({ filePath, fileName: `reference.${extension}`, mimeType: reference.mimeType, size: bytes.byteLength, objectKey, contentHash: hash, ...(signal ? { signal } : {}) }, config)
        if (uploaded.size !== bytes.byteLength || uploaded.key !== objectKey) return fail('image_reference_content_invalid', 'Uploaded reference identity does not match.')
        publicUrl = uploaded.publicUrl
      } finally { await unlink(filePath).catch(() => undefined) }
    }
    const url = new URL(publicUrl)
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !isPublicHttpUrl(publicUrl)) return fail('image_reference_content_invalid', 'Reference storage must expose an unsigned public HTTPS URL.')
    urls.push(publicUrl)
  }
  signal?.throwIfAborted()
  return urls
}
