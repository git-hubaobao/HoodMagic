import sharp from 'sharp'
import { sanitizeImageTaskStreamPreview, type ImageTaskStreamPreview } from '@hoodmagic/image-core'
import { decodeStrictImageBase64, validateImageBinary, MAX_IMAGE_DECODED_PIXELS } from './validateImageBinary'

/** Main-only, in-memory thumbnail. Full provider bytes are not stored or broadcast. */
export const createImageTaskStreamPreview = async (candidate: Readonly<{
  b64Json?: string; url?: string; outputIndex: number; partialIndex?: number; kind: 'partial' | 'completed_output'
}>, sequence: number): Promise<ImageTaskStreamPreview> => {
  if (!candidate.b64Json || candidate.url || !Number.isInteger(sequence) || sequence < 1 || sequence > 32 ||
      !Number.isInteger(candidate.outputIndex) || candidate.outputIndex < 0 || candidate.outputIndex > 14 ||
      (candidate.partialIndex !== undefined && (!Number.isInteger(candidate.partialIndex) || candidate.partialIndex < 0 || candidate.partialIndex > 3)) ||
      !['partial','completed_output'].includes(candidate.kind)) throw new TypeError('Invalid streamed image preview.')
  const decoded = decodeStrictImageBase64(candidate.b64Json)
  const valid = await validateImageBinary(decoded.bytes, decoded.declaredMimeType ? { expectedMimeType: decoded.declaredMimeType } : {})
  const thumbnail = await sharp(valid.bytes, { failOn: 'error', limitInputPixels: MAX_IMAGE_DECODED_PIXELS, sequentialRead: true })
    .rotate().resize({ width: 512, height: 512, fit: 'inside', withoutEnlargement: true }).png({ compressionLevel: 9 }).toBuffer({ resolveWithObject: true })
  return sanitizeImageTaskStreamPreview({ sequence, outputIndex: candidate.outputIndex,
    ...(candidate.partialIndex !== undefined ? { partialIndex: candidate.partialIndex } : {}),
    kind: candidate.kind, dataUrl: 'data:image/png;base64,' + thumbnail.data.toString('base64'),
    width: thumbnail.info.width, height: thumbnail.info.height })
}
