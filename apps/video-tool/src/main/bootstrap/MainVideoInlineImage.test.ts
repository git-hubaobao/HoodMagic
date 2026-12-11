import { createHash } from 'node:crypto'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, expect, it } from 'vitest'
import type { AssetItem } from '@hoodmagic/video-core'
import { createManagedVideoInlineImage } from './MainVideoInlineImage'
const paths: string[] = []
afterEach(async () => {
  for (const path of paths.splice(0)) await rm(path, { recursive: true, force: true })
})
it('encodes only a Main-owned, hash-and-MIME-verified local image without object storage', async () => {
  const root = await mkdtemp(join(process.cwd(), '../../tmp/video-inline-'))
  paths.push(root)
  const bytes = await sharp({ create: { width: 512, height: 512, channels: 3, background: '#123456' } })
    .png()
    .toBuffer()
  const path = join(root, 'reference.png')
  await writeFile(path, bytes)
  const hash = createHash('sha256').update(bytes).digest('hex')
  const asset = {
    id: 'asset-1',
    assetType: 'Image',
    localFilePath: path,
    mimeType: 'image/png',
    sizeBytes: bytes.length,
    width: 512,
    height: 512,
    contentHash: hash,
  } as AssetItem
  expect(await createManagedVideoInlineImage(root, asset, `sha256:${hash}`)).toBe(
    `data:image/png;base64,${bytes.toString('base64')}`,
  )
  expect(
    await createManagedVideoInlineImage(root, { ...asset, mimeType: 'image/jpeg' }, `sha256:${hash}`),
  ).toBeUndefined()
  expect(
    await createManagedVideoInlineImage(root, { ...asset, contentHash: '0'.repeat(64) }, `sha256:${'0'.repeat(64)}`),
  ).toBeUndefined()
  expect(await createManagedVideoInlineImage(join(root, 'other'), asset, `sha256:${hash}`)).toBeUndefined()
})
