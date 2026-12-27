import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

/** Resource/pixel checks; sidebar presentation is covered separately in Electron. */
describe('transparent HoodMagic brand resource', () => {
  it('exports matching multi-resolution Windows resources with a dark hood and lemon backing', async () => {
    const ico = await readFile(new URL('../../public/icon.ico', import.meta.url))
    expect(ico.equals(await readFile(new URL('../../../../build/icon.ico', import.meta.url)))).toBe(true)
    const sizes: number[] = []
    for (let i = 0; i < ico.readUInt16LE(4); i++) {
      const entry = 6 + 16 * i
      const size = ico[entry] || 256
      const start = ico.readUInt32LE(entry + 12)
      const frame = sharp(ico.subarray(start, start + ico.readUInt32LE(entry + 8)))
      const { data, info } = await frame.ensureAlpha().raw().toBuffer({ resolveWithObject: true })
      expect([info.width, info.height]).toEqual([size, size])
      const pixel = (x: number, y: number) => {
        const offset = (Math.floor(y * size) * size + Math.floor(x * size)) * 4
        return [...data.subarray(offset, offset + 4)]
      }
      expect(data[3]).toBe(0)
      const lemon = [230, 254, 21, 255]
      expect(pixel(0.1, 0.5), `${size}px backing`).toEqual(lemon)
      expect(pixel(0.5, 0.37), `${size}px hollow`).toEqual(lemon)
      for (const y of [0.2, 0.59]) {
        // The smallest anti-aliased sparkle may pick up a little of the backing.
        const [red, green, blue, alpha] = pixel(0.5, y)
        expect(alpha).toBe(255)
        expect(Math.max(red!, green!, blue!), `${size}px dark mark at ${y}`).toBeLessThan(40)
      }
      sizes.push(size)
    }
    expect(sizes).toEqual(expect.arrayContaining([16, 20, 24, 32, 48, 256]))
  })
  it('retains the existing hood/hollow/sparkle silhouette without its opaque background', async () => {
    const svg = await readFile(new URL('../../public/brand-mark.svg', import.meta.url))
    const { data: original, info } = await sharp(fileURLToPath(new URL('../../../../brand/original/icon.png', import.meta.url))).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    const green = (bytes: Buffer, i: number) => bytes[i + 1]! > 110 && bytes[i + 1]! > bytes[i]! * 1.1 && bytes[i + 1]! > bytes[i + 2]! * 1.5
    let left = info.width, top = info.height, right = 0, bottom = 0
    for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
      if (!green(original, (y * info.width + x) * 4)) continue
      left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y)
    }
    const reference = await sharp(original, { raw: info }).extract({ left, top, width: right - left + 1, height: bottom - top + 1 }).resize(256, 256, { fit: 'fill' }).raw().toBuffer()
    const actual = await sharp(svg).trim().resize(256, 256, { fit: 'fill' }).ensureAlpha().raw().toBuffer()
    let intersection = 0, union = 0
    for (let i = 0; i < actual.length; i += 4) {
      const existing = green(reference, i), silhouette = actual[i + 3]! > 127
      if (existing && silhouette) intersection++
      if (existing || silhouette) union++
    }
    expect(intersection / union).toBeGreaterThan(0.84)
    const alpha = (x: number, y: number) => actual[(y * 256 + x) * 4 + 3]
    expect(alpha(0, 0)).toBe(0)
    expect(alpha(255, 255)).toBe(0)
    expect(alpha(128, 30)).toBe(255) // hood
    expect(alpha(128, 95)).toBe(0) // hollow
    expect(alpha(128, 164)).toBe(255) // sparkle
  })
})
