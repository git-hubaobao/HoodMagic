import { createHash } from 'node:crypto'

import { readBoundedRegularFile } from '../images/readBoundedRegularFile'
import { MAX_IMAGE_BINARY_BYTES } from '../images/validateImageBinary'
import { validateImageBinary } from '../images/validateImageBinary'

const SHA256_PATTERN = /^[a-f0-9]{64}$/u

export type VerifiedPromotionImageFacts = Readonly<{
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp'
  sizeBytes: number
  width: number
  height: number
}>

const contentHashFromIdentity = (contentIdentity: string): string | undefined => {
  const candidate = contentIdentity.startsWith('sha256:') ? contentIdentity.slice('sha256:'.length) : contentIdentity
  return SHA256_PATTERN.test(candidate) ? candidate : undefined
}

export const verifiedImagePromotionFacts = async (
  source: Readonly<{ mediaKind: 'image' | 'video' | 'audio'; contentIdentity: string }>,
  verified: Readonly<{ filePath: string; contentHash?: string; sizeBytes: number; mimeType: string }>,
): Promise<VerifiedPromotionImageFacts | undefined> => {
  if (source.mediaKind !== 'image') return undefined
  const bytes = await readBoundedRegularFile(verified.filePath, MAX_IMAGE_BINARY_BYTES).catch(() => undefined)
  if (!bytes || bytes.byteLength !== verified.sizeBytes) {
    throw new Error('asset_promotion_content_identity_invalid')
  }
  const hash = createHash('sha256').update(bytes).digest('hex')
  if (
    !verified.contentHash ||
    hash !== verified.contentHash ||
    hash !== contentHashFromIdentity(source.contentIdentity)
  ) {
    throw new Error('asset_promotion_content_identity_invalid')
  }
  const image = await validateImageBinary(bytes, {
    maxBytes: MAX_IMAGE_BINARY_BYTES,
    expectedMimeType: verified.mimeType,
  }).catch(() => undefined)
  if (!image || image.sizeBytes !== verified.sizeBytes) {
    throw new Error('asset_promotion_content_identity_invalid')
  }
  return Object.freeze({
    mimeType: image.mimeType,
    sizeBytes: image.sizeBytes,
    width: image.width,
    height: image.height,
  })
}
