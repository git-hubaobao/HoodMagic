import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'

import sharp from 'sharp'

export type ValidatedImageMimeType = 'image/png' | 'image/jpeg' | 'image/webp'

export type ValidatedImageBinary = {
  bytes: Buffer
  mimeType: ValidatedImageMimeType
  width: number
  height: number
  sizeBytes: number
  pixelCount: number
}

export type ValidateImageBinaryOptions = {
  maxBytes?: number
  maxPixels?: number
  expectedMimeType?: string
}

export class ImageBinaryValidationError extends Error {
  constructor(
    readonly code:
      | 'invalid_image_base64'
      | 'image_too_large'
      | 'unsupported_image_format'
      | 'invalid_image_binary'
      | 'image_pixel_limit_exceeded'
      | 'image_mime_mismatch',
  ) {
    super(code)
    this.name = 'ImageBinaryValidationError'
  }
}

export const MAX_IMAGE_BINARY_BYTES = 50 * 1024 * 1024
// Bounded for reviewed square and portrait/landscape 4K provider outputs, not arbitrary large images.
// The independent 50 MiB byte limit and full Sharp decode remain mandatory.
export const MAX_IMAGE_DECODED_PIXELS = 20_000_000

const imageMimeTypes: Readonly<Record<string, ValidatedImageMimeType>> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
}

const assertPositiveLimit = (value: number): number => {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError('Image validation limit must be a positive safe integer.')
  }
  return value
}

export const decodeStrictImageBase64 = (
  value: string,
  options: Pick<ValidateImageBinaryOptions, 'maxBytes'> = {},
): { bytes: Buffer; declaredMimeType?: string } => {
  if (typeof value !== 'string' || value.length === 0 || value !== value.trim()) {
    throw new ImageBinaryValidationError('invalid_image_base64')
  }

  const dataUrl = /^data:([^;,]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value)
  const encoded = dataUrl?.[2] ?? value
  if (encoded.length === 0 || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw new ImageBinaryValidationError('invalid_image_base64')
  }

  const maxBytes = assertPositiveLimit(options.maxBytes ?? MAX_IMAGE_BINARY_BYTES)
  if (encoded.length > Math.ceil(maxBytes / 3) * 4 + 4) {
    throw new ImageBinaryValidationError('image_too_large')
  }

  const bytes = Buffer.from(encoded, 'base64')
  if (bytes.byteLength === 0 || bytes.byteLength > maxBytes) {
    throw new ImageBinaryValidationError(bytes.byteLength > maxBytes ? 'image_too_large' : 'invalid_image_base64')
  }
  if (bytes.toString('base64') !== encoded) {
    throw new ImageBinaryValidationError('invalid_image_base64')
  }

  return {
    bytes,
    ...(dataUrl?.[1] ? { declaredMimeType: dataUrl[1].toLowerCase() } : {}),
  }
}

const toBufferView = (bytes: Uint8Array): Buffer =>
  Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)

// Main-only, object-identity cache. A new file read always creates a new object and is
// decoded again. Hash checks detect mutation; no caller-supplied metadata is trusted.
const validatedBuffers = new WeakMap<Uint8Array, { hash: string; metadata: Omit<ValidatedImageBinary, 'bytes'> }>()
const byteHash = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

export const validateImageBinary = async (
  input: Uint8Array,
  options: ValidateImageBinaryOptions = {},
): Promise<ValidatedImageBinary> => {
  const maxBytes = assertPositiveLimit(options.maxBytes ?? MAX_IMAGE_BINARY_BYTES)
  const maxPixels = assertPositiveLimit(options.maxPixels ?? MAX_IMAGE_DECODED_PIXELS)
  if (!(input instanceof Uint8Array) || input.byteLength === 0) {
    throw new ImageBinaryValidationError('invalid_image_binary')
  }
  if (input.byteLength > maxBytes) {
    throw new ImageBinaryValidationError('image_too_large')
  }

  const cached = validatedBuffers.get(input)
  if (cached && byteHash(input) === cached.hash) {
    if (cached.metadata.pixelCount > maxPixels) throw new ImageBinaryValidationError('image_pixel_limit_exceeded')
    if (options.expectedMimeType !== undefined && options.expectedMimeType.toLowerCase() !== cached.metadata.mimeType) {
      throw new ImageBinaryValidationError('image_mime_mismatch')
    }
    return { ...cached.metadata, bytes: toBufferView(input) }
  }
  // Own a stable snapshot across Sharp's asynchronous decode.
  const bytes = Buffer.from(input)
  let metadata: Awaited<ReturnType<ReturnType<typeof sharp>['metadata']>>
  try {
    metadata = await sharp(bytes, {
      failOn: 'error',
      limitInputPixels: maxPixels,
      sequentialRead: true,
    }).metadata()
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    throw new ImageBinaryValidationError(
      /pixel limit|exceeds.*pixel/i.test(message) ? 'image_pixel_limit_exceeded' : 'invalid_image_binary',
    )
  }

  const mimeType = metadata.format ? imageMimeTypes[metadata.format] : undefined
  if (!mimeType) {
    throw new ImageBinaryValidationError('unsupported_image_format')
  }
  const width = metadata.width
  const height = metadata.height
  const pages = metadata.pages ?? 1
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    !Number.isSafeInteger(pages) ||
    !width ||
    !height ||
    pages <= 0
  ) {
    throw new ImageBinaryValidationError('invalid_image_binary')
  }
  const pixelCount = width * height * pages
  if (!Number.isSafeInteger(pixelCount) || pixelCount > maxPixels) {
    throw new ImageBinaryValidationError('image_pixel_limit_exceeded')
  }
  if (options.expectedMimeType !== undefined && options.expectedMimeType.toLowerCase() !== mimeType) {
    throw new ImageBinaryValidationError('image_mime_mismatch')
  }

  try {
    await sharp(bytes, {
      failOn: 'error',
      limitInputPixels: maxPixels,
      sequentialRead: true,
    }).stats()
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    throw new ImageBinaryValidationError(
      /pixel limit|exceeds.*pixel/i.test(message) ? 'image_pixel_limit_exceeded' : 'invalid_image_binary',
    )
  }

  const metadataSnapshot = {
    mimeType,
    width,
    height,
    sizeBytes: bytes.byteLength,
    pixelCount,
  }
  validatedBuffers.set(bytes, { hash: byteHash(bytes), metadata: metadataSnapshot })
  return { ...metadataSnapshot, bytes }
}
