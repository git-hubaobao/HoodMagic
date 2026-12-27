import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import sharp from 'sharp'
import { afterEach, expect, it, vi } from 'vitest'
import { createDirectorObject, createDirectorSceneContent } from '../../../shared/workbench/directorDefaults'
import type { CreativeArchiveLibrary } from '../../creative/CreativeArchiveModel'
import { generationStoragePaths } from '../../features/generation/sqlite/GenerationStoragePaths'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { DirectorExportCoordinator } from '../../workbench/director/DirectorExportCoordinator'
import { DirectorSceneService } from '../../workbench/director/DirectorSceneService'
import { directorRetentionOwner } from '../../workbench/director/SqliteDirectorScenes'
import { ManagedContentStore } from '../../workbench/library/ManagedContentStore'
import { collectProjectFileDirectors, privateDirectorSignature, remapProjectFileDirectors, restoreProjectFileDirectors,
  validateProjectFileDirectors, type ProjectFileDirectors } from './ProjectFileDirectors'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
const sceneId = 'standalone'
async function profile(existing?: string) {
  const tmp = resolve('../../tmp'); await mkdir(tmp, { recursive: true })
  const dir = existing ?? await mkdtemp(join(tmp, 'c2-director-'))
  if (!existing) cleanup.push(() => rm(dir, { recursive: true, force: true }))
  const path = generationStoragePaths(dir).databasePath, store = new SqliteGenerationRepository(path)
  let closed = false
  async function close() { if (!closed) await store.close(); closed = true }
  cleanup.push(close)
  const managed = new ManagedContentStore(dir, store)
  const sql = (statement: string) => { const db = new DatabaseSync(path); try { db.exec(statement) } finally { db.close() } }
  let seq = 0
  const base = createDirectorSceneContent(sceneId, () => `part-${++seq}`)
  async function png(color: string) {
    const file = join(dir, `${color}.png`)
    await sharp({ create: { width: 4, height: 4, channels: 3, background: color } }).png().toFile(file)
    const { content } = await managed.importFile(file)
    return { id: color, name: color, contentId: content.id, sha256: content.sha256, sizeBytes: content.sizeBytes, mimeType: 'image/png' as const }
  }
  return { store, managed, dir, base, png, close, sql }
}

async function source() {
  const f = await profile(), { store, base } = f
  const old = await f.png('red'), draft = await f.png('blue')
  const objects = [...base.objects, { ...createDirectorObject('image_plane','plane'), textureAssetId: old.id }]
  const first = { ...base, objects, assetReferences: [old], cameras: [{ ...base.cameras[0]!, targetObjectId: 'plane' }] }
  await store.workbench({ type: 'createDirectorScene', input: { operationId: 'create', sceneId, content: first } })
  const preview = { frame: 0, dataUrl: `data:image/png;base64,${(await readFile(join(f.dir, 'red.png'))).toString('base64')}` }
  await store.workbench({ type: 'saveDirectorScene', input: { operationId: 'save', sceneId, content: base, expectedRevision: 1, preview } })
  const before = await privateDirectorSignature(f.dir)
  const camera = first.cameras[0]!
  await store.workbench({ type: 'checkpointDirectorScene', input: { operationId: 'draft', sceneId, clientId: 'window', expectedRevision: 0,
    baseRevision: 1, content: { ...base, assetReferences: [draft], pendingCameraPose: { cameraId: camera.id, pose: camera.keyframes[0]! } } } })
  expect(await privateDirectorSignature(f.dir)).not.toBe(before)
  const archive = await collectProjectFileDirectors(f.dir)
  return { ...f, old, draft, archive }
}

async function installBlobs(from: Awaited<ReturnType<typeof profile>>, to: Awaited<ReturnType<typeof profile>>, a: ProjectFileDirectors) {
  for (const b of a.originals) await to.managed.importFile((await from.managed.resolve(b.contentId)).filePath)
}

it('reopens standalone native scenes, draft-only and old-version textures twice; restored versions remain editable', async () => {
  const f = await source(), g = await profile()
  expect(f.archive.originals.map(b => b.contentId).sort()).toEqual([f.old.contentId, f.draft.contentId].sort())
  const archive = validateProjectFileDirectors(JSON.parse(JSON.stringify(f.archive)), f.archive.originals)
  await expect(restoreProjectFileDirectors(g.dir, archive, false)).rejects.toThrow()
  await installBlobs(f, g, archive)
  await restoreProjectFileDirectors(g.dir, archive, false)
  await expect(restoreProjectFileDirectors(g.dir, archive, false)).rejects.toThrow()
  await restoreProjectFileDirectors(g.dir, archive, true)
  await g.close()
  const cold = await profile(g.dir)
  expect(await collectProjectFileDirectors(cold.dir)).toEqual(archive)
  const listed = await cold.store.workbench({ type: 'listDirectorScenes', input: { search: 'STANDALONE' } })
  expect(listed.items[0]!.preview?.dataUrl).toBe(archive.scenes[0]!.preview!.dataUrl)
  const target = await profile()
  await installBlobs(cold, target, archive)
  await restoreProjectFileDirectors(target.dir, await collectProjectFileDirectors(cold.dir), false)
  const restored = await target.store.workbench({ type: 'restoreDirectorVersion', input: { operationId: 'restore', sceneId, expectedRevision: 2, sourceRevision: 1 } })
  expect(restored.content.assetReferences).toEqual([f.old])
  const recovered = await target.store.workbench({ type: 'restoreDirectorRecovery', input: { operationId: 'recover', sceneId,
    recoveryId: archive.scenes[0]!.recoveries[0]!.id, expectedRecoveryRevision: 1, expectedSceneRevision: 3 } })
  expect(recovered.content.assetReferences).toEqual([f.draft])
  await expect(restoreProjectFileDirectors(target.dir, archive, true)).rejects.toThrow()
  expect((await collectProjectFileDirectors(target.dir)).scenes[0]!.versions).toHaveLength(4)
})

it('scopes all object, texture, camera, shot and pending pose identities consistently on copy', async () => {
  const f = await source(), map = { standalone: 'new-scene' }
  const copy = remapProjectFileDirectors(f.archive, map), item = copy.scenes[0]!, old = item.versions[0]!.content
  expect(item.scene.id).toBe('new-scene'); expect(item.scene.content.title).toBe(sceneId)
  expect(old.cameras[0]!.targetObjectId).toBe(old.objects.at(-1)!.id)
  expect(old.objects.at(-1)!.textureAssetId).toBe(old.assetReferences[0]!.id)
  expect(old.activeShotId).toBe(item.scene.content.activeShotId)
  expect(item.recoveries[0]!.content.pendingCameraPose!.cameraId).toBe(old.cameras[0]!.id)
  expect(item.recoveries[0]!.id).not.toBe(f.archive.scenes[0]!.recoveries[0]!.id)
  expect(copy.originals).toEqual(f.archive.originals)
  expect(f.archive.scenes[0]!.scene.id).toBe(sceneId)
})

it('captures all immutable revisions beyond the UI limit and retains reversible trash', async () => {
  const f = await profile()
  await f.store.workbench({ type: 'createDirectorScene', input: { operationId: 'create', sceneId, content: f.base } })
  for (let i = 1; i <= 100; i++) await f.store.workbench({ type: 'saveDirectorScene', input: { operationId: `save-${i}`, sceneId, expectedRevision: i, content: { ...f.base, title: `Shot ${i}` } } })
  await f.store.workbench({ type: 'trashDirectorScene', input: { operationId: 'trash', sceneId, expectedRevision: 101, restore: false } })
  const a = await collectProjectFileDirectors(f.dir), g = await profile()
  expect(a.scenes[0]!.versions).toHaveLength(102)
  await restoreProjectFileDirectors(g.dir, a, false)
  expect((await g.store.workbench({ type: 'listDirectorScenes', input: { trash: true } })).items[0]!.revision).toBe(102)
  await g.store.workbench({ type: 'trashDirectorScene', input: { operationId: 'untrash', sceneId, expectedRevision: 102, restore: true } })
  expect((await collectProjectFileDirectors(g.dir)).scenes[0]!.versions[0]!.content).toEqual(f.base)
})

it('rejects lost history, injected fields, missing roots, malformed metadata, corrupt originals and pending renders', async () => {
  const f = await source(), a = f.archive, d = a.scenes[0]!
  expect(validateProjectFileDirectors(undefined).scenes).toEqual([])
  for (const scenes of [[], [d,d], [{ ...d, versions: d.versions.slice(1) }], [{ ...d, versions: [...d.versions].reverse() }],
    [{ ...d, scene: { ...d.scene, content: d.versions[0]!.content } }], [{ ...d, recoveries: [{ ...d.recoveries[0], baseRevision: 10 }] }],
    [{ ...d, scene: { ...d.scene, runtimeSessionId: 'secret' } }], [{ ...d, preview: { ...d.preview, sceneRevision: 4 } }]])
    expect(() => validateProjectFileDirectors({ ...a, scenes }, a.originals)).toThrow()
  expect(() => validateProjectFileDirectors(a, a.originals.slice(1))).toThrow()
  expect(() => validateProjectFileDirectors(a, a.originals.map(b => ({ ...b, sizeBytes: 10000 })))).toThrow()
  expect(() => validateProjectFileDirectors({ ...a, originals: [] }, a.originals)).toThrow()
  const g = await profile()
  await installBlobs(f, g, a)
  await writeFile((await g.managed.resolve(f.old.contentId)).filePath, Buffer.alloc(f.old.sizeBytes))
  await expect(restoreProjectFileDirectors(g.dir, a, false)).rejects.toThrow()
  await f.store.workbench({ type: 'beginOperation', input: { id: 'pending', kind: 'director_render', state: 'queued', fingerprint: 'a'.repeat(64), privateData: {}, publicResult: {} } })
  await expect(privateDirectorSignature(f.dir)).rejects.toThrow()
  f.sql("UPDATE workbench_operations SET state='cancelled' WHERE id='pending'")
  expect(await collectProjectFileDirectors(f.dir)).toEqual(a)
  await f.store.workbench({ type: 'replaceRoots', input: { ownerKind: 'scene', ownerId: directorRetentionOwner('version', sceneId, 1), roots: [] } })
  await expect(collectProjectFileDirectors(f.dir)).rejects.toThrow()
})

it('rolls back every table when a root cannot be installed', async () => {
  const f = await source(), g = await profile()
  await installBlobs(f,g,f.archive)
  g.sql(`CREATE TRIGGER fail_recovery BEFORE INSERT ON workbench_content_roots WHEN NEW.owner_kind='recovery' BEGIN SELECT RAISE(ABORT,'test rollback'); END`)
  await expect(restoreProjectFileDirectors(g.dir, f.archive, false)).rejects.toThrow(/rollback/)
  expect((await collectProjectFileDirectors(g.dir)).scenes).toEqual([])
  g.sql('DROP TRIGGER fail_recovery')
  await restoreProjectFileDirectors(g.dir, f.archive, true)
})

it('round-trips two byte-identical publications with distinct frozen sources, thumbnails and derivation; never requeues jobs', async () => {
  const f = await source(), g = await profile()
  const exporter = new DirectorExportCoordinator({ dataDirectory: f.dir, store: f.store, managed: f.managed,
    changed: () => {}, libraryChanged: () => {}, verifyTextures: async () => {},
    async render(snapshot, directory) {
      const originalPath = join(directory, 'original.png'), thumbnailPath = join(directory, 'thumbnail.png')
      await sharp({ create: { width: snapshot.width, height: snapshot.height, channels: 3, background: 'green' } }).png().toFile(originalPath)
      await sharp(originalPath).resize(50).png().toFile(thumbnailPath)
      return { originalPath, thumbnailPath }
    } })
  cleanup.push(() => exporter.dispose())
  const library: CreativeArchiveLibrary = { entries: [], placements: [], folders: [] }
  const entries: CreativeArchiveLibrary['entries'][number][] = [], placements: CreativeArchiveLibrary['placements'][number][] = []
  for (const operationId of ['one','two']) {
    const { id } = await exporter.start({ operationId, sceneId, expectedRevision: 2, kind: 'image', shotId: f.base.activeShotId,
      spec: { resolution: '720p', aspect: '16:9', fps: 24 }, imageFrame: operationId === 'one' ? 0 : 1 })
    await vi.waitFor(async () => expect((await exporter.get(id)).state).toBe('completed'), { timeout: 5000 })
    const output = await f.store.workbench({ type: 'getDirectorOutput', input: { exportId: id } })
    const source = { kind: 'director_export' as const, exportId: id }
    const stored = await f.store.workbench({ type: 'findSource', input: { source } })
    const entry = stored!.entry
    entries.push({ id: entry.id, source, createdAt: entry.createdAt, revision: entry.revision, title: entry.title, contentId: output!.contentId, contentKind: entry.contentKind, categories: [] })
    placements.push({ id: stored!.placements[0]!.id, entryId: entry.id, origin: 'local', revision: 1, folderId: null })
    if (operationId === 'one') await new DirectorSceneService(f.store, () => {}).copyExportSource({ operationId: 'derived', exportId: id })
  }
  const lib = { ...library, entries, placements }, a = await collectProjectFileDirectors(f.dir)
  expect(a.outputs).toHaveLength(2)
  expect(a.outputs[0]!.contentId).toBe(a.outputs[1]!.contentId)
  expect(a.outputs[0]!.thumbnail).toBeDefined()
  expect(() => validateProjectFileDirectors(undefined, a.originals, lib)).toThrow()
  expect(() => validateProjectFileDirectors(a, a.originals, { ...lib, entries: entries.slice(1) })).toThrow()
  expect(() => validateProjectFileDirectors({ ...a, outputs: a.outputs.slice(1) }, a.originals, lib)).toThrow()
  expect(() => validateProjectFileDirectors({ ...a, outputs: a.outputs.map(o => ({ ...o, snapshot: { ...o.snapshot, sceneRevision: 1 } })) }, a.originals, lib)).toThrow()
  validateProjectFileDirectors(a, a.originals, lib)
  const ids: Record<string, string> = Object.create(null), copy = remapProjectFileDirectors(a, ids)
  const mapped = { ...lib, entries: entries.map(e => ({ ...e, source: { kind: 'director_export' as const, exportId: ids[e.source.kind === 'director_export' ? e.source.exportId : '']! } })) }
  validateProjectFileDirectors(copy, copy.originals, mapped)
  const derived = copy.scenes.find(s => s.scene.derivedFrom)!.scene.derivedFrom!
  expect(derived.sceneId).toBe(ids[sceneId])
  expect(copy.outputs.find(o => o.exportId === derived.exportId)!.snapshot.imageFrame).toBe(0)
  await installBlobs(f, g, copy)
  await restoreProjectFileDirectors(g.dir, copy, false)
  expect(await collectProjectFileDirectors(g.dir)).toEqual(copy)
  expect((await new DirectorSceneService(g.store, () => {}).openExportSource(derived.exportId)).id).toBe(ids[sceneId])
  expect(await g.store.workbench({ type: 'listOperations', input: { kinds: ['director_render'], limit: 10 } })).toHaveLength(0)
  expect((await g.store.workbench({ type: 'list', input: { scope: { kind: 'local' } } })).items).toHaveLength(0)
  expect(JSON.stringify(copy)).not.toMatch(/stageId|operationId|previewUrl|runtimeSessionId|privateData/)
})
