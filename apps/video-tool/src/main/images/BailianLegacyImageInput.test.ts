import sharp from 'sharp'
import { expect, it } from 'vitest'
import { prepareBailianLegacyReferences } from './BailianLegacyImageInput'
const source = { source: 'staged_file' as const, referenceId: 'source', name: 'source.png', mimeType: 'image/png', size: 10, width: 300, height: 300 }
it('converts transparent app mask pixels to native white edits and opaque pixels to black preservation', async () => {
  const pixels = Buffer.alloc(300 * 300 * 4, 255)
  pixels[3] = 0
  const bytes = await sharp(pixels, { raw: { width: 300, height: 300, channels: 4 } }).png().toBuffer()
  const refs = await prepareBailianLegacyReferences('wanx-x-painting', [source], { ...source, referenceId: 'mask', bytes, size: bytes.length })
  const decoded = await sharp(refs[1]!.bytes as Uint8Array).raw().toBuffer({ resolveWithObject: true })
  expect(decoded.data[0]).toBe(255)
  expect(decoded.data[decoded.info.channels]).toBe(0)
  expect(refs[1]!.width).toBe(300)
})
it('rejects wrong source dimensions, multiple originals and mismatched mask rather than resizing', async () => {
  await expect(prepareBailianLegacyReferences('wanx-x-painting', [{ ...source, width: 256 }], source)).rejects.toThrow()
  await expect(prepareBailianLegacyReferences('wanx-x-painting', [source,source], source)).rejects.toThrow()
  await expect(prepareBailianLegacyReferences('wanx-x-painting', [source], { ...source, width: 301 })).rejects.toThrow()
})
it('does not fabricate an alpha mask from an ordinary RGB image', async () => {
  const bytes = await sharp({ create: { width: 300, height: 300, channels: 3, background: '#fff' } }).png().toBuffer()
  await expect(prepareBailianLegacyReferences('wanx-x-painting', [source], { ...source, bytes, size: bytes.length })).rejects.toThrow()
})
it('keeps sketch bytes unchanged and rejects mask/size misuse', async () => {
  expect(await prepareBailianLegacyReferences('wanx-sketch-to-image-lite', [source])).toEqual([source])
  await expect(prepareBailianLegacyReferences('wanx-sketch-to-image-lite', [source], source)).rejects.toThrow()
  await expect(prepareBailianLegacyReferences('wanx-sketch-to-image-lite', [{ ...source, width: 2049 }])).rejects.toThrow()
})
