import { createHash } from 'node:crypto'
import type { AssetItem } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import { readTextAssetOriginal } from './TextAssetOriginalReader'

const bytes = Buffer.from('pinned original bytes')
const asset: AssetItem = {
  id: 'public-image',
  name: 'Image',
  assetType: 'Image',
  status: 'Active',
  assetUrl: 'https://owned.invalid/original.jpg',
  sourceType: 'remote',
  libraryKind: 'public_url',
  mimeType: 'image/jpeg',
  contentHash: createHash('sha256').update(bytes).digest('hex'),
  sizeBytes: bytes.length,
}
const missing = () => Object.assign(new Error('private local path'), { code: 'local_content_missing' })
const fixture = () => ({
  resolveLocal: vi.fn(async (): Promise<never> => {
    throw missing()
  }),
  download: vi.fn(async () => ({ bytes })),
})

describe('Main explicit text asset original preparation', () => {
  it('prepares an exact persisted HTTPS original when a cloud asset has no local copy', async () => {
    const dependencies = fixture()
    const result = await readTextAssetOriginal(asset, 1024, dependencies)
    expect(result).toMatchObject({ bytes, sizeBytes: bytes.length, mimeType: 'image/jpeg' })
    expect(dependencies.download).toHaveBeenCalledExactlyOnceWith(asset.assetUrl, { maxBytes: 1024, timeoutMs: 30_000 })
    expect(JSON.stringify(result)).not.toContain('https:')
  })

  it('uses a verified local original without network access', async () => {
    const dependencies = fixture()
    const original = {
      filePath: 'owned-original',
      mimeType: 'image/jpeg',
      sizeBytes: bytes.length,
      originalName: 'image.jpg',
    }
    const result = await readTextAssetOriginal(asset, 1024, { ...dependencies, resolveLocal: async () => original })
    expect(result).toBe(original)
    expect(dependencies.download).not.toHaveBeenCalled()
  })

  it.each([
    { ...asset, status: 'Failed' },
    { ...asset, contentHash: undefined },
    { ...asset, assetUrl: 'http://owned.invalid/image.jpg' },
    { ...asset, assetUrl: 'https://user:password@owned.invalid/image.jpg' },
    { ...asset, assetUrl: 'hoodmagic-image://asset/not-an-authorized-url' },
  ])('never downloads an unavailable or unverified original: $assetUrl', async (candidate) => {
    const dependencies = fixture()
    await expect(readTextAssetOriginal(candidate as AssetItem, 1024, dependencies)).rejects.toMatchObject({
      code: 'text_material_original_missing',
    })
    expect(dependencies.download).not.toHaveBeenCalled()
  })

  it('does not replace a tampered local original with a remote download', async () => {
    const dependencies = fixture()
    dependencies.resolveLocal.mockRejectedValue(
      Object.assign(new Error('private details'), { code: 'content_integrity_failed' }),
    )
    await expect(readTextAssetOriginal(asset, 1024, dependencies)).rejects.toMatchObject({
      code: 'text_material_identity_changed',
    })
    expect(dependencies.download).not.toHaveBeenCalled()
  })

  it.each([Buffer.from('different content'), Buffer.concat([bytes, bytes]), Buffer.alloc(0)])(
    'rejects changed remote bytes before a supplier receives them',
    async (changed) => {
      const dependencies = fixture()
      dependencies.download.mockResolvedValue({ bytes: changed })
      await expect(readTextAssetOriginal(asset, 1024, dependencies)).rejects.toMatchObject({
        code: 'text_material_identity_changed',
      })
    },
  )

  it('returns only a safe download failure code and never repeats the request', async () => {
    const dependencies = fixture()
    dependencies.download.mockRejectedValue(new Error('private URL and response'))
    await expect(readTextAssetOriginal(asset, 1024, dependencies)).rejects.toMatchObject({
      code: 'text_material_download_failed',
      message: 'text_material_download_failed',
    })
    expect(dependencies.download).toHaveBeenCalledTimes(1)
  })
})
