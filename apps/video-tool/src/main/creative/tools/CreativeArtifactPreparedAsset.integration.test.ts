import { afterEach, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import sharp from 'sharp'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../../videoToolDataStore'
import { WorkbenchLibraryService, type WorkbenchLibraryDependencies } from '../../workbench/library/WorkbenchLibraryService'
import { CreativeProjectService } from '../CreativeProjectService'
import { createCreativeArtifactPresentation } from './CreativeArtifactPresentation'

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })

async function fixture() {
  const parent = resolve('../..', 'tmp/creative-assistant-ux/prepared-result-card')
  await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'profile-'))
  const data = new VideoToolDataStore(join(directory, 'data.json')); await data.read()
  const store = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
  cleanup.push(() => store.close())
  const forbidden = vi.fn(async () => { throw Error('Result cards cannot download, upload, generate or request a native dialog.') })
  const library = new WorkbenchLibraryService({
    dataDirectory: directory, store, readData: () => data.readStrict(), transactData: update => data.transact(update),
    listCloudConnections: async () => [], listControlledArtifacts: async () => [], getTextItem: async () => undefined,
    dialog: { showOpenDialog: forbidden, showSaveDialog: forbidden, showMessageBox: forbidden } as unknown as WorkbenchLibraryDependencies['dialog'],
    cloud: { headObject: forbidden, uploadFile: forbidden }, fetchImpl: forbidden, downloadOriginal: forbidden,
  })
  cleanup.push(() => library.dispose())
  await library.initialize()
  const file = join(directory, 'original.png')
  await sharp({ create: { width: 64, height: 48, channels: 3, background: '#176d55' } }).png().toFile(file)
  const imported = await library.managed.importFile(file)
  const [registered] = await store.workbench({ type: 'syncSources', input: { sources: [{
    source: { kind: 'managed_file', fileId: imported.content.id }, title: 'Actual prepared original', contentKind: 'image', createdAt: imported.content.createdAt,
    metadata: { availability: 'available', mimeType: imported.content.mimeType, sizeBytes: imported.content.sizeBytes, width: 64, height: 48 },
    placements: [{ scope: { kind: 'local' } }, { scope: { kind: 'cloud', connectionId: 'already-registered-cloud' }, cloudObject: { connectionId: 'already-registered-cloud', vendor: 'oss', bucket: 'fixture', key: 'original.png', publicUrl: 'https://no-network.invalid/original.png', contentHash: imported.content.sha256 } }],
  }] } })
  const projects = new CreativeProjectService(store, data, async () => false)
  const created = await projects.createProject({ operationId: 'create-card-project', title: 'Prepared original result', creationMode: 'mixed' }) as { projectId: string }
  const read = createCreativeArtifactPresentation({ projects, core: { readVideoToolData: () => data.readStrict(), getWorkbenchLibraryService: () => library }, workflows: {}, animation: {}, chatText: {} } as unknown as Parameters<typeof createCreativeArtifactPresentation>[0])
  const prepare = async (origin: 'local' | 'cloud') => {
    const placement = registered!.placements.find(item => item.scope.kind === origin)!
    const asset = await library.prepareAsset({ entryId: registered!.entry.id, placementId: placement.id, expectedEntryRevision: registered!.entry.revision, expectedPlacementRevision: placement.revision })
    await projects.commit('link-' + asset.id, {}, [{ kind: 'link', id: 'link-' + asset.id, projectId: created.projectId, expectedRevision: 0, value: { objectKind: 'asset', objectId: asset.id, access: 'read' } }], null)
    return { asset, placement }
  }
  return { directory, file, data, store, library, projects, projectId: created.projectId, read, prepare, forbidden }
}

it.each(['local', 'cloud'] as const)('projects an actual prepared %s asset immediately from its exact cached original without a legacy alias or network', async origin => {
  const f = await fixture(), { asset } = await f.prepare(origin)
  // Source sync deliberately omits adopted aliases. The owning original keeps
  // one entry, and projecting a result must not depend on a later list refresh.
  await f.library.sources.sync(true)
  expect(await f.store.workbench({ type: 'findSource', input: { source: { kind: 'legacy_asset', assetId: asset.id } } })).toBeUndefined()
  const before = await f.data.readStrict()
  const refs = [{ kind: 'asset' as const, id: asset.id }]
  expect(await f.read(f.projectId, refs)).toEqual([expect.objectContaining({ ref: refs[0], title: 'Actual prepared original', state: 'available', readOnly: true, openable: true, mediaKind: 'image', mediaUrl: `hoodmagic-image://artifact/${asset.id}` })])
  const reopened = new VideoToolDataStore(join(f.directory, 'data.json'))
  expect((await reopened.readStrict()).assetCache.items.find(row => row.id === asset.id)?.librarySelection?.origin).toBe(origin)
  expect(await f.data.readStrict()).toEqual(before)
  expect(JSON.stringify(await f.read(f.projectId, refs))).not.toMatch(/localFilePath|[Cc]:\\|https?:\/\//u)
  expect(f.forbidden).not.toHaveBeenCalled()
})

it('keeps missing or changed prepared bytes unavailable and never resolves a foreign project alias', async () => {
  const f = await fixture(), { asset } = await f.prepare('local')
  const persisted = (await f.data.readStrict()).assetCache.items.find(row => row.id === asset.id)!
  const original = await readFile(persisted.localFilePath!)
  const changed = Buffer.from(original); changed[changed.length - 1] = changed[changed.length - 1]! ^ 1
  await writeFile(persisted.localFilePath!, changed)
  expect(await f.read(f.projectId, [{ kind: 'asset', id: asset.id }])).toEqual([expect.objectContaining({ state: 'unavailable', openable: false })])
  expect((await f.read(f.projectId, [{ kind: 'asset', id: asset.id }]))[0]).not.toHaveProperty('mediaUrl')
  const other = await f.projects.createProject({ operationId: 'other-card-project', title: 'Other', creationMode: 'mixed' }) as { projectId: string }
  await expect(f.read(other.projectId, [{ kind: 'asset', id: asset.id }])).rejects.toMatchObject({ code: 'creative_artifact_scope_invalid' })
  expect(f.forbidden).not.toHaveBeenCalled()
})

it('requires the exact selected placement and active persisted alias instead of substituting another placement', async () => {
  const f = await fixture(), { asset } = await f.prepare('cloud')
  const initial = await f.data.readStrict()
  await f.data.transact(data => ({ ...data, assetCache: { ...data.assetCache, items: data.assetCache.items.map(item => item.id === asset.id ? { ...item, librarySelection: { ...item.librarySelection!, placementId: 'different-placement' } } : item) } }))
  expect(await f.read(f.projectId, [{ kind: 'asset', id: asset.id }])).toEqual([expect.objectContaining({ state: 'unavailable', openable: false })])
  await f.data.transact(() => initial)
  expect(await f.read(f.projectId, [{ kind: 'asset', id: asset.id }])).toEqual([expect.objectContaining({ state: 'available' })])
  expect(f.forbidden).not.toHaveBeenCalled()
})
