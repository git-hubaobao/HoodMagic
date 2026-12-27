import { mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DirectorExport, DirectorExportRequest } from '../../../shared/workbench/director'
import { createDirectorSceneContent } from '../../../shared/workbench/directorDefaults'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { ManagedContentStore } from '../library/ManagedContentStore'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { DirectorExportCoordinator, directorExportOperationId, type DirectorExportDependencies, type DirectorExportIntent } from './DirectorExportCoordinator'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import { freezeDirectorRender } from './DirectorSnapshots'
import { nativeDirectorExportSchema, nativeDirectorSnapshotSchema } from '../../creative/tools/NativeToolResultSchemas'
import { validateNativeDomainSchema } from '../../creative/tools/CreativeDomainToolContract'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const action of cleanup.splice(0).reverse()) await action() })
const running = ['queued', 'rendering', 'encoding', 'verifying', 'publishing']
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'hoodmagic-director-jobs-')); cleanup.push(() => rm(root, { recursive: true, force: true }))
  const databasePath = join(root, 'generation.sqlite'), db = new SqliteGenerationRepository(databasePath); cleanup.push(() => db.close())
  let lostPublicationReply = false, failBeforePublication = false
  const store: WorkbenchStorePort = { async workbench(request) {
    if (request.type === 'publishDirectorOutput' && failBeforePublication) { failBeforePublication = false; throw new Error('Injected publication refusal') }
    const value = await db.workbench(request)
    if (request.type === 'publishDirectorOutput' && lostPublicationReply) { lostPublicationReply = false; throw new Error('Injected acknowledgement loss after commit') }
    return value
  } }
  const managed = new ManagedContentStore(root, store)
  let sequence = 0
  const content = createDirectorSceneContent('Frozen source', () => `scene-part-${++sequence}`)
  const scene = await db.workbench({ type: 'createDirectorScene', input: { sceneId: 'scene-A', operationId: 'scene-create', content } })
  const request: DirectorExportRequest = { operationId: 'export-A', sceneId: scene.id, expectedRevision: scene.revision, shotId: content.activeShotId, spec: { resolution: '720p', aspect: '16:9', fps: 24 }, kind: 'image', imageFrame: 0 }
  const render = vi.fn<DirectorExportDependencies['render']>(async (snapshot, directory, signal, progress) => {
    signal.throwIfAborted()
    await progress({ state: 'rendering', completedFrames: 1 })
    const originalPath = join(directory, 'original.png'), thumbnailPath = join(directory, 'thumbnail.png')
    await sharp({ create: { width: snapshot.width, height: snapshot.height, channels: 3, background: '#436587' } }).png().toFile(originalPath)
    await sharp(originalPath).resize({ width: 400, height: 400, fit: 'inside' }).png().toFile(thumbnailPath)
    await progress({ state: 'verifying', completedFrames: 1 })
    return { originalPath, thumbnailPath }
  })
  const changed = vi.fn(), libraryChanged = vi.fn(), reportFailure = vi.fn(), verifyTextures = vi.fn(async () => {})
  const dependencies = { dataDirectory: root, store, managed, render, changed, libraryChanged, reportFailure, verifyTextures }
  const make = () => { const service = new DirectorExportCoordinator(dependencies); cleanup.push(() => service.dispose()); return service }
  const service = make()
  const settled = async (id: string, instance = service): Promise<DirectorExport> => { let value!: DirectorExport; await vi.waitFor(async () => { value = await instance.get(id); expect(running).not.toContain(value.state) }, { timeout: 5000, interval: 10 }); validateNativeDomainSchema(nativeDirectorExportSchema,value);validateNativeDomainSchema(nativeDirectorSnapshotSchema,await instance.snapshot(id));return value }
  const block = () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const next = render.getMockImplementation()!
    render.mockImplementationOnce(async (...args) => { await Promise.race([gate, new Promise<never>((_resolve, reject) => args[2].addEventListener('abort', () => reject(new Error('Cancelled while rendering')), { once: true }))]); return next(...args) })
    return release
  }
  return { root, databasePath, db, store, managed, content, scene, request, render, changed, libraryChanged, reportFailure, verifyTextures, service, make, settled, block, dropPublicationReply: () => { lostPublicationReply = true }, failPublication: () => { failBeforePublication = true } }
}

describe('durable director export queue, receipts and recovery', () => {
  it('publishes the verified original, thumbnail and frozen provenance while preserving the actual source scene', async () => {
    const f = await fixture(), accepted = await f.service.start(f.request), done = await f.settled(accepted.id)
    expect(done).toMatchObject({ state: 'completed', kind: 'image', width: 1280, height: 720, sceneId: f.scene.id, sceneRevision: 1, completedFrames: 1 })
    expect(done.entryId).toBeTruthy(); expect(done.thumbnailUrl).toMatch(/^hoodmagic-(workbench|image):/)
    const output = await f.db.workbench({ type: 'getDirectorOutput', input: { exportId: done.id } })
    expect(output!.snapshot.scene).toEqual(f.content)
    expect((await f.db.workbench({ type: 'getEntry', input: { entryId: done.entryId! } }))!.entry.source).toEqual({ kind: 'director_export', exportId: done.id })
    expect(await f.service.start(f.request)).toEqual(done); expect(f.render).toHaveBeenCalledOnce()
    expect((await f.db.canonicalUsage({ type: 'summary', input: { timezone: 'UTC' } })).totalAttempts).toBe(0)
    expect(f.libraryChanged).toHaveBeenCalledOnce()
    await vi.waitFor(async () => expect(await readdir(join(f.root, 'workbench/director/staging'))).toEqual([]))
  })
  it('rejects operation identity reuse and a stale scene revision before queuing a render', async () => {
    const f = await fixture(), first = await f.service.start(f.request); await f.settled(first.id)
    await expect(f.service.start({ ...f.request, imageFrame: 1 })).rejects.toMatchObject({ code: 'director_operation_conflict' })
    await expect(f.service.start({ ...f.request, operationId: 'new', expectedRevision: 0 })).rejects.toMatchObject({ code: 'director_revision_conflict' })
    expect(f.render).toHaveBeenCalledOnce()
  })
  it('freezes all camera and object values before later scene edits, not when rendering reaches the queue head', async () => {
    const f = await fixture(), release = f.block()
    const first = await f.service.start(f.request)
    await vi.waitFor(() => expect(f.render).toHaveBeenCalledOnce())
    const second = await f.service.start({ ...f.request, operationId: 'queued-B' })
    await f.db.workbench({ type: 'saveDirectorScene', input: { operationId: 'later-save', sceneId: f.scene.id, expectedRevision: 1, content: { ...f.content, title: 'Later scene', objects: f.content.objects.filter(item => item.locked) } } })
    release(); await f.settled(first.id); await f.settled(second.id)
    expect(f.render.mock.calls[1]![0].scene).toEqual(f.content)
    expect((await f.service.snapshot(second.id)).scene.title).toBe('Frozen source')
  })
  it('keeps identical bytes from separate exports as separately reopenable source identities', async () => {
    const f = await fixture(), first = await f.service.start(f.request), a = await f.settled(first.id)
    const second = await f.service.start({ ...f.request, operationId: 'export-B' }), b = await f.settled(second.id)
    expect(a.contentId).toBe(b.contentId); expect(a.entryId).not.toBe(b.entryId)
    expect((await f.db.workbench({ type: 'list', input: { scope: { kind: 'local' } } })).total).toBe(2)
    expect((await f.db.workbench({ type: 'getDirectorOutput', input: { exportId: b.id } }))!.exportId).toBe(b.id)
  })
  it('cancels the queued job without starting it or affecting the running job', async () => {
    const f = await fixture(), release = f.block(), first = await f.service.start(f.request)
    await vi.waitFor(() => expect(f.render).toHaveBeenCalledOnce())
    const second = await f.service.start({ ...f.request, operationId: 'export-B' })
    expect((await f.service.cancel(second.id)).state).toBe('cancelled')
    release(); expect((await f.settled(first.id)).state).toBe('completed')
    expect(f.render).toHaveBeenCalledOnce()
  })
  it('waits for an active renderer cancellation and cleans only its own stage', async () => {
    const f = await fixture(); f.block(); const first = await f.service.start(f.request)
    await vi.waitFor(() => expect(f.render).toHaveBeenCalledOnce())
    const done = await f.service.cancel(first.id)
    expect(done.state).toBe('cancelled'); expect(done.entryId).toBeUndefined()
    expect(await readdir(join(f.root, 'workbench/director/staging'))).toEqual([])
    expect(await f.db.workbench({ type: 'getDirectorOutput', input: { exportId: first.id } })).toBeUndefined()
  })
  it('retries a failed export from the old frozen scene under one new operation ID, without overwriting the changed scene', async () => {
    const f = await fixture(); f.render.mockRejectedValueOnce(new Error('Injected renderer failure'))
    const first = await f.service.start(f.request); expect((await f.settled(first.id)).state).toBe('failed')
    await f.db.workbench({ type: 'saveDirectorScene', input: { operationId: 'later', sceneId: f.scene.id, expectedRevision: 1, content: { ...f.content, title: 'Do not overwrite' } } })
    const retry = { exportId: first.id, operationId: 'retry-A' }, next = await f.service.retry(retry), done = await f.settled(next.id)
    expect(done.state).toBe('completed'); expect(done.sceneRevision).toBe(1); expect(next.id).not.toBe(first.id)
    expect(await f.service.retry(retry)).toEqual(done); expect(f.render).toHaveBeenCalledTimes(2)
    expect((await f.db.workbench({ type: 'getDirectorScene', input: { sceneId: f.scene.id } }))!.content.title).toBe('Do not overwrite')
  })
  it('replays a lost publication acknowledgement without encoding again or duplicating the library source', async () => {
    const f = await fixture(); f.dropPublicationReply()
    const first = await f.service.start(f.request), done = await f.settled(first.id)
    expect(done.state).toBe('completed'); expect(f.render).toHaveBeenCalledOnce()
    expect((await f.db.workbench({ type: 'list', input: { scope: { kind: 'local' } } })).total).toBe(1)
    expect(f.reportFailure).not.toHaveBeenCalledWith('director_publication_acknowledgement_pending')
  })
  it('retains verified originals after a publication failure and retries publication without re-rendering', async () => {
    const f = await fixture(); f.failPublication()
    const first = await f.service.start(f.request); expect((await f.settled(first.id)).state).toBe('failed')
    const operation = await f.db.workbench({ type: 'getOperation', input: { id: first.id } }), originals = (operation!.privateData as DirectorExportIntent).originals!
    expect(originals.contentId).toBeTruthy(); expect(await f.managed.resolve(originals.contentId)).toBeTruthy()
    const retry = await f.service.retry({ operationId: 'publication-retry', exportId: first.id })
    expect((await f.settled(retry.id)).state).toBe('completed'); expect(f.render).toHaveBeenCalledOnce()
  })
  it('marks active and queued work interrupted on shutdown and never silently restarts it', async () => {
    const f = await fixture(); f.block(); const first = await f.service.start(f.request)
    await vi.waitFor(() => expect(f.render).toHaveBeenCalledOnce())
    const second = await f.service.start({ ...f.request, operationId: 'queued' })
    await f.service.dispose()
    const fresh = f.make(); await fresh.initialize()
    expect((await fresh.get(first.id)).state).toBe('interrupted'); expect((await fresh.get(second.id)).state).toBe('interrupted')
    expect(f.render).toHaveBeenCalledOnce()
    const retry = await fresh.retry({ operationId: 'after-restart', exportId: first.id })
    expect((await f.settled(retry.id, fresh)).state).toBe('completed'); expect(f.render).toHaveBeenCalledTimes(2)
  })
  it('recovers a revision-one accepted job after a simulated crash without allocating a renderer', async () => {
    const f = await fixture(), snapshot = freezeDirectorRender(f.scene, f.request), id = directorExportOperationId(f.request.operationId), now = new Date().toISOString()
    const intent: DirectorExportIntent = { version: 1, request: f.request, snapshot }
    const value: DirectorExport = { id, sceneId: f.scene.id, sceneRevision: 1, sceneHash: snapshot.sceneHash, title: snapshot.scene.title, shotId: snapshot.shotId, cameraId: snapshot.cameraId, kind: 'image', state: 'queued', revision: 1, createdAt: now, updatedAt: now, width: snapshot.width, height: snapshot.height, fps: snapshot.spec.fps, frameCount: 1, completedFrames: 0, firstFrame: 0, lastFrame: 119, durationSeconds: 0 }
    await f.db.workbench({ type: 'beginOperation', input: { id, kind: 'director_render', fingerprint: workbenchFingerprint({ request: f.request, snapshot, retryOf: null }), state: 'queued', privateData: intent, publicResult: value } })
    await f.service.initialize(); expect((await f.service.get(id)).state).toBe('interrupted'); expect(f.render).not.toHaveBeenCalled()
    expect((await f.service.start(f.request)).state).toBe('interrupted'); expect(f.render).not.toHaveBeenCalled()
  })
  it('refuses to render when a frozen texture is unavailable and does not create a fake successful record', async () => {
    const f = await fixture(); f.verifyTextures.mockRejectedValueOnce(new Error('Missing original'))
    await expect(f.service.start(f.request)).rejects.toThrow('Missing original')
    expect(f.render).not.toHaveBeenCalled(); expect(await f.service.list()).toEqual([])
  })
  it('does not expose staging paths, request payloads or raw exception messages in public job replies', async () => {
    const f = await fixture(); f.render.mockRejectedValueOnce(new Error(`Private disk path ${f.root}`))
    const accepted = await f.service.start(f.request), done = await f.settled(accepted.id)
    expect(JSON.stringify(done)).not.toContain(f.root); expect(done.errorCode).toBe('director_export_failed')
    expect(Object.keys(done)).not.toContain('snapshot'); expect(Object.keys(done)).not.toContain('privateData')
  })
  it('rejects a renderer that substitutes another directory and does not delete that directory', async () => {
    const f = await fixture(), protectedDirectory = join(f.root, 'protected'); await mkdir(protectedDirectory)
    const protectedPath = join(protectedDirectory, 'original.png'); await sharp({ create: { width: 16, height: 16, channels: 3, background: '#000' } }).png().toFile(protectedPath)
    f.render.mockResolvedValueOnce({ originalPath: protectedPath, thumbnailPath: protectedPath })
    const first = await f.service.start(f.request); expect((await f.settled(first.id)).errorCode).toBe('director_stage_invalid')
    expect((await readFile(protectedPath)).length).toBeGreaterThan(0)
  })
})
