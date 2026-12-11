import { Buffer } from 'node:buffer'
import { inflateSync } from 'node:zlib'

import type { Image2GeneratedImage } from './types'

export const toBuffer = (buffer: ArrayBuffer | Uint8Array): Buffer => {
  if (buffer instanceof Uint8Array) {
    return Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength)
  }

  return Buffer.from(buffer)
}

const readPngDimensions = (buffer: Buffer): { width: number; height: number } | undefined => {
  if (buffer.length < 24 || buffer[0] !== 0x89 || buffer[1] !== 0x50 || buffer[2] !== 0x4e || buffer[3] !== 0x47) {
    return undefined
  }

  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
  }
}

const readJpegDimensions = (buffer: Buffer): { width: number; height: number } | undefined => {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) {
    return undefined
  }

  let offset = 2

  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) {
      offset += 1
      continue
    }

    const marker = buffer[offset + 1]
    const length = buffer.readUInt16BE(offset + 2)

    if (length < 2) {
      return undefined
    }

    if (
      marker === 0xc0 ||
      marker === 0xc1 ||
      marker === 0xc2 ||
      marker === 0xc3 ||
      marker === 0xc5 ||
      marker === 0xc6 ||
      marker === 0xc7 ||
      marker === 0xc9 ||
      marker === 0xca ||
      marker === 0xcb ||
      marker === 0xcd ||
      marker === 0xce ||
      marker === 0xcf
    ) {
      return {
        width: buffer.readUInt16BE(offset + 7),
        height: buffer.readUInt16BE(offset + 5),
      }
    }

    offset += 2 + length
  }

  return undefined
}

const readWebpDimensions = (buffer: Buffer): { width: number; height: number } | undefined => {
  if (buffer.length < 30 || buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WEBP') {
    return undefined
  }

  const chunkType = buffer.toString('ascii', 12, 16)

  if (chunkType === 'VP8X') {
    return {
      width: buffer.readUIntLE(24, 3) + 1,
      height: buffer.readUIntLE(27, 3) + 1,
    }
  }

  if (chunkType === 'VP8L' && buffer[20] === 0x2f) {
    const bits = buffer.readUInt32LE(21)

    return {
      width: (bits & 0x3fff) + 1,
      height: ((bits >> 14) & 0x3fff) + 1,
    }
  }

  if (chunkType === 'VP8 ' && buffer[23] === 0x9d && buffer[24] === 0x01 && buffer[25] === 0x2a) {
    return {
      width: buffer.readUInt16LE(26) & 0x3fff,
      height: buffer.readUInt16LE(28) & 0x3fff,
    }
  }

  return undefined
}

export const readImageDimensions = (buffer: Buffer): { width: number; height: number } | undefined => {
  return readPngDimensions(buffer) ?? readJpegDimensions(buffer) ?? readWebpDimensions(buffer)
}

const readPngChunks = (buffer: Buffer, type: string): Buffer[] => {
  const chunks: Buffer[] = []
  let offset = 8

  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset)
    const chunkType = buffer.toString('ascii', offset + 4, offset + 8)
    const dataStart = offset + 8
    const dataEnd = dataStart + length

    if (dataEnd + 4 > buffer.length) {
      break
    }

    if (chunkType === type) {
      chunks.push(buffer.subarray(dataStart, dataEnd))
    }

    offset = dataEnd + 4
  }

  return chunks
}

const paethPredictor = (left: number, up: number, upperLeft: number): number => {
  const prediction = left + up - upperLeft
  const leftDistance = Math.abs(prediction - left)
  const upDistance = Math.abs(prediction - up)
  const upperLeftDistance = Math.abs(prediction - upperLeft)

  if (leftDistance <= upDistance && leftDistance <= upperLeftDistance) {
    return left
  }

  return upDistance <= upperLeftDistance ? up : upperLeft
}

const unfilterPngScanlines = (inflated: Buffer, width: number, height: number, bytesPerPixel: number): Buffer => {
  const rowLength = width * bytesPerPixel
  const output = Buffer.alloc(rowLength * height)
  let inputOffset = 0

  for (let y = 0; y < height; y += 1) {
    const filterType = inflated[inputOffset] ?? -1
    inputOffset += 1
    const rowOffset = y * rowLength
    const previousRowOffset = rowOffset - rowLength

    for (let x = 0; x < rowLength; x += 1) {
      const raw = inflated[inputOffset + x] ?? 0
      const left = x >= bytesPerPixel ? (output[rowOffset + x - bytesPerPixel] ?? 0) : 0
      const up = y > 0 ? (output[previousRowOffset + x] ?? 0) : 0
      const upperLeft = y > 0 && x >= bytesPerPixel ? (output[previousRowOffset + x - bytesPerPixel] ?? 0) : 0

      switch (filterType) {
        case 0:
          output[rowOffset + x] = raw
          break
        case 1:
          output[rowOffset + x] = (raw + left) & 0xff
          break
        case 2:
          output[rowOffset + x] = (raw + up) & 0xff
          break
        case 3:
          output[rowOffset + x] = (raw + Math.floor((left + up) / 2)) & 0xff
          break
        case 4:
          output[rowOffset + x] = (raw + paethPredictor(left, up, upperLeft)) & 0xff
          break
        default:
          return output
      }
    }

    inputOffset += rowLength
  }

  return output
}

export const readPngAlphaStats = (
  buffer: Buffer,
): { hasTransparentPixel: boolean; otherAlphaCount: number } | undefined => {
  const dimensions = readPngDimensions(buffer)

  if (!dimensions || buffer.length < 33 || buffer[24] !== 8 || buffer[25] !== 6 || buffer[28] !== 0) {
    return undefined
  }

  const idatChunks = readPngChunks(buffer, 'IDAT')

  if (idatChunks.length === 0) {
    return undefined
  }

  const pixels = unfilterPngScanlines(inflateSync(Buffer.concat(idatChunks)), dimensions.width, dimensions.height, 4)
  let hasTransparentPixel = false
  let otherAlphaCount = 0

  for (let index = 3; index < pixels.length; index += 4) {
    const alpha = pixels[index]

    hasTransparentPixel = hasTransparentPixel || alpha === 0

    if (alpha !== 0 && alpha !== 255) {
      otherAlphaCount += 1
    }
  }

  return {
    hasTransparentPixel,
    otherAlphaCount,
  }
}

export const isDataUrl = (value: unknown): value is string => {
  return typeof value === 'string' && /^data:image\/[a-z0-9.+-]+;base64,/i.test(value.trim())
}

export const isHttpUrl = (value: unknown): value is string => {
  return typeof value === 'string' && /^https?:\/\//i.test(value.trim())
}

const getBase64PayloadPrefix = (value: string): string => {
  const trimmedValue = value.trim()
  const payloadStart = isDataUrl(trimmedValue) ? trimmedValue.indexOf(',') + 1 : 0

  return trimmedValue.slice(payloadStart, payloadStart + 64).replace(/\s/g, '')
}

const decodeBase64Prefix = (value: string): Uint8Array | undefined => {
  const payloadPrefix = getBase64PayloadPrefix(value)

  if (!payloadPrefix || !/^[A-Za-z0-9+/_=-]+$/.test(payloadPrefix)) {
    return undefined
  }

  try {
    const normalizedPayload = payloadPrefix.replace(/-/g, '+').replace(/_/g, '/')
    const paddedPayload = normalizedPayload.padEnd(Math.ceil(normalizedPayload.length / 4) * 4, '=')

    return Uint8Array.from(Buffer.from(paddedPayload, 'base64')).slice(0, 16)
  } catch {
    return undefined
  }
}

export const looksLikeBase64Image = (value: unknown): boolean => {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return false
  }

  const bytes = decodeBase64Prefix(value)

  if (!bytes || bytes.length < 4) {
    return false
  }

  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  const isPng =
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  const isWebp =
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50

  return isJpeg || isPng || isWebp
}

export const normalizeImagePayload = (value: unknown): Pick<Image2GeneratedImage, 'b64Json' | 'url'> | undefined => {
  if (typeof value !== 'string') {
    return undefined
  }

  const trimmedValue: string = value.trim()

  if (!trimmedValue) {
    return undefined
  }

  if (isHttpUrl(trimmedValue)) {
    return {
      url: trimmedValue,
    }
  }

  if (isDataUrl(trimmedValue)) {
    if (!looksLikeBase64Image(trimmedValue)) {
      return undefined
    }

    return {
      b64Json: trimmedValue,
    }
  }

  if (looksLikeBase64Image(value)) {
    return {
      b64Json: value.trim().replace(/\s/g, ''),
    }
  }

  return undefined
}
