import sharp from 'sharp'
import { beforeAll, describe, expect, it } from 'vitest'

import { decodeStrictImageBase64, ImageBinaryValidationError, validateImageBinary } from './validateImageBinary'

const corruptFirstIdatCrc = (input: Uint8Array): Uint8Array => {
  const output = Buffer.from(input)
  let offset = 8
  while (offset + 12 <= output.byteLength) {
    const length = output.readUInt32BE(offset)
    const type = output.toString('ascii', offset + 4, offset + 8)
    const crcOffset = offset + 8 + length
    if (type === 'IDAT' && crcOffset < output.byteLength) {
      output[crcOffset] = (output[crcOffset] ?? 0) ^ 1
      return output
    }
    offset = crcOffset + 4
  }
  throw new Error('PNG fixture has no IDAT chunk.')
}

describe('validateImageBinary', () => {
  let png: Buffer
  let jpeg: Buffer
  let webp: Buffer

  beforeAll(async () => {
    const source = sharp({
      create: { width: 4, height: 3, channels: 4, background: { r: 10, g: 20, b: 30, alpha: 1 } },
    })
    ;[png, jpeg, webp] = await Promise.all([
      source.clone().png().toBuffer(),
      source.clone().jpeg().toBuffer(),
      source.clone().webp().toBuffer(),
    ])
  })

  it.each([
    ['png', 'image/png'],
    ['jpeg', 'image/jpeg'],
    ['webp', 'image/webp'],
  ] as const)('fully decodes a complete %s and returns authoritative metadata', async (kind, mimeType) => {
    const bytes = { png, jpeg, webp }[kind]
    await expect(validateImageBinary(bytes)).resolves.toMatchObject({
      mimeType,
      width: 4,
      height: 3,
      sizeBytes: bytes.byteLength,
    })
  })

  it('rejects a truncated image even when its initial header is plausible', async () => {
    await expect(validateImageBinary(png.subarray(0, Math.floor(png.byteLength / 2)))).rejects.toMatchObject({
      code: 'invalid_image_binary',
    })
  })

  it('rejects a PNG whose chunk CRC is forged', async () => {
    await expect(validateImageBinary(corruptFirstIdatCrc(png))).rejects.toMatchObject({
      code: 'invalid_image_binary',
    })
  })

  it.each([[4096, 4096], [4704, 3136], [5504, 3072]] as const)(
    'fully validates reviewed 4K output dimensions %dx%d',
    async (width, height) => {
      const bytes = await sharp({
        create: { width, height, channels: 3, background: { r: 20, g: 40, b: 60 } },
      }).png().toBuffer()
      await expect(validateImageBinary(bytes)).resolves.toMatchObject({ width, height, pixelCount: width * height })
    },
  )

  it('rejects a valid compressed pixel bomb above the configured decoded pixel limit', async () => {
    const bomb = await sharp({
      create: { width: 5000, height: 4001, channels: 3, background: { r: 0, g: 0, b: 0 } },
    })
      .png()
      .toBuffer()

    await expect(validateImageBinary(bomb)).rejects.toMatchObject({ code: 'image_pixel_limit_exceeded' })
  })

  it('reuses only validated byte identity, detects mutation, and reapplies stricter limits', async () => {
    const initial = await validateImageBinary(png)
    const reused = await validateImageBinary(initial.bytes)
    expect(reused.bytes).toBe(initial.bytes)
    expect(reused).toEqual(initial)
    await expect(validateImageBinary(initial.bytes, { maxPixels: 1 })).rejects.toMatchObject({
      code: 'image_pixel_limit_exceeded',
    })
    await expect(validateImageBinary(initial.bytes, { maxBytes: 1 })).rejects.toMatchObject({ code: 'image_too_large' })
    await expect(validateImageBinary(initial.bytes, { expectedMimeType: 'image/jpeg' })).rejects.toMatchObject({
      code: 'image_mime_mismatch',
    })
    initial.bytes.fill(0)
    await expect(validateImageBinary(initial.bytes)).rejects.toMatchObject({ code: 'invalid_image_binary' })
  })

  it('strictly decodes canonical base64/data URLs and rejects MIME or encoding ambiguity', () => {
    const encoded = png.toString('base64')
    expect(decodeStrictImageBase64(encoded).bytes).toEqual(png)
    expect(decodeStrictImageBase64(`data:image/png;base64,${encoded}`)).toMatchObject({
      bytes: png,
      declaredMimeType: 'image/png',
    })
    expect(() => decodeStrictImageBase64(`${encoded}\n`)).toThrow(ImageBinaryValidationError)
    expect(() => decodeStrictImageBase64(`data:image/png;base64,${encoded.slice(0, -1)}!`)).toThrow(
      ImageBinaryValidationError,
    )
  })
})
