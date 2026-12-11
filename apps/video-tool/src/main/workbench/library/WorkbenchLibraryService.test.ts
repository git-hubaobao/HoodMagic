import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'
import type { ObjectStorageConfig } from '@hoodmagic/video-core'
import type { GenerationArtifact } from '@hoodmagic/generation-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { WorkbenchLibraryService, type WorkbenchLibraryDependencies } from './WorkbenchLibraryService'
import sharp from 'sharp'
import { createWorkbenchContentHandler } from './WorkbenchContentProtocol'
import { LibraryThumbnailCache } from './LibraryThumbnailCache'
import { managedContentUrl } from './ManagedContentStore'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import { bundledVideoTranscoder } from '../../videos/videoPreviewProxy'
import { spawn } from 'node:child_process'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup() })
const local = { kind: 'local' as const }, target = { scope: local, folderId: null }
const deferred = <T>() => { let resolve!: (value: T) => void; const promise = new Promise<T>((yes) => { resolve = yes }); return { promise, resolve } }
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'hoodmagic-library-service-')); cleanups.push(() => rm(root, { recursive: true, force: true }))
  const profile = join(root, 'profile'), inputs = join(root, 'inputs'), exports = join(root, 'exports')
  await Promise.all([mkdir(profile), mkdir(inputs), mkdir(exports)])
  const db = new SqliteGenerationRepository(join(profile, 'generation.sqlite')); cleanups.push(() => db.close())
  const data = createDefaultVideoToolData()
  let controlledArtifacts: GenerationArtifact[] = []
  let failSync = false, writeGate: Promise<void> | undefined
  const port: WorkbenchStorePort = { async workbench(request) {
    if (request.type === 'putManagedContent') await writeGate
    if (request.type === 'syncSources' && failSync) { failSync = false; throw new Error('Injected catalog failure') }
    return db.workbench(request)
  } }
  const readData = vi.fn(async () => data)
  let connections: ObjectStorageConfig[] = []
  const chooseFiles = vi.fn(async () => ({ canceled: false, filePaths: [] as string[] }))
  const chooseExport = vi.fn(async () => ({ canceled: false, filePath: join(exports, 'original.txt') }))
  const confirm = vi.fn(async () => ({ response: 0, checkboxChecked: false }))
  const cloud: WorkbenchLibraryDependencies['cloud'] = { headObject: vi.fn(async () => ({ exists: false })), uploadFile: vi.fn(async () => { throw new Error('Unexpected upload') }) }
  const fetchImpl = vi.fn<typeof fetch>(async () => { throw new Error('Unexpected network access') })
  const sourceListeners = new Set<() => void>(), reportFailure = vi.fn()
  const createService = () => {
    const service = new WorkbenchLibraryService({ dataDirectory: profile, store: port, readData, listCloudConnections: async () => connections, listControlledArtifacts: async () => controlledArtifacts, getTextItem: async (id) => data.textLibraryItems?.find((item) => item.id === id), dialog: { showOpenDialog: chooseFiles, showSaveDialog: chooseExport, showMessageBox: confirm } as unknown as WorkbenchLibraryDependencies['dialog'], cloud, fetchImpl, watchSources: (listener) => { sourceListeners.add(listener); return () => { sourceListeners.delete(listener) } }, reportFailure })
    cleanups.push(() => service.dispose())
    return service
  }
  const service = createService()
  const settled = async (id: string) => { await vi.waitFor(async () => expect((await service.batches.get(id)).state).not.toBe('running'), { interval: 5, timeout: 5000 }); return service.batches.get(id) }
  return { root, profile, inputs, exports, db, service, createService, data, readData, chooseFiles, chooseExport, confirm, cloud, fetchImpl, reportFailure, sourceListeners, settled, setArtifacts(value: GenerationArtifact[]) { controlledArtifacts = value }, setConnections(value: ObjectStorageConfig[]) { connections = value }, failSyncOnce() { failSync = true }, setWriteGate(value: Promise<void> | undefined) { writeGate = value } }
}

describe('Main-owned workbench library composition', () => {
  it('classifies an immediately published asset through its canonical alias without cloud access or duplicate writes', async () => {
    const f = await fixture()
    await f.service.initialize()
    const url = 'hoodmagic-image://artifact/portrait-artifact'
    f.data.assetCache.items.push({ id: 'saved-portrait', name: 'Portrait', assetType: 'Image', status: 'Active', assetUrl: url, url, libraryKind: 'local', localFilePath: join(f.inputs, 'portrait.png'), mimeType: 'image/png' })
    f.data.assetCache.items.push({ id: 'other-asset', name: 'Other', assetType: 'Image', status: 'Active', assetUrl: 'hoodmagic-image://artifact/other', libraryKind: 'local', localFilePath: join(f.inputs, 'other.png'), mimeType: 'image/png' })
    f.setArtifacts([{ id: 'portrait-artifact', mediaKind: 'image', availability: 'available', locator: { kind: 'controlled_local', url }, metadata: { mimeType: 'image/png' }, createdAt: '2026-10-28T00:00:00Z' } as unknown as GenerationArtifact])
    await f.service.classifyAsset({ assetId: 'saved-portrait', category: 'portrait' })
    const source = { kind: 'legacy_asset' as const, assetId: 'saved-portrait' }
    const saved = await f.db.workbench({ type: 'findSource', input: { source } })
    expect(saved?.entry.categories).toEqual(['portrait'])
    const canonical = await f.db.workbench({ type: 'findSource', input: { source: { kind: 'generation_artifact', artifactId: 'portrait-artifact' } } })
    expect(canonical?.entry.id).toBe(saved?.entry.id)
    await f.service.classifyAsset({ assetId: 'saved-portrait', category: 'portrait' })
    expect((await f.db.workbench({ type: 'findSource', input: { source } }))?.entry.revision).toBe(saved?.entry.revision)
    expect((await f.db.workbench({ type: 'findSource', input: { source: { kind: 'legacy_asset', assetId: 'other-asset' } } }))?.entry.categories ?? []).toEqual([])
    expect(f.fetchImpl).not.toHaveBeenCalled(); expect(f.cloud.uploadFile).not.toHaveBeenCalled(); expect(f.cloud.headObject).not.toHaveBeenCalled()
  })
  it('rejects unknown or remote portrait classification and renderer authority fields', async () => {
    const f = await fixture()
    f.data.assetCache.items.push({ id: 'remote', name: 'Remote', assetType: 'Image', status: 'Active', assetUrl: 'asset://remote', libraryKind: 'virtual_human' })
    await expect(f.service.classifyAsset({ assetId: 'missing', category: 'portrait' })).rejects.toMatchObject({ code: 'local_content_missing' })
    await expect(f.service.classifyAsset({ assetId: 'remote', category: 'portrait' })).rejects.toMatchObject({ code: 'local_content_missing' })
    await expect(f.service.classifyAsset({ assetId: 'remote', category: 'portrait', localFilePath: 'C:/forged.png' } as never)).rejects.toMatchObject({ code: 'invalid_request' })
    expect(f.fetchImpl).not.toHaveBeenCalled(); expect(f.cloud.uploadFile).not.toHaveBeenCalled()
  })
  it('checks recorded local originals and serves a bounded thumbnail without downloading remote content', async () => {
    const f = await fixture(), path = join(f.inputs, 'recorded.png')
    await sharp({ create: { width: 900, height: 600, channels: 3, background: 'green' } }).png().toFile(path)
    f.data.assetCache.items.push({ id: 'local-image', name: 'Local', assetType: 'Image', status: 'Active', assetUrl: 'https://example.invalid/original.png', url: 'https://example.invalid/original.png', libraryKind: 'local', localFilePath: path, mimeType: 'image/png' })
    const page = await f.service.list({ scope: local })
    const entry = page.items[0]!.entry
    expect(entry.availability).toBe('available')
    expect(entry.thumbnailUrl).toMatch(/^hoodmagic-image:\/\/workbench\//u)
    expect(entry.previewState).toBe('ready')
    const response = await createWorkbenchContentHandler(f.service.managed)(new Request(entry.thumbnailUrl!))
    expect(response.status).toBe(200)
    const facts = await sharp(Buffer.from(await response.arrayBuffer())).metadata()
    expect(facts.width).toBeLessThanOrEqual(320)
    expect(facts.height).toBeLessThanOrEqual(240)
    const cacheImport = vi.spyOn(f.service.managed, 'importFile')
    const refreshed = await f.service.list({ scope: local })
    expect(refreshed.items[0]!.entry.thumbnailUrl).toBe(entry.thumbnailUrl)
    expect(cacheImport).not.toHaveBeenCalled()
    cacheImport.mockRestore()
    expect(JSON.stringify(entry)).not.toContain(path)
    const row = page.items[0]!
    const preview = await f.service.preview(row.entry.id, row.placement.id)
    expect(preview.mediaUrl).toMatch(/^hoodmagic-image:\/\/workbench\//u)
    expect(f.fetchImpl).not.toHaveBeenCalled()
    expect(f.cloud.headObject).not.toHaveBeenCalled()
  })
  it('separates a missing original from a readable original whose image cannot be decoded', async () => {
    const f = await fixture(), corrupt = join(f.inputs, 'corrupt.png')
    await writeFile(corrupt, 'not an image')
    for (const [id, path] of [['missing', join(f.inputs, 'absent.png')], ['corrupt', corrupt]]) {
      f.data.assetCache.items.push({ id: id!, name: id!, assetType: 'Image', status: 'Active', assetUrl: 'https://example.invalid/image.png', url: 'https://example.invalid/image.png', libraryKind: 'local', localFilePath: path!, mimeType: 'image/png' })
    }
    const page = await f.service.list({ scope: local })
    expect(page.items.find((row) => row.entry.title === 'missing')!.entry).toMatchObject({ availability: 'missing', previewState: 'missing' })
    expect(page.items.find((row) => row.entry.title === 'corrupt')!.entry).toMatchObject({ availability: 'available', previewState: 'failed' })
    const missing = page.items.find((row) => row.entry.title === 'missing')!, readable = page.items.find((row) => row.entry.title === 'corrupt')!
    expect(await f.service.preview(missing.entry.id, missing.placement.id)).toMatchObject({ entry: { availability: 'missing' }, warning: 'missing-content' })
    expect(await f.service.preview(readable.entry.id, readable.placement.id)).toMatchObject({ entry: { availability: 'available' }, warning: 'preview-unavailable' })
    const resolver = vi.spyOn(f.service.sources, 'resolveLocal').mockRejectedValueOnce(Object.assign(new Error('fixture access denied'), { code: 'EACCES' }))
    expect(await f.service.sources.inspectLocal(readable.entry)).toMatchObject({ availability: 'unknown', previewState: 'unreadable' })
    resolver.mockRestore()
    expect(f.fetchImpl).not.toHaveBeenCalled()
  })
  it('reuses the director-published thumbnail root without decoding the full original again', async () => {
    const f = await fixture(), path = join(f.inputs, 'director-thumbnail.png')
    await sharp({ create: { width: 160, height: 90, channels: 3, background: 'blue' } }).png().toFile(path)
    const imported = await f.service.managed.importFile(path), entry = await f.service.createText({ operationId: 'thumbnail-test-entry', title: 'Cache test', content: '', format: 'plain', folderId: null })
    const exportId = 'director-export-thumbnail'
    await f.db.workbench({ type: 'retainContentRoot', input: { ownerKind: 'scene', ownerId: `director-preview:${workbenchFingerprint(exportId)}`, referenceId: 'thumbnail', contentId: imported.content.id } })
    const cacheImport = vi.spyOn(f.service.managed, 'importFile')
    const thumbnail = await new LibraryThumbnailCache(f.service.managed, f.db).thumbnail({ ...entry, contentKind: 'video', source: { kind: 'director_export', exportId } }, join(f.inputs, 'not-decoded.mp4'))
    expect(thumbnail).toBe(managedContentUrl(imported.content.id))
    expect(cacheImport).not.toHaveBeenCalled()
  })
  it('limits original file inspection to the requested page rather than all catalog records', async () => {
    const f = await fixture(), path = join(f.inputs, 'page-image.png')
    await sharp({ create: { width: 20, height: 10, channels: 3, background: 'red' } }).png().toFile(path)
    for (let index = 0; index < 9; index += 1) f.data.assetCache.items.push({ id: `page-${index}`, name: `Page ${index}`, assetType: 'Image', status: 'Active', assetUrl: `https://example.invalid/${index}.png`, url: `https://example.invalid/${index}.png`, libraryKind: 'local', localFilePath: path, mimeType: 'image/png' })
    const inspect = vi.spyOn(f.service.sources, 'resolveLocal')
    const page = await f.service.list({ scope: local, limit: 3 })
    expect(page.total).toBe(9); expect(page.items).toHaveLength(3)
    expect(inspect).toHaveBeenCalledTimes(3)
    expect(f.fetchImpl).not.toHaveBeenCalled()
  })
  it('creates a controlled poster from a real local video without fetching or copying its full original', async () => {
    const f = await fixture(), path = join(f.inputs, 'video.mp4')
    await new Promise<void>((resolve, reject) => {
      const child = spawn(bundledVideoTranscoder(), ['-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=160x90:d=0.2', '-pix_fmt', 'yuv420p', '-n', path], { windowsHide: true, stdio: 'ignore', shell: false })
      child.once('error', reject); child.once('exit', (code) => code === 0 ? resolve() : reject(new Error('fixture video creation failed')))
    })
    f.data.assetCache.items.push({ id: 'video-poster', name: 'Video', assetType: 'Video', status: 'Active', assetUrl: 'https://example.invalid/video.mp4', url: 'https://example.invalid/video.mp4', libraryKind: 'local', localFilePath: path, mimeType: 'video/mp4' })
    const originalBytes = await readFile(path), page = await f.service.list({ scope: local })
    expect(page.items[0]!.entry).toMatchObject({ availability: 'available', previewState: 'ready', thumbnailUrl: expect.stringMatching(/^hoodmagic-image:\/\/workbench\//u) })
    const response = await createWorkbenchContentHandler(f.service.managed)(new Request(page.items[0]!.entry.thumbnailUrl!))
    expect(response.status).toBe(200)
    expect(await sharp(Buffer.from(await response.arrayBuffer())).metadata()).toMatchObject({ format: 'png' })
    expect(await readFile(path)).toEqual(originalBytes)
    expect(f.fetchImpl).not.toHaveBeenCalled(); expect(f.cloud.uploadFile).not.toHaveBeenCalled()
  })
  it('returns a real empty library and a bounded public status without provider credentials or local paths', async () => {
    const f = await fixture()
    f.setConnections([{ ...f.data.settings.objectStorage, connectionId: 'cloud-A', name: 'Cloud A', bucket: 'originals', accessKeySecret: 'fixture-private-value' }])
    const status = await f.service.status(), page = await f.service.list({ scope: local })
    expect(page).toMatchObject({ total: 0, items: [], searchScope: 'known-library' })
    expect(status.connections[0]).toEqual({ id: 'cloud-A', name: 'Cloud A', bucket: 'originals', enabled: false, archived: false })
    expect(JSON.stringify({ status, page })).not.toMatch(/fixture-private-value|filePath|accessKey|profile/)
    expect(f.fetchImpl).not.toHaveBeenCalled(); expect(f.cloud.uploadFile).not.toHaveBeenCalled()
  })
  it('does not replace a failed authoritative source read with a fabricated empty success', async () => {
    const f = await fixture(); f.readData.mockRejectedValueOnce(new Error('Source read failed'))
    await expect(f.service.list({ scope: local })).rejects.toThrow('Source read failed')
    expect((await f.service.list({ scope: local })).total).toBe(0)
    expect(f.data.assetCache.items).toEqual([])
  })
  it('accounts for every selected source after a partial import and replays the native operation without another picker', async () => {
    const f = await fixture()
    const paths = [join(f.inputs, 'first.txt'), join(f.inputs, 'invalid.txt'), join(f.inputs, 'last.md')]
    await writeFile(paths[0]!, '第一份原件'); await writeFile(paths[1]!, Buffer.from([0xff, 0xfe, 0xff])); await writeFile(paths[2]!, '# Last original')
    f.chooseFiles.mockResolvedValueOnce({ canceled: false, filePaths: paths })
    const request = { operationId: 'native-batch', target, source: { kind: 'native_picker' as const } }
    const accepted = await f.service.importNative(request)
    expect(accepted!.items).toHaveLength(3)
    const done = await f.settled(request.operationId)
    expect(done.items.map((item) => item.state)).toEqual(['succeeded', 'failed', 'succeeded'])
    expect((await f.service.list({ scope: local })).total).toBe(2)
    expect(await f.service.importNative(request)).toEqual(done)
    expect(f.chooseFiles).toHaveBeenCalledOnce()
    expect(JSON.stringify(done)).not.toContain(f.inputs)
    expect(await readFile(paths[0]!, 'utf8')).toBe('第一份原件')
  })
  it('cancels an empty native selection without creating a hidden import operation', async () => {
    const f = await fixture()
    f.chooseFiles.mockResolvedValueOnce({ canceled: true, filePaths: [] })
    expect(await f.service.importNative({ operationId: 'cancelled-selection', target, source: { kind: 'native_picker' } })).toBeUndefined()
    expect(await f.service.imports()).toEqual([])
  })
  it('rejects renderer-supplied path requests at the native-picker boundary', async () => {
    const f = await fixture()
    await expect(f.service.importNative({ operationId: 'forged-selection', target, source: { kind: 'authorized_paths', paths: ['C:/private/file.txt'] } } as never)).rejects.toMatchObject({ code: 'native_selection_required' })
    expect(f.chooseFiles).not.toHaveBeenCalled(); expect(f.cloud.uploadFile).not.toHaveBeenCalled()
  })
  it('rechecks a captured destination after the native dialog closes instead of importing into a removed folder', async () => {
    const f = await fixture()
    const folder = await f.service.mutate({ type: 'create_folder', operationId: 'create-destination', scope: local, parentId: null, name: 'Destination' })
    const chosen = deferred<{ canceled: boolean; filePaths: string[] }>(); f.chooseFiles.mockReturnValueOnce(chosen.promise)
    const filePath = join(f.inputs, 'original.txt'); await writeFile(filePath, 'Do not retarget me')
    const importing = f.service.importNative({ operationId: 'captured-destination', target: { scope: local, folderId: folder.folderId! }, source: { kind: 'native_picker' } })
    await vi.waitFor(() => expect(f.chooseFiles).toHaveBeenCalledOnce())
    const impact = await f.service.folderImpact(folder.folderId!)
    await f.service.mutate({ type: 'delete_folder', operationId: 'delete-destination', folderId: folder.folderId!, expectedRevision: impact.revision, mode: 'empty_only', confirmedPlacementCount: 0, expectedImpactFingerprint: impact.fingerprint })
    chosen.resolve({ canceled: false, filePaths: [filePath] })
    await expect(importing).rejects.toMatchObject({ code: 'folder_missing' })
    expect((await f.service.list({ scope: local })).total).toBe(0)
    expect(await readFile(filePath, 'utf8')).toBe('Do not retarget me')
  })
  it('keeps originals immutable through editing, copy, logical trash, restore, export and reconstruction', async () => {
    const f = await fixture()
    const old = await f.service.createText({ operationId: 'text-A', title: 'Original A', content: 'Original A\n原文 🌏', format: 'markdown', folderId: null })
    const edited = await f.service.createText({ operationId: 'text-B', title: 'Edited copy', content: 'Changed B', format: 'plain', folderId: null, copiedFromEntryId: old.id })
    expect(edited.id).not.toBe(old.id)
    let oldRow = (await f.service.list({ scope: local })).items.find((row) => row.entry.id === old.id)!
    expect(await f.service.copy(old.id, oldRow.placement.id)).toEqual({ kind: 'text', value: 'Original A\n原文 🌏' })
    await f.service.mutate({ operationId: 'trash-A', type: 'trash_placements', placementIds: [oldRow.placement.id], expectedRevisions: [oldRow.placement.revision] })
    expect((await f.service.list({ scope: local })).total).toBe(1)
    oldRow = (await f.service.list({ scope: local, trash: true })).items[0]!
    await expect(f.service.preview(old.id, oldRow.placement.id)).rejects.toMatchObject({ code: 'placement_missing' })
    await f.service.mutate({ operationId: 'restore-A', type: 'restore_placements', placementIds: [oldRow.placement.id], expectedRevisions: [oldRow.placement.revision] })
    expect(await f.service.exportOriginal(old.id, oldRow.placement.id)).toEqual({ cancelled: false })
    expect(await readFile(join(f.exports, 'original.txt'), 'utf8')).toBe('Original A\n原文 🌏')
    await f.service.dispose()
    const restarted = f.createService()
    expect((await restarted.list({ scope: local })).total).toBe(2)
    expect((await restarted.preview(old.id, oldRow.placement.id)).text).toBe('Original A\n原文 🌏')
    expect(f.fetchImpl).not.toHaveBeenCalled()
  })
  it('retries a catalog publication failure without losing the frozen text or duplicating a blob', async () => {
    const f = await fixture(); await f.service.initialize(); f.failSyncOnce()
    const request = { operationId: 'text-publication', title: 'Retained text', content: 'Keep this original', format: 'plain' as const, folderId: null }
    await expect(f.service.createText(request)).rejects.toThrow('catalog failure')
    expect(await readdir(join(f.profile, 'workbench', 'blobs'))).toHaveLength(1)
    const saved = await f.service.createText(request)
    expect((await f.service.createText(request)).id).toBe(saved.id)
    expect((await f.service.list({ scope: local })).total).toBe(1)
    expect(await readdir(join(f.profile, 'workbench', 'blobs'))).toHaveLength(1)
  })
  it('declines public-cloud consent before any original is selected, prepared or uploaded', async () => {
    const f = await fixture()
    f.setConnections([{ ...f.data.settings.objectStorage, connectionId: 'cloud-A', name: 'Public original storage', bucket: 'originals', enabled: true }])
    const result = await f.service.importNative({ operationId: 'cloud-declined', target: { scope: { kind: 'cloud', connectionId: 'cloud-A' }, folderId: null }, source: { kind: 'native_picker' } })
    expect(result).toBeUndefined(); expect(f.confirm).toHaveBeenCalledOnce(); expect(f.chooseFiles).not.toHaveBeenCalled(); expect(f.cloud.headObject).not.toHaveBeenCalled(); expect(f.cloud.uploadFile).not.toHaveBeenCalled()
    expect(await f.service.imports()).toEqual([])
  })
  it('waits for an admitted text write before disposal and detaches all source observers', async () => {
    const f = await fixture(); await f.service.initialize()
    const gate = deferred<void>(); f.setWriteGate(gate.promise)
    const writing = f.service.createText({ operationId: 'write-before-close', title: 'Writing', content: 'Durable before close', format: 'plain', folderId: null })
    await vi.waitFor(async () => expect((await f.db.workbench({ type: 'listOperations', input: { kinds: ['library_text'] } })).length).toBe(1))
    let closed = false
    const closing = f.service.dispose().then(() => { closed = true })
    await Promise.resolve(); expect(closed).toBe(false)
    gate.resolve(); await writing; await closing
    expect(f.sourceListeners.size).toBe(0)
    await expect(f.service.createText({ operationId: 'after-close', title: 'Rejected', content: 'Not admitted', format: 'plain', folderId: null })).rejects.toMatchObject({ code: 'runtime_closing' })
    expect((await f.db.workbench({ type: 'list', input: { scope: local } })).total).toBe(1)
  })
})
