import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { AssetItem } from '@hoodmagic/video-core'
import { afterEach, expect, it, vi } from 'vitest'
import { prepareAssetOriginal, resolveAssetOriginal } from './AssetOriginalResolver'

const cleanups: string[] = []
afterEach(async () => {
  for (const directory of cleanups.splice(0)) await rm(directory, { recursive: true, force: true })
})
async function fixture() {
  const parent = resolve(process.cwd(), '../../tmp/asset-original-resolver')
  await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'test-'))
  cleanups.push(directory)
  const filePath = join(directory, 'video.mp4'), bytes = Buffer.from('Main-owned original')
  await writeFile(filePath, bytes)
  const asset: AssetItem = {
    id: 'video', name: 'Video', assetType: 'Video', status: 'Active', assetUrl: 'hoodmagic-media://artifact/video',
    sizeBytes: bytes.length, contentHash: createHash('sha256').update(bytes).digest('hex'), mimeType: 'video/mp4',
  }
  const managed = { resolve: vi.fn() }
  return { directory, filePath, asset, managed }
}
it('resolves only recorded controlled/history locators and verifies their actual bytes', async () => {
  const f = await fixture(), resolveControlledLocator = vi.fn(async () => ({ filePath: f.filePath, mimeType: 'video/mp4' }))
  expect(await resolveAssetOriginal(f.asset, { managed: f.managed, resolveControlledLocator }))
    .toMatchObject({ filePath: f.filePath, sizeBytes: f.asset.sizeBytes })
  expect(resolveControlledLocator).toHaveBeenCalledWith(f.asset.assetUrl, f.asset)
  await writeFile(f.filePath, Buffer.alloc(f.asset.sizeBytes!, 1))
  await expect(resolveAssetOriginal(f.asset, { managed: f.managed, resolveControlledLocator }))
    .rejects.toMatchObject({ code: 'content_integrity_failed' })
})
it('does not fetch during resolution; remote preparation must be explicitly requested', async () => {
  const f = await fixture(), asset = { ...f.asset, assetUrl: 'https://cdn.example.test/video.mp4' }
  const prepareRemote = vi.fn(async () => ({ ...asset, localFilePath: f.filePath }))
  await expect(resolveAssetOriginal(asset, { managed: f.managed })).rejects.toMatchObject({ code: 'local_content_missing' })
  expect(prepareRemote).not.toHaveBeenCalled()
  expect(await prepareAssetOriginal(asset, { managed: f.managed }, prepareRemote)).toMatchObject({ filePath: f.filePath })
  expect(prepareRemote).toHaveBeenCalledTimes(1)
})
it('rejects non-files and integrity failures without labeling them missing', async () => {
  const f = await fixture()
  await expect(resolveAssetOriginal({ ...f.asset, localFilePath: f.directory }, { managed: f.managed }))
    .rejects.toMatchObject({ code: 'unsafe_content' })
  await expect(resolveAssetOriginal({ ...f.asset, localFilePath: f.filePath, sizeBytes: 1 }, { managed: f.managed }))
    .rejects.toMatchObject({ code: 'content_integrity_failed' })
})

it.each(['assetUrl', 'url'] as const)('falls back from an absent recorded path to the trusted generated %s', async (field) => {
  const f = await fixture()
  const controlledUrl = f.asset.assetUrl
  const asset = {
    ...f.asset, assetUrl: 'asset://video', [field]: controlledUrl,
    localFilePath: join(f.directory, 'old-missing.mp4'),
  }
  const resolveControlledLocator = vi.fn(async () => ({ filePath: f.filePath, mimeType: 'video/mp4' }))
  await expect(resolveAssetOriginal(asset, { managed: f.managed, resolveControlledLocator }))
    .resolves.toMatchObject({ filePath: f.filePath, sizeBytes: f.asset.sizeBytes })
  expect(resolveControlledLocator).toHaveBeenCalledExactlyOnceWith(controlledUrl, asset)
  expect(f.managed.resolve).not.toHaveBeenCalled()
})

it('does not bypass a local hash mismatch and verifies the generated fallback hash', async () => {
  const f = await fixture()
  const resolveControlledLocator = vi.fn(async () => ({ filePath: f.filePath, mimeType: 'video/mp4' }))
  const changed = { ...f.asset, contentHash: '0'.repeat(64), localFilePath: f.filePath }
  await expect(resolveAssetOriginal(changed, { managed: f.managed, resolveControlledLocator }))
    .rejects.toMatchObject({ code: 'content_integrity_failed' })
  expect(resolveControlledLocator).not.toHaveBeenCalled()

  await expect(resolveAssetOriginal(
    { ...changed, localFilePath: join(f.directory, 'missing.mp4') },
    { managed: f.managed, resolveControlledLocator },
  )).rejects.toMatchObject({ code: 'content_integrity_failed' })
  expect(resolveControlledLocator).toHaveBeenCalledTimes(1)
})

it.each([
  'https://cdn.example.test/video.mp4',
  'file:///private/video.mp4',
  'hoodmagic-media://user:password@artifact/video',
  'hoodmagic-media://artifact/video?token=private',
  'hoodmagic-media://artifact/video#fragment',
])('does not fall back from an absent path through an untrusted locator %s', async (assetUrl) => {
  const f = await fixture()
  const resolveControlledLocator = vi.fn(async () => ({ filePath: f.filePath, mimeType: 'video/mp4' }))
  await expect(resolveAssetOriginal(
    { ...f.asset, assetUrl, localFilePath: join(f.directory, 'missing.mp4') },
    { managed: f.managed, resolveControlledLocator },
  )).rejects.toMatchObject({ code: 'ENOENT' })
  expect(resolveControlledLocator).not.toHaveBeenCalled()
})

it('preserves the missing-path error when no controlled resolver is provided', async () => {
  const f = await fixture()
  await expect(resolveAssetOriginal(
    { ...f.asset, localFilePath: join(f.directory, 'missing.mp4') },
    { managed: f.managed },
  )).rejects.toMatchObject({ code: 'ENOENT' })
})
