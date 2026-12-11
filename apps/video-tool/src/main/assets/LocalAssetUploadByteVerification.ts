import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'

import { readBoundedRegularFile } from '../images/readBoundedRegularFile'
import { validateImageBinary } from './LocalAssetUploadDomain'

export type VerifiedPublicUploadImageFacts = Readonly<{
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp'
  sizeBytes: number
  width: number
  height: number
}>

export const sha256LocalFile = async (filePath: string, expectedSize: number): Promise<string> => {
  const hash = createHash('sha256')
  let size = 0
  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk)
    size += chunk.byteLength
  }
  if (size !== expectedSize) {
    throw new Error('The local asset file changed while it was being uploaded.')
  }
  return hash.digest('hex')
}

export const verifyPublicUploadImage = async (
  filePath: string,
  expectedMimeType: string,
  expectedSize: number,
): Promise<Readonly<{ contentHash: string; imageFacts: VerifiedPublicUploadImageFacts }>> => {
  const image = await validateImageBinary(await readBoundedRegularFile(filePath, 30 * 1024 * 1024), {
    maxBytes: 30 * 1024 * 1024,
    expectedMimeType,
  })
  if (image.sizeBytes !== expectedSize) {
    throw new Error('The local image file changed while it was being uploaded.')
  }
  const contentHash = await sha256LocalFile(filePath, expectedSize)
  if (createHash('sha256').update(image.bytes).digest('hex') !== contentHash) {
    throw new Error('The local image file changed while it was being uploaded.')
  }
  return Object.freeze({
    contentHash,
    imageFacts: Object.freeze({
      mimeType: image.mimeType,
      sizeBytes: image.sizeBytes,
      width: image.width,
      height: image.height,
    }),
  })
}
