import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createDefaultVideoToolData } from '@hoodmagic/storage'
import type { AssetItem } from '@hoodmagic/video-core'
import { expect, it } from 'vitest'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { WorkbenchLibrarySources } from './WorkbenchLibrarySources'
import { ManagedContentStore } from './ManagedContentStore'

it('retains legacy portraits with original bytes, remote IDs and URI-only history without inventing official registrations', async () => {
  const base = resolve('../../tmp/portrait-legacy'); await mkdir(base, { recursive: true })
  const directory = await mkdtemp(join(base, 'test-')), path = join(directory, 'generation.sqlite')
  const data = createDefaultVideoToolData(), original = join(directory, 'legacy-audio.mp3')
  await writeFile(original, Buffer.from([0xff, 0xfb, 0x90, 0x64, 1, 2, 3]))
  data.assetCache.items = [
    { id: 'legacy-local', name: 'Existing original', assetType: 'Audio', status: 'Active', sourceType: 'local_file', libraryKind: 'virtual_human', assetUrl: 'asset://retired-original', localFilePath: original, mimeType: 'audio/mpeg', sizeBytes: 7 },
    { id: 'legacy-remote', name: 'Remote history', assetType: 'Image', status: 'Active', sourceType: 'remote_url', libraryKind: 'virtual_human', assetUrl: 'asset://retired-remote' },
    { id: 'legacy-uri', name: 'URI draft history', assetType: 'Video', status: 'Processing', sourceType: 'remote_url', libraryKind: 'virtual_human', assetUrl: 'asset://unverified-draft' },
  ] as AssetItem[]
  let store = new SqliteGenerationRepository(path)
  const createSources = () => new WorkbenchLibrarySources({ dataDirectory: directory, store, managed: new ManagedContentStore(directory, store), readData: async () => data, listCloudConnections: async () => [], listControlledArtifacts: async () => [], getTextItem: async () => undefined })
  let sources = createSources()
  try {
    await sources.sync(true)
    const page = await store.workbench({ type: 'list', input: { scope: { kind: 'local' }, collection: 'portrait' } })
    expect(page.total).toBe(3)
    const projected = await sources.projectPage(page.items)
    const local = projected.find(row => row.entry.title === 'Existing original')!
    expect(local.entry).toMatchObject({ categories: ['portrait'], legacyRegistrationUnavailable: true, availability: 'available', contentKind: 'audio' })
    const resolved = await sources.resolveLocal(local.entry)
    expect('filePath' in resolved && resolved.filePath).toBe(original)
    expect(projected.filter(row => row !== local).every(row => row.entry.availability === 'missing' && row.entry.legacyRegistrationUnavailable)).toBe(true)
    expect(JSON.stringify(projected)).not.toContain('asset://')
    await store.workbench({ type: 'mutate', input: { type: 'set_entry_category', operationId: 'remove-legacy', entryId: local.entry.id, expectedRevision: local.entry.revision, category: 'portrait', included: false } })
    await sources.dispose(); await store.close(); store = new SqliteGenerationRepository(path); sources = createSources(); await sources.sync(true)
    expect((await store.workbench({ type: 'list', input: { scope: { kind: 'local' }, collection: 'portrait' } })).total).toBe(2)
    expect((await store.workbench({ type: 'list', input: { scope: { kind: 'local' } } })).total).toBe(3)
    expect(data.assetCache.items.map(row => row.assetUrl)).toEqual(['asset://retired-original', 'asset://retired-remote', 'asset://unverified-draft'])
  } finally { await sources.dispose(); await store.close(); await rm(directory, { recursive: true, force: true }) }
})
