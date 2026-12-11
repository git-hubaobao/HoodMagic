import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { AssetItem } from '@hoodmagic/video-core'
import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'
import sharp from 'sharp'
import { afterEach, expect, it, vi } from 'vitest'
import type { LibraryEntry } from '../../../shared/workbench/libraryContracts'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { bundledVideoTranscoder } from '../../videos/videoPreviewProxy'
import { materializePromotedGenerationAsset } from '../../assets/LocalAssetPromotionMaterializer'
import { LibraryThumbnailCache } from './LibraryThumbnailCache'
import { ManagedContentStore } from './ManagedContentStore'
import { WorkbenchLibrarySources } from './WorkbenchLibrarySources'

const cleanups: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function fixture() {
  const parent = resolve(process.cwd(), '../../tmp/video-asset-thumbnails')
  await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'test-'))
  cleanups.push(() => rm(directory, { recursive: true, force: true }))
  const db = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
  cleanups.push(() => db.close())
  const managed = new ManagedContentStore(directory, db)
  const data = createDefaultVideoToolData()
  const sources = new WorkbenchLibrarySources({
    dataDirectory: directory, store: db, managed, readData: async () => data,
    listCloudConnections: async () => [], listControlledArtifacts: async () => [],
    getTextItem: async () => undefined,
  })
  return { directory, db, managed, data, sources }
}

const entry = (id: string): LibraryEntry => ({
  id, contentKind: 'video', source: { kind: 'legacy_asset', assetId: id }, title: id,
  revision: 1, createdAt: '2026-10-10T00:00:00Z', updatedAt: '2026-10-10T00:00:00Z',
  availability: 'unknown',
})

async function video(path: string, color = 'red', size = '96x64') {
  await new Promise<void>((yes, no) => {
    const child = spawn(bundledVideoTranscoder(), [
      '-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
      '-i', `color=c=${color}:s=${size}:r=12`, '-t', '0.5', '-an', '-c:v', 'libx264', '-y', path,
    ], { windowsHide: true, stdio: 'ignore' })
    child.once('error', no)
    child.once('exit', (code) => code === 0 ? yes() : no(Error(`Fixture encoder exit ${code}`)))
  })
}

it('coalesces aliases of one original, reuses after restart, invalidates replacement and restores a deleted cover', async () => {
  const f = await fixture(), path = join(f.directory, 'original.mp4')
  await video(path)
  const original = await readFile(path), cache = new LibraryThumbnailCache(f.managed, f.db)
  const imported = vi.spyOn(f.managed, 'importFile')
  const urls = await Promise.all([cache.thumbnail(entry('upload'), path), cache.thumbnail(entry('generated'), path)])
  expect(urls[0]).toBe(urls[1])
  expect(imported).toHaveBeenCalledTimes(1)
  expect(await new LibraryThumbnailCache(f.managed, f.db).thumbnail(entry('imported'), path)).toBe(urls[0])
  expect(imported).toHaveBeenCalledTimes(1)
  expect(await readFile(path)).toEqual(original)
  await video(path, 'blue')
  const updated = await cache.thumbnail(entry('upload'), path)
  expect(updated).not.toBe(urls[0])
  const id = new URL(updated).pathname.slice(1)
  const cover = await f.managed.resolve(id)
  await unlink(cover.filePath)
  expect(await cache.thumbnail(entry('upload'), path)).toBe(updated)
  expect(await sharp((await f.managed.resolve(id)).filePath).metadata()).toMatchObject({ format: 'png' })
}, 15_000)

it('projects uploaded, generated, imported managed originals and legacy assets while isolating corrupt/missing files', async () => {
  const f = await fixture(), path = join(f.directory, 'portrait.mp4')
  await video(path, 'green', '64x96')
  const imported = await f.managed.importFile(path)
  const base: AssetItem = {
    id: 'uploaded', name: 'Uploaded', assetType: 'Video', status: 'Active', libraryKind: 'local',
    assetUrl: 'hoodmagic-media://artifact/uploaded', localFilePath: path, mimeType: 'video/mp4',
  }
  const { localFilePath: _path, ...withoutPath } = base
  const { mimeType: _mime, ...withoutMime } = base
  const corrupt = join(f.directory, 'bad.mp4')
  await writeFile(corrupt, 'not a video')
  const generated = await materializePromotedGenerationAsset({
    asset: { ...base, id: 'generated', sourceType: 'local_file', contentHash: imported.content.sha256, sizeBytes: imported.content.sizeBytes },
    localAssetResultsDir: join(f.directory, 'generated-library'),
    upsertManagedAsset: async (asset) => asset,
    removeManagedFile: async () => { throw Error('Unexpected original deletion') },
  })
  f.data.assetCache.items.push(
    base, generated,
    { ...withoutPath, id: 'imported', assetUrl: `hoodmagic-workbench://content/${imported.content.id}` },
    { ...withoutPath, id: 'managed-url', assetUrl: 'asset://managed-url', url: `hoodmagic-workbench://content/${imported.content.id}` },
    { ...withoutMime, id: 'legacy' },
    { ...base, id: 'corrupt', localFilePath: corrupt },
    { ...base, id: 'missing', localFilePath: join(f.directory, 'absent.mp4') },
  )
  const projected = await f.sources.projectAssets(f.data.assetCache.items)
  for (const id of ['uploaded', 'generated', 'imported', 'managed-url', 'legacy']) {
    expect(projected.find((asset) => asset.id === id)).toMatchObject({
      originalAvailability: 'available', previewState: 'ready',
      thumbnailUrl: expect.stringMatching(/^hoodmagic-image:\/\/workbench\//),
    })
  }
  expect(projected.find((asset) => asset.id === 'imported')?.url).toMatch(/^hoodmagic-media:\/\/workbench\//)
  expect(projected.find((asset) => asset.id === 'corrupt')).toMatchObject({ originalAvailability: 'available', previewState: 'failed' })
  expect(projected.find((asset) => asset.id === 'missing')).toMatchObject({ originalAvailability: 'missing', previewState: 'missing' })
  expect(f.data.assetCache.items[0]).toEqual(base)
  const recovered = await f.sources.projectAssets([{ ...base, originalAvailability: 'missing' }])
  expect(recovered[0]).toMatchObject({ originalAvailability: 'available', previewState: 'ready', url: base.assetUrl })
}, 15_000)
