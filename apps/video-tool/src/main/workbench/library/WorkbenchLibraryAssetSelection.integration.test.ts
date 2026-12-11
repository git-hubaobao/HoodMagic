import { mkdir, mkdtemp, readFile, unlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'
import sharp from 'sharp'
import { expect, it, vi } from 'vitest'
import { assetMetadataLine } from '../../../shared/assetMetadata'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { resolveAssetOriginal } from '../../assets/AssetOriginalResolver'
import { collapseEquivalentLocalAssets } from '../../localAssetDeduplication'
import { VideoToolDataStore } from '../../videoToolDataStore'
import { StoryboardMediaService } from '../storyboard/StoryboardMediaService'
import { WorkbenchLibraryService, type WorkbenchLibraryDependencies } from './WorkbenchLibraryService'
import type { WorkbenchSourceProjection } from '../WorkbenchStoreContracts'
import { createDirectorSceneContent } from '../../../shared/workbench/directorDefaults'
import { freezeDirectorRender } from '../director/DirectorSnapshots'

it('adopts exact local and registered cloud placements through Main without losing their origin to an existing local cache', async () => {
  const parent = resolve('../..', 'tmp', 'library-selection'); await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'adoption-')), file = join(directory, 'original.png')
  await sharp({ create: { width: 64, height: 48, channels: 3, background: '#176d55' } }).png().toFile(file)
  let data = createDefaultVideoToolData()
  const dataPath = join(directory, 'data.json'), dataStore = new VideoToolDataStore(dataPath)
  data = await dataStore.transact(() => data)
  const store = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
  const forbidden = vi.fn(async () => { throw Error('No real cloud API or dialog is allowed') })
  const library = new WorkbenchLibraryService({
    dataDirectory: directory, store, readData: () => dataStore.readStrict(), transactData: async update => { data = await dataStore.transact(update) },
    listCloudConnections: async () => [], listControlledArtifacts: async () => [], getTextItem: async () => undefined,
    dialog: { showOpenDialog: forbidden, showSaveDialog: forbidden, showMessageBox: forbidden } as unknown as WorkbenchLibraryDependencies['dialog'],
    cloud: { headObject: forbidden, uploadFile: forbidden }, fetchImpl: forbidden, downloadOriginal: forbidden,
  })
  try {
    await library.initialize()
    const imported = await library.managed.importFile(file)
    const projection: WorkbenchSourceProjection = {
      source: { kind: 'managed_file', fileId: imported.content.id }, title: 'Same original, two placements', contentKind: 'image', createdAt: imported.content.createdAt,
      metadata: { availability: 'available', mimeType: imported.content.mimeType, sizeBytes: imported.content.sizeBytes, width: 64, height: 48 },
      placements: [{ scope: { kind: 'local' } }, { scope: { kind: 'cloud', connectionId: 'registered-cloud' }, cloudObject: { connectionId: 'registered-cloud', vendor: 'oss', bucket: 'fixture', key: 'original.png', publicUrl: 'https://no-network.invalid/original.png', contentHash: imported.content.sha256 } }],
    }
    const [registered] = await store.workbench({ type: 'syncSources', input: { sources: [projection] } })
    const local = registered!.placements.find(item => item.scope.kind === 'local')!, cloud = registered!.placements.find(item => item.scope.kind === 'cloud')!
    const selection = (placementId: string) => ({ entryId: registered!.entry.id, placementId, expectedEntryRevision: registered!.entry.revision, expectedPlacementRevision: registered!.placements.find(item => item.id === placementId)!.revision })
    const localPage = await library.list({ scope: { kind: 'local' } }), cloudPage = await library.list({ scope: { kind: 'cloud', connectionId: 'registered-cloud' } })
    expect(localPage.items).toHaveLength(1); expect(cloudPage.items).toHaveLength(1)
    expect(cloudPage.items[0]!.entry.availability).toBe('remote')
    expect(data.assetCache.items).toHaveLength(0); expect(forbidden).not.toHaveBeenCalled()
    const localAsset = await library.prepareAsset(selection(local.id)), cloudAsset = await library.prepareAsset(selection(cloud.id))
    expect(cloudAsset.id).not.toBe(localAsset.id)
    expect(cloudAsset.librarySelection).toEqual({ entryId: registered!.entry.id, placementId: cloud.id, origin: 'cloud', connectionId: 'registered-cloud' })
    expect(assetMetadataLine(localAsset, 'zh')).toBe('图片·本地·png'); expect(assetMetadataLine(cloudAsset, 'zh')).toBe('图片·云端·png')
    expect(JSON.stringify([localAsset, cloudAsset])).not.toContain(directory.replaceAll('\\', '\\\\'))
    expect(data.assetCache.items).toHaveLength(2)
    const reopened = await new VideoToolDataStore(dataPath).readStrict()
    expect(reopened.assetCache.items.find(asset => asset.id === cloudAsset.id)?.librarySelection).toEqual(cloudAsset.librarySelection)
    expect(assetMetadataLine(reopened.assetCache.items.find(asset => asset.id === cloudAsset.id)!, 'zh')).toBe('图片·云端·png')
    expect(reopened.assetCache.items.find(asset => asset.id === cloudAsset.id)?.videoInputMediaFacts).toMatchObject({ width: 64, height: 48, mimeType: 'image/png' })
    expect(collapseEquivalentLocalAssets(data.assetCache.items, join(directory, 'local-assets'))).toHaveLength(2)
    for (const asset of data.assetCache.items) {
      const original = await resolveAssetOriginal(asset, { managed: library.managed })
      expect(await readFile(original.filePath)).toEqual(await readFile(file))
    }
    expect((await library.prepareAsset(selection(cloud.id))).id).toBe(cloudAsset.id)
    expect(data.assetCache.items).toHaveLength(2)
    await expect(library.prepareAsset({ ...selection(cloud.id), expectedEntryRevision: registered!.entry.revision + 1 })).rejects.toMatchObject({ code: 'library_selection_changed' })
    await expect(library.prepareAsset({ ...selection(cloud.id), placementId: 'unregistered-remote-url' })).rejects.toMatchObject({ code: 'library_selection_changed' })
    await library.sources.sync(true)
    expect((await library.list({ scope: { kind: 'local' } })).items).toHaveLength(1)
    const document = await store.workbench({ type: 'createStoryboardBook', input: { commandId: 'cloud-selection-book', title: 'Isolated source acceptance' } })
    const cell = document.cells.find(value => document.columns.find(column => column.columnId === value.columnId)?.kind === 'image')!
    const target = { bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId }
    const media = new StoryboardMediaService(store, library, () => {})
    await media.attachLibrary({ commandId: 'cloud-body', target, expectedValueRevision: cell.valueRevision, role: 'reference_image', ...selection(cloud.id) })
    const afterBody = await store.workbench({ type: 'getStoryboardCell', input: { target } })
    await media.attachDraftLibrary({ commandId: 'cloud-draft', target, expectedDraftRevision: afterBody.draftRevision, ...selection(cloud.id) })
    const adopted = await store.workbench({ type: 'getStoryboardCell', input: { target } })
    expect(adopted.value).toEqual(afterBody.value)
    expect(adopted.draft.references?.[0]?.source).toMatchObject({ kind: 'library', entryId: registered!.entry.id, placementId: cloud.id, mediaKind: 'image' })
    expect((await media.previews(target))[0]?.source.availability).toBe('available')
    const cacheBeforeRace = structuredClone(data.assetCache.items)
    const replacement: WorkbenchSourceProjection = { ...projection, placements: projection.placements.map(item => item.scope.kind === 'cloud' ? { ...item, cloudObject: { ...item.cloudObject!, key: 'replacement.png', publicUrl: 'https://no-network.invalid/replacement.png', contentHash: 'b'.repeat(64) } } : item) }
    const importFile = library.managed.importFile.bind(library.managed)
    for (const kind of ['prepare', 'body', 'draft'] as const) {
      await store.workbench({ type: 'syncSources', input: { sources: [projection] } })
      const current = await library.sources.requireEntry(registered!.entry.id)
      const captured = { ...selection(cloud.id), expectedPlacementRevision: current.placements.find(item => item.id === cloud.id)!.revision }
      vi.spyOn(library.managed, 'importFile').mockImplementationOnce(async (...args) => {
        const result = await importFile(...args)
        await store.workbench({ type: 'syncSources', input: { sources: [replacement] } })
        return result
      })
      const pending = kind === 'prepare' ? library.prepareAsset(captured) : kind === 'body' ? media.attachLibrary({ commandId: 'raced-cloud-body', target, expectedValueRevision: adopted.valueRevision, role: 'reference_image', ...captured }) : media.attachDraftLibrary({ commandId: 'raced-cloud-draft', target, expectedDraftRevision: adopted.draftRevision, ...captured })
      await expect(pending).rejects.toMatchObject({ code: kind === 'prepare' ? 'library_selection_changed' : 'storyboard_selection_changed' })
      const after = await library.sources.requireEntry(registered!.entry.id)
      expect(after.entry.revision).toBe(current.entry.revision)
      expect(after.placements.find(item => item.id === cloud.id)?.revision).toBe(captured.expectedPlacementRevision + 1)
      expect(data.assetCache.items).toEqual(cacheBeforeRace)
      expect(await store.workbench({ type: 'getStoryboardCell', input: { target } })).toEqual(adopted)
    }
    const changed = await library.sources.requireEntry(registered!.entry.id)
    expect(changed.entry.revision).toBe(registered!.entry.revision)
    expect(changed.placements.find(item => item.id === cloud.id)!.revision).toBeGreaterThan(cloud.revision)
    expect(changed.entry.mimeType).toBe(registered!.entry.mimeType)
    expect(changed.entry.sizeBytes).toBe(registered!.entry.sizeBytes)
    await expect(library.prepareAsset(selection(cloud.id))).rejects.toMatchObject({ code: 'library_selection_changed' })
    await expect(media.attachLibrary({ commandId: 'stale-cloud-body', target, expectedValueRevision: adopted.valueRevision, role: 'reference_image', ...selection(cloud.id) })).rejects.toMatchObject({ code: 'storyboard_selection_changed' })
    await expect(media.attachDraftLibrary({ commandId: 'stale-cloud-draft', target, expectedDraftRevision: adopted.draftRevision, ...selection(cloud.id) })).rejects.toMatchObject({ code: 'storyboard_selection_changed' })
    const { expectedPlacementRevision: _captured, ...legacyCloud } = selection(cloud.id)
    await expect(media.attachDraftLibrary({ commandId: 'uncaptured-cloud', target, expectedDraftRevision: adopted.draftRevision, ...legacyCloud })).rejects.toMatchObject({ code: 'storyboard_selection_changed' })
    await expect(library.prepareAsset(legacyCloud as never)).rejects.toMatchObject({ code: 'invalid_library_selection' })
    await expect(library.prepareAsset({ ...selection(local.id), expectedPlacementRevision: -1 })).rejects.toMatchObject({ code: 'invalid_library_selection' })
    await expect(library.prepareAsset({ ...selection(local.id), filePath: file } as never)).rejects.toMatchObject({ code: 'invalid_library_selection' })
    expect(data.assetCache.items).toEqual(cacheBeforeRace)
    expect(await store.workbench({ type: 'getStoryboardCell', input: { target } })).toEqual(adopted)
    const { expectedPlacementRevision: _localCaptured, ...legacyLocal } = selection(local.id)
    await media.attachDraftLibrary({ commandId: 'legacy-local-still-readable', target, expectedDraftRevision: adopted.draftRevision, ...legacyLocal })
    expect((await store.workbench({ type: 'getStoryboardCell', input: { target } })).value).toEqual(adopted.value)
    let entity = 0
    const sceneContent = createDirectorSceneContent('Keep frozen director identity', () => `entity-${++entity}`)
    const scene = await store.workbench({ type: 'createDirectorScene', input: { operationId: 'director-scene', sceneId: 'director-scene', content: sceneContent } })
    const snapshot = freezeDirectorRender(scene, { operationId: 'director-export', sceneId: scene.id, expectedRevision: scene.revision, shotId: sceneContent.activeShotId, spec: { resolution: '720p', aspect: '16:9', fps: 24 }, kind: 'image', imageFrame: 0 })
    const directorFile = join(directory, 'director-original.png')
    await sharp({ create: { width: snapshot.width, height: snapshot.height, channels: 3, background: '#617a95' } }).png().toFile(directorFile)
    const directorContent = await library.managed.importFile(directorFile)
    const directorEntry = await store.workbench({ type: 'publishDirectorOutput', input: { exportId: 'director-export', contentId: directorContent.content.id, snapshot } })
    const directorStored = await library.sources.requireEntry(directorEntry.id), directorPlacement = directorStored.placements[0]!
    const directorAsset = await library.prepareAsset({ entryId: directorEntry.id, placementId: directorPlacement.id, expectedEntryRevision: directorEntry.revision, expectedPlacementRevision: directorPlacement.revision })
    expect(directorAsset.directorExportId).toBe('director-export')
    expect(assetMetadataLine(directorAsset, 'zh')).toBe('图片·导演台·png')
    expect((await new VideoToolDataStore(dataPath).readStrict()).assetCache.items.find(item => item.id === directorAsset.id)?.directorExportId).toBe('director-export')
    expect(forbidden).not.toHaveBeenCalled()
  } finally { await library.dispose(); await store.close() }
}, 30_000)

it('rejects a same-MIME/size cloud replacement while an exact original download is pending', async () => {
  const parent = resolve('../..', 'tmp', 'library-selection'); await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'download-race-')), file = join(directory, 'original.png')
  const bytes = await sharp({ create: { width: 48, height: 32, channels: 3, background: '#176d55' } }).png({ compressionLevel: 0 }).toBuffer()
  const replacementBytes = await sharp({ create: { width: 48, height: 32, channels: 3, background: '#a54b37' } }).png({ compressionLevel: 0 }).toBuffer()
  expect(replacementBytes.byteLength).toBe(bytes.byteLength)
  await writeFile(file, bytes)
  const data = createDefaultVideoToolData(), store = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
  const forbidden = vi.fn(async () => { throw Error('No external supplier, cloud write or dialog is allowed') })
  let enter!: () => void, release!: () => void
  const entered = new Promise<void>(resolve => { enter = resolve }), gate = new Promise<void>(resolve => { release = resolve })
  const downloadOriginal = vi.fn(async (url: string) => { enter(); await gate; return { bytes, finalUrl: url } })
  const library = new WorkbenchLibraryService({ dataDirectory: directory, store, readData: async () => data, transactData: async update => { Object.assign(data, update(data)) }, listCloudConnections: async () => [], listControlledArtifacts: async () => [], getTextItem: async () => undefined, dialog: { showOpenDialog: forbidden, showSaveDialog: forbidden, showMessageBox: forbidden } as unknown as WorkbenchLibraryDependencies['dialog'], cloud: { headObject: forbidden, uploadFile: forbidden }, fetchImpl: forbidden, downloadOriginal })
  try {
    await library.initialize()
    const imported = await library.managed.importFile(file)
    const projection: WorkbenchSourceProjection = { source: { kind: 'managed_file', fileId: imported.content.id }, title: 'Stable row metadata', contentKind: 'image', createdAt: imported.content.createdAt, metadata: { availability: 'remote', mimeType: imported.content.mimeType, sizeBytes: imported.content.sizeBytes }, placements: [{ scope: { kind: 'cloud', connectionId: 'registered-cloud' }, cloudObject: { connectionId: 'registered-cloud', vendor: 'oss', bucket: 'fixture', key: 'original.png', publicUrl: 'https://no-network.invalid/original.png', contentHash: imported.content.sha256 } }] }
    const [registered] = await store.workbench({ type: 'syncSources', input: { sources: [projection] } })
    const placement = registered!.placements[0]!
    await unlink((await library.managed.resolve(imported.content.id)).filePath)
    const result = library.prepareAsset({ entryId: registered!.entry.id, placementId: placement.id, expectedEntryRevision: registered!.entry.revision, expectedPlacementRevision: placement.revision }).then(value => ({ value }), error => ({ error }))
    await entered
    const { createHash } = await import('node:crypto')
    const replacement = { ...projection, placements: [{ ...projection.placements[0]!, cloudObject: { ...projection.placements[0]!.cloudObject!, key: 'replacement.png', publicUrl: 'https://no-network.invalid/replacement.png', contentHash: createHash('sha256').update(replacementBytes).digest('hex') } }] }
    const [changed] = await store.workbench({ type: 'syncSources', input: { sources: [replacement] } })
    expect(changed!.entry.revision).toBe(registered!.entry.revision)
    expect(changed!.entry.mimeType).toBe(registered!.entry.mimeType); expect(changed!.entry.sizeBytes).toBe(registered!.entry.sizeBytes)
    expect(changed!.placements[0]!.revision).toBe(placement.revision + 1)
    release()
    expect(await result).toMatchObject({ error: { code: expect.stringMatching(/^(library_selection_changed|preview_identity_changed)$/u) } })
    expect(data.assetCache.items).toEqual([])
    expect(downloadOriginal).toHaveBeenCalledTimes(1); expect(forbidden).not.toHaveBeenCalled()
  } finally { release(); await library.dispose(); await store.close() }
}, 30_000)
