import sharp from 'sharp'
import { MANNEQUIN_POSE_PRESETS } from './agentic/editor/presets/mannequinPosePresets'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DirectorRecovery, DirectorScene } from '../../../../shared/workbench/director'
import { SqliteGenerationRepository } from '../../../../main/features/generation/sqlite/SqliteGenerationRepository'
import { DirectorSceneService } from '../../../../main/workbench/director/DirectorSceneService'
import { DirectorDocumentController } from './DirectorDocumentController'
import { bindDirectorTarget, setDirectorPositionKey, upsertDirectorKeyframe } from './directorEditorActions'
import { evaluateDirectorCamera } from '../../../../shared/workbench/directorMath'

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (error: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'hoodmagic-director-document-')); cleanup.push(() => rm(root, { recursive: true, force: true }))
  const db = new SqliteGenerationRepository(join(root, 'generation.sqlite')); cleanup.push(() => db.close())
  const service = new DirectorSceneService(db, () => {}), scene = await service.create({ operationId: 'create-A', title: 'Scene A' })
  const api = {
    getDirectorScene: vi.fn(service.get.bind(service)), listDirectorRecoveries: vi.fn(service.recoveries.bind(service)),
    checkpointDirectorScene: vi.fn(service.checkpoint.bind(service)), saveDirectorScene: vi.fn(service.save.bind(service)),
    restoreDirectorRecovery: vi.fn(service.restoreRecovery.bind(service)), discardDirectorRecovery: vi.fn(service.discardRecovery.bind(service)),
    listDirectorVersions: vi.fn(service.versions.bind(service)), restoreDirectorVersion: vi.fn(service.restoreVersion.bind(service)),
  }
  let sequence = 0
  const make = (id = scene.id, timeout = 1000) => { const controller = new DirectorDocumentController(id, api, () => `document-${++sequence}`, -1, timeout); cleanup.push(() => controller.dispose().catch(() => {})); return controller }
  const controller = make(); await controller.initialize()
  return { db, service, scene, api, make, controller }
}
const title = (controller: DirectorDocumentController, value: string) => controller.edit((draft) => ({ ...draft, title: value }))

describe('director editor with real scene/recovery transactions', () => {
  it('saves a walk preset and texture map across SQLite key ordering without a second dirty edit', async () => {
    const f = await fixture()
    const scene = await f.service.create({ operationId: 'create-walk', title: 'Walk', editor: 'agentic' })
    const c = f.make(scene.id)
    await c.initialize()
    const controls = MANNEQUIN_POSE_PRESETS.find(pose => pose.id === 'walk')!.controls
    c.edit(content => {
      const actor = content.desk!.project.objects[0]!
      actor.characterRig = { rigType: 'mannequin', posePresetId: 'walk', controls }
      return content
    })
    await c.flush()
    c.edit(content => {
      content.desk!.project.assets.push({
        id: 'prop', kind: 'prop', sourceType: 'model', fileName: 'prop.fbx', url: 'data:application/octet-stream;base64,QQ==',
        textures: { 'z.png': 'data:image/png;base64,QQ==', 'a.png': 'data:image/png;base64,Qg==' },
      })
      return content
    })
    const saved = await c.flush()
    expect(saved.content.desk!.project.objects[0]!.characterRig!.controls).toEqual(controls)
    expect(saved.content.desk!.project.assets[0]!.textures?.['z.png']).toBe('data:image/png;base64,QQ==')
    c.edit(content => {
      const rig = content.desk!.project.objects[0]!.characterRig!
      rig.controls = Object.fromEntries(Object.entries(rig.controls).reverse())
      return content
    })
    expect(c.getSnapshot().dirty).toBe(false)
    expect(f.api.saveDirectorScene).toHaveBeenCalledTimes(2)
    expect(await f.service.recoveries(scene.id)).toEqual([])
    const reopened = f.make(scene.id)
    await reopened.initialize()
    expect(reopened.getSnapshot().draft).toEqual(saved.content)
  })
  it.each(['checkpoint', 'save'] as const)('rejects a changed %s reply and safely replays the write', async fault => {
    const f = await fixture()
    const mismatch = <T extends DirectorScene | DirectorRecovery>(result: T): T => ({
      ...result, content: { ...result.content, objects: [...result.content.objects].reverse() },
    })
    if (fault === 'checkpoint') f.api.checkpointDirectorScene.mockImplementationOnce(async request => mismatch(await f.service.checkpoint(request)))
    else f.api.saveDirectorScene.mockImplementationOnce(async request => mismatch(await f.service.save(request)))
    title(f.controller, 'Keep local changes')
    await expect(f.controller.flush()).rejects.toMatchObject({ code: 'director_save_acknowledgement_invalid' })
    expect(f.controller.getSnapshot()).toMatchObject({ dirty: true, draft: { title: 'Keep local changes' } })
    await f.controller.retryPendingAction()
    expect(f.controller.getSnapshot()).toMatchObject({ dirty: false, scene: { revision: 2 } })
  })
  it('serializes preview refreshes and preserves edits during the preview save', async () => {
    const f = await fixture(), gate = deferred<void>(), reached = deferred<void>()
    const dataUrl = 'data:image/png;base64,' + (await sharp({ create: { width: 8, height: 8, channels: 3, background: '#276754' } }).png().toBuffer()).toString('base64')
    const captured: string[] = []
    f.controller.preview = (content) => { captured.push(content.title); return { frame: 0, dataUrl } }
    f.api.saveDirectorScene.mockImplementationOnce(async (request) => { const saved = await f.service.save(request); reached.resolve(); await gate.promise; return saved })
    const first = f.controller.refreshPreview(), second = f.controller.refreshPreview()
    expect(first).toBe(second)
    await reached.promise
    title(f.controller, 'Newer scene while preview saves')
    gate.resolve(); await first
    expect(captured).toEqual(['Scene A', 'Newer scene while preview saves'])
    expect((await f.service.get(f.scene.id)).content.title).toBe('Newer scene while preview saves')
    expect(f.controller.getSnapshot().dirty).toBe(false)
    expect(f.api.saveDirectorScene).toHaveBeenCalledTimes(2)
  })
  it('retries the exact preview attachment after a lost acknowledgement', async () => {
    const f = await fixture()
    const dataUrl = 'data:image/png;base64,' + (await sharp({ create: { width: 8, height: 8, channels: 3, background: '#a56b35' } }).png().toBuffer()).toString('base64')
    f.controller.preview = () => ({ frame: 0, dataUrl })
    f.api.saveDirectorScene.mockImplementationOnce(async (request) => { await f.service.save(request); throw new Error('Lost preview response') })
    await expect(f.controller.refreshPreview()).rejects.toThrow('Lost preview')
    await f.controller.flush()
    expect(f.api.saveDirectorScene.mock.calls[0]![0]).toEqual(f.api.saveDirectorScene.mock.calls[1]![0])
    expect((await f.service.list({})).items.find((item) => item.id === f.scene.id)?.preview?.dataUrl).toBe(dataUrl)
  })
  it('persists object motion, bound camera and aspect keys through undo/redo and a new document owner', async () => {
    const f = await fixture(), objectId = f.scene.content.objects[2]!.id, cameraId = f.scene.content.cameras[0]!.id
    f.controller.edit((scene) => setDirectorPositionKey(scene, objectId, 0, [0, 0, 0]))
    f.controller.edit((scene) => setDirectorPositionKey(scene, objectId, 119, [4, 0, 0]))
    f.controller.edit((scene) => bindDirectorTarget(scene, cameraId, objectId, 0, [0, 0.9, 0]))
    f.controller.edit((scene) => upsertDirectorKeyframe(scene, cameraId, 119, { aspectRatio: 1 }))
    await f.controller.flush()
    const expected = f.controller.getSnapshot().draft!
    f.controller.undo(); await f.controller.flush()
    expect(f.controller.getSnapshot().draft!.cameras[0]!.keyframes.at(-1)!.aspectRatio).toBeUndefined()
    f.controller.redo(); await f.controller.flush()
    const reopened = f.make(); await reopened.initialize()
    expect(reopened.getSnapshot().draft).toEqual(expected)
    expect(evaluateDirectorCamera(expected.cameras[0]!, 59.5, expected).target).toEqual([2, 0.9, 0])
  })
  it('saves one user edit, retains undo/redo across autosave, and reopens its acknowledged revision', async () => {
    const f = await fixture(); title(f.controller, 'Edited A'); await f.controller.flush()
    expect(f.controller.getSnapshot()).toMatchObject({ dirty: false, canUndo: true, scene: { revision: 2, content: { title: 'Edited A' } } })
    f.controller.undo(); expect(f.controller.getSnapshot().draft!.title).toBe('Scene A'); await f.controller.flush()
    f.controller.redo(); await f.controller.flush()
    const reopened = f.make(); await reopened.initialize()
    expect(reopened.getSnapshot()).toMatchObject({ phase: 'ready', dirty: false, scene: { revision: 4, content: { title: 'Edited A' } } })
    expect(await f.service.recoveries(f.scene.id)).toEqual([])
  })
  it('does not reload over current edits or treat observer errors as failed persistence', async () => {
    const f = await fixture(); title(f.controller, 'Unsaved intent'); await f.controller.initialize()
    expect(f.api.getDirectorScene).toHaveBeenCalledOnce(); expect(f.controller.getSnapshot().draft!.title).toBe('Unsaved intent')
    f.controller.subscribe(() => { throw new Error('Broken presentation observer') })
    await f.controller.flush(); expect((await f.service.get(f.scene.id)).content.title).toBe('Unsaved intent')
  })
  it('rejects malformed edits before changing the draft or undo history', async () => {
    const f = await fixture(), before = f.controller.getSnapshot()
    expect(() => f.controller.edit((draft) => ({ ...draft, timeline: { ...draft.timeline, frameCount: 0 } }))).toThrow()
    expect(f.controller.getSnapshot()).toBe(before)
  })
  it('preserves an edit made while the older checkpoint is being acknowledged', async () => {
    const f = await fixture(), checkpoint = deferred<DirectorRecovery>(), reached = deferred<void>()
    f.api.checkpointDirectorScene.mockImplementationOnce(async (request) => { const saved = await f.service.checkpoint(request); reached.resolve(); await checkpoint.promise; return saved })
    title(f.controller, 'First snapshot'); const saving = f.controller.flush(); await reached.promise
    title(f.controller, 'Newer draft'); checkpoint.resolve({} as DirectorRecovery); await saving
    expect((await f.service.get(f.scene.id)).content.title).toBe('Newer draft')
    expect(f.controller.getSnapshot()).toMatchObject({ dirty: false, draft: { title: 'Newer draft' } })
    expect(f.api.saveDirectorScene).toHaveBeenCalledTimes(2)
  })
  it.each(['checkpoint', 'save'] as const)('replays a lost %s acknowledgement with the original operation identity, then saves newer edits', async (fault) => {
    const f = await fixture()
    if (fault === 'checkpoint') f.api.checkpointDirectorScene.mockImplementationOnce(async (request) => { await f.service.checkpoint(request); throw new Error('Lost checkpoint response') })
    else f.api.saveDirectorScene.mockImplementationOnce(async (request) => { await f.service.save(request); throw new Error('Lost scene response') })
    title(f.controller, 'Accepted old edit'); await expect(f.controller.flush()).rejects.toThrow('Lost')
    title(f.controller, 'New intent survives'); await f.controller.flush()
    const calls = fault === 'checkpoint' ? f.api.checkpointDirectorScene.mock.calls : f.api.saveDirectorScene.mock.calls
    expect(calls[0]![0]).toEqual(calls[1]![0]); expect((await f.service.get(f.scene.id)).content.title).toBe('New intent survives')
    expect(await f.service.recoveries(f.scene.id)).toEqual([])
  })
  it('preserves the latest local draft on revision conflict, offers both copies, and can keep the saved scene without destroying the recovery', async () => {
    const f = await fixture(); title(f.controller, 'Local unsaved edit')
    await f.service.save({ operationId: 'external-save', sceneId: f.scene.id, expectedRevision: 1, content: { ...f.scene.content, title: 'Other window edit' } })
    await expect(f.controller.prepareLeave()).rejects.toMatchObject({ code: 'director_revision_conflict' })
    title(f.controller, 'Last local edit'); await f.controller.reviewRecovery()
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'recovery', scene: { content: { title: 'Other window edit' } } })
    expect(f.controller.getSnapshot().recoveries.some((copy) => copy.content.title === 'Last local edit')).toBe(true)
    f.controller.openSaved(); title(f.controller, 'New edit from saved scene'); await f.controller.flush()
    expect((await f.service.get(f.scene.id)).content.title).toBe('New edit from saved scene')
    expect((await f.service.recoveries(f.scene.id)).some((copy) => copy.content.title === 'Last local edit')).toBe(true)
  })
  it('blocks leaving when both persistent destinations fail and retains the complete local draft', async () => {
    const f = await fixture(); title(f.controller, 'Only local intent')
    f.api.checkpointDirectorScene.mockRejectedValue(new Error('Disk unavailable'))
    f.api.saveDirectorScene.mockRejectedValue(new Error('Disk unavailable'))
    await expect(f.controller.prepareLeave()).rejects.toThrow('Disk unavailable')
    expect(f.controller.getSnapshot()).toMatchObject({ dirty: true, draft: { title: 'Only local intent' } })
    expect((await f.service.get(f.scene.id)).content.title).toBe('Scene A')
  })
  it('does not change the selected recovery decision after a lost acknowledgement; retries exactly once', async () => {
    const f = await fixture()
    const recovery = await f.service.checkpoint({ operationId: 'old-recovery', sceneId: f.scene.id, clientId: 'previous-editor', expectedRevision: 0, baseRevision: 1, content: { ...f.scene.content, title: 'Recovered work' } })
    const c = f.make(); await c.initialize()
    f.api.restoreDirectorRecovery.mockImplementationOnce(async (request) => { await f.service.restoreRecovery(request); throw new Error('Lost recovery response') })
    await expect(c.chooseRecovery(recovery.id, true)).rejects.toThrow('Lost')
    expect(() => c.openSaved()).toThrow('acknowledgement_pending')
    await expect(c.prepareLeave()).rejects.toThrow('acknowledgement_pending')
    await expect(c.chooseRecovery(recovery.id, false)).rejects.toThrow('acknowledgement_pending')
    await c.chooseRecovery(recovery.id, true)
    expect(f.api.restoreDirectorRecovery.mock.calls[0]![0]).toEqual(f.api.restoreDirectorRecovery.mock.calls[1]![0])
    expect(c.getSnapshot()).toMatchObject({ phase: 'ready', draft: { title: 'Recovered work' }, scene: { revision: 2 } })
  })
  it('prevents edits and undo from being overwritten by a late version-restore response', async () => {
    const f = await fixture(); title(f.controller, 'Second version'); await f.controller.flush()
    const gate = deferred<DirectorScene>(), reached = deferred<void>()
    f.api.restoreDirectorVersion.mockImplementationOnce(async (request) => { const scene = await f.service.restoreVersion(request); reached.resolve(); await gate.promise; return scene })
    const restoring = f.controller.restoreVersion(1); await reached.promise
    expect(() => title(f.controller, 'Must not be silently overwritten')).toThrow('acknowledgement_pending')
    expect(() => f.controller.undo()).toThrow('acknowledgement_pending')
    gate.resolve({} as DirectorScene); await restoring
    expect(f.controller.getSnapshot()).toMatchObject({ dirty: false, saving: false, draft: { title: 'Scene A' } })
  })
  it('bounds an unacknowledged save, leaves the exact request retryable, and preserves newer edits', async () => {
    const f = await fixture(), c = f.make(f.scene.id, 25); await c.initialize()
    const gate = deferred<void>()
    f.api.saveDirectorScene.mockImplementationOnce(async (request) => { const saved = await f.service.save(request); await gate.promise; return saved })
    title(c, 'Durable but unacknowledged'); await expect(c.flush()).rejects.toMatchObject({ code: 'director_acknowledgement_timeout' })
    gate.resolve(); title(c, 'New text'); await c.flush()
    expect(f.api.saveDirectorScene.mock.calls[0]![0]).toEqual(f.api.saveDirectorScene.mock.calls[1]![0])
    expect((await f.service.get(f.scene.id)).content.title).toBe('New text')
  })
  it('keeps two scene owners independent and permits leaving a failed initial read with no editable data', async () => {
    const f = await fixture(), b = await f.service.create({ operationId: 'create-B', title: 'Scene B' }), other = f.make(b.id)
    await other.initialize(); title(f.controller, 'Only A'); await f.controller.flush()
    expect(other.getSnapshot().draft!.title).toBe('Scene B'); expect((await f.service.get(b.id)).revision).toBe(1)
    const missing = f.make('missing-scene'); await expect(missing.initialize()).rejects.toMatchObject({ code: 'director_scene_unavailable' })
    await expect(missing.prepareLeave()).resolves.toBeUndefined()
  })
})
