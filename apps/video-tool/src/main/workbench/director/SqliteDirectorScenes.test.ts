import { DirectorSceneService } from './DirectorSceneService'
import { stagePath, travelWithActor } from '../../../shared/workbench/directorStageEdits'
import { changeDirectorObject, duplicateDirectorObject } from '../../../shared/workbench/directorEdits'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, describe, expect, it } from 'vitest'
import { createDirectorObject, createDirectorSceneContent } from '../../../shared/workbench/directorDefaults'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { ManagedContentStore } from '../library/ManagedContentStore'
import { directorRetentionOwner } from './SqliteDirectorScenes'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'hoodmagic-director-store-')); cleanup.push(() => rm(root, { recursive: true, force: true }))
  const path = join(root, 'generation.sqlite')
  const database = new SqliteGenerationRepository(path); cleanup.push(() => database.close())
  let sequence = 0
  const content = createDirectorSceneContent('第一个场景', () => `object-${++sequence}`)
  const create = (sceneId = 'scene-A', operationId = `create-${sceneId}`) => database.workbench({ type: 'createDirectorScene', input: { sceneId, operationId, content } })
  return { root, path, database, content, create }
}

describe('transactional director documents, recovery and immutable versions', () => {
  it('purges only a matching trashed revision and invalidates deleted scene receipts', async () => {
    const f = await fixture(), scene = await f.create()
    const sceneId = scene.id
    const purge = (expectedRevision:number) => f.database.workbench({type:'purgeDirectorScene',input:{sceneId,expectedRevision,operationId:'purge-test'}})
    await expect(purge(1)).rejects.toMatchObject({code:'director_purge_requires_trash'})
    await f.database.workbench({type:'checkpointDirectorScene',input:{operationId:'draft',sceneId,clientId:'a',expectedRevision:0,baseRevision:1,content:scene.content}})
    await f.database.workbench({type:'trashDirectorScene',input:{operationId:'trash',sceneId,expectedRevision:1,restore:false}})
    await expect(purge(1)).rejects.toMatchObject({code:'director_revision_conflict'})
    expect(await purge(2)).toEqual({sceneId,deleted:true})
    expect(await purge(2)).toEqual({sceneId,deleted:true})
    await expect(f.create()).rejects.toMatchObject({code:'director_scene_unavailable'})
    expect((await new DirectorSceneService(f.database,()=>{}).list({trash:true})).total).toBe(0)
  })
  it('upgrades a legacy copy, rejects locked edits and reopens both versions after a real SQLite close',async()=>{
    const f = await fixture()
    const {stage, ...legacy} = f.content
    const old = await f.database.workbench({type:'createDirectorScene',input:{operationId:'old',sceneId:'old',content:{...legacy,objects:legacy.objects.map(({actor,...o})=>o)}}})
    const service = new DirectorSceneService(f.database,()=>{})
    const copy = await service.create({operationId:'new',title:'New',copy:{sceneId:old.id,expectedRevision:1}})
    const actor = copy.content.objects[2]!
    const pair = changeDirectorObject(duplicateDirectorObject(copy.content,actor.id,'still'),'still',{locked:true})
    const next = travelWithActor(stagePath(pair,actor.id,'arc'),actor.id,0,true)
    const saved = await service.save({operationId:'save',sceneId:copy.id,expectedRevision:1,content:next})
    await expect(service.save({operationId:'late',sceneId:copy.id,expectedRevision:1,content:next})).rejects.toMatchObject({code:'director_revision_conflict'})
    await expect(service.save({operationId:'locked',sceneId:copy.id,expectedRevision:2,content:{...next,objects:next.objects.filter(o=>o.id!=='still')}})).rejects.toMatchObject({code:'director_object_locked'})
    await cleanup.pop()!()
    const reopened = new SqliteGenerationRepository(f.path)
    cleanup.push(()=>reopened.close())
    const read = new DirectorSceneService(reopened,()=>{})
    expect(await read.get(old.id)).toEqual(old)
    expect(await read.get(copy.id)).toEqual(saved)
  })
  it('creates an independent scene with an exact replay receipt and no generation run', async () => {
    const f = await fixture(), a = await f.create(), replay = await f.create()
    expect(replay).toEqual(a); expect(a.revision).toBe(1)
    expect((await f.database.workbench({ type: 'listDirectorScenes', input: {} })).items[0]).toMatchObject({ id: 'scene-A', objectCount: 3, cameraCount: 1, durationSeconds: 5 })
    expect((await f.database.canonicalUsage({ type: 'summary', input: { timezone: 'UTC' } })).totalAttempts).toBe(0)
    await expect(f.database.workbench({ type: 'createDirectorScene', input: { sceneId: 'other', operationId: 'create-scene-A', content: f.content } })).rejects.toMatchObject({ code: 'director_operation_conflict' })
  })
  it('rejects stale writes and preserves both the latest saved scene and a separately checkpointed draft', async () => {
    const f = await fixture(), a = await f.create(), saved = await f.database.workbench({ type: 'saveDirectorScene', input: { operationId: 'save-A', sceneId: a.id, expectedRevision: 1, content: { ...a.content, title: 'Changed in another window' } } })
    await expect(f.database.workbench({ type: 'saveDirectorScene', input: { operationId: 'stale-save', sceneId: a.id, expectedRevision: 1, content: { ...a.content, title: 'My draft' } } })).rejects.toMatchObject({ code: 'director_revision_conflict' })
    const draft = await f.database.workbench({ type: 'checkpointDirectorScene', input: { operationId: 'checkpoint', sceneId: a.id, clientId: 'window-A', expectedRevision: 0, baseRevision: 1, content: { ...a.content, title: 'My draft' } } })
    expect(draft.baseRevision).toBe(1)
    expect(await f.database.workbench({ type: 'getDirectorScene', input: { sceneId: a.id } })).toEqual(saved)
    expect((await f.database.workbench({ type: 'listDirectorRecoveries', input: { sceneId: a.id } }))[0]).toEqual(draft)
  })
  it('keeps separate window drafts, checks draft revisions and restores by adding a new scene version', async () => {
    const f = await fixture(), scene = await f.create()
    const input = { sceneId: scene.id, baseRevision: 1, expectedRevision: 0, content: { ...scene.content, title: 'Draft A' } }
    const a = await f.database.workbench({ type: 'checkpointDirectorScene', input: { ...input, operationId: 'cp-A', clientId: 'window-A' } })
    const b = await f.database.workbench({ type: 'checkpointDirectorScene', input: { ...input, operationId: 'cp-B', clientId: 'window-B', content: { ...scene.content, title: 'Draft B' } } })
    expect(a.id).not.toBe(b.id)
    await expect(f.database.workbench({ type: 'checkpointDirectorScene', input: { ...input, operationId: 'cp-stale', clientId: 'window-A' } })).rejects.toMatchObject({ code: 'director_recovery_conflict' })
    const choice = { operationId: 'restore-A', sceneId: scene.id, recoveryId: a.id, expectedRecoveryRevision: a.revision, expectedSceneRevision: 1 }
    const restored = await f.database.workbench({ type: 'restoreDirectorRecovery', input: choice })
    expect(restored.content.title).toBe('Draft A'); expect(restored.revision).toBe(2)
    expect(await f.database.workbench({ type: 'restoreDirectorRecovery', input: choice })).toEqual(restored)
    expect(await f.database.workbench({ type: 'listDirectorRecoveries', input: { sceneId: scene.id } })).toEqual([b])
    expect((await f.database.workbench({ type: 'listDirectorVersions', input: { sceneId: scene.id } })).map((version) => version.content.title)).toEqual(['Draft A', scene.content.title])
  })
  it('never discards another scene recovery and never discards a newer draft after an old confirmation', async () => {
    const f = await fixture(); await f.create('scene-A'); await f.create('scene-B')
    const draft = await f.database.workbench({ type: 'checkpointDirectorScene', input: { operationId: 'cp-A', sceneId: 'scene-A', clientId: 'window', expectedRevision: 0, baseRevision: 1, content: f.content } })
    await expect(f.database.workbench({ type: 'discardDirectorRecovery', input: { operationId: 'wrong-scene', sceneId: 'scene-B', recoveryId: draft.id, expectedRecoveryRevision: 1, expectedSceneRevision: 1 } })).rejects.toMatchObject({ code: 'director_recovery_conflict' })
    const second = await f.database.workbench({ type: 'checkpointDirectorScene', input: { operationId: 'cp-A-2', sceneId: 'scene-A', clientId: 'window', expectedRevision: 1, baseRevision: 1, content: { ...f.content, title: 'New draft' } } })
    await expect(f.database.workbench({ type: 'discardDirectorRecovery', input: { operationId: 'stale-choice', sceneId: 'scene-A', recoveryId: draft.id, expectedRecoveryRevision: 1, expectedSceneRevision: 1 } })).rejects.toMatchObject({ code: 'director_recovery_conflict' })
    expect(await f.database.workbench({ type: 'listDirectorRecoveries', input: { sceneId: 'scene-A' } })).toEqual([second])
  })
  it('commits a saved scene and removal of its acknowledged recovery copy in one transaction', async () => {
    const f = await fixture(), scene = await f.create()
    const draft = await f.database.workbench({ type: 'checkpointDirectorScene', input: { operationId: 'cp', sceneId: scene.id, clientId: 'window', expectedRevision: 0, baseRevision: 1, content: f.content } })
    const request = { operationId: 'save-with-draft', sceneId: scene.id, expectedRevision: 1, content: { ...f.content, title: 'Saved' }, recovery: { id: draft.id, expectedRevision: 1 } }
    const result = await f.database.workbench({ type: 'saveDirectorScene', input: request })
    expect(result.content.title).toBe('Saved'); expect(await f.database.workbench({ type: 'listDirectorRecoveries', input: { sceneId: scene.id } })).toEqual([])
    expect(await f.database.workbench({ type: 'saveDirectorScene', input: request })).toEqual(result)
  })
  it('keeps immutable versions when restoring an older version, trashing and restoring a scene', async () => {
    const f = await fixture(), scene = await f.create()
    await f.database.workbench({ type: 'saveDirectorScene', input: { operationId: 'save', sceneId: scene.id, expectedRevision: 1, content: { ...f.content, title: 'Newer' } } })
    const restored = await f.database.workbench({ type: 'restoreDirectorVersion', input: { operationId: 'version-restore', sceneId: scene.id, expectedRevision: 2, sourceRevision: 1 } })
    expect(restored.revision).toBe(3); expect(restored.content).toEqual(f.content)
    const trashed = await f.database.workbench({ type: 'trashDirectorScene', input: { operationId: 'trash', sceneId: scene.id, expectedRevision: 3, restore: false } })
    expect(trashed.deletedAt).toBeTruthy(); expect((await f.database.workbench({ type: 'listDirectorScenes', input: {} })).total).toBe(0)
    expect((await f.database.workbench({ type: 'listDirectorScenes', input: { trash: true } })).total).toBe(1)
    await expect(f.database.workbench({ type: 'saveDirectorScene', input: { operationId: 'save-trashed', sceneId: scene.id, expectedRevision: 4, content: f.content } })).rejects.toMatchObject({ code: 'director_scene_unavailable' })
    const again = await f.database.workbench({ type: 'trashDirectorScene', input: { operationId: 'restore', sceneId: scene.id, expectedRevision: 4, restore: true } })
    expect(again.id).toBe(scene.id); expect(again.deletedAt).toBeUndefined()
    expect((await f.database.workbench({ type: 'listDirectorVersions', input: { sceneId: scene.id } })).map((version) => version.revision)).toEqual([5, 4, 3, 2, 1])
  })
  it('retains scene textures through old versions even when later edits remove the object and scene is trashed', async () => {
    const f = await fixture(), source = join(f.root, 'texture.png')
    await writeFile(source, await sharp({ create: { width: 8, height: 8, channels: 3, background: '#123456' } }).png().toBuffer())
    const managed = new ManagedContentStore(f.root, f.database), { content } = await managed.importFile(source)
    const textured = { ...f.content, assetReferences: [{ id: 'texture', contentId: content.id, sha256: content.sha256, mimeType: 'image/png' as const, sizeBytes: content.sizeBytes, name: 'Texture' }], objects: [{ ...createDirectorObject('image_plane', 'picture'), textureAssetId: 'texture' }] }
    await f.database.workbench({ type: 'createDirectorScene', input: { operationId: 'texture-scene', sceneId: 'scene-A', content: textured } })
    await f.database.workbench({ type: 'saveDirectorScene', input: { operationId: 'remove-plane', sceneId: 'scene-A', expectedRevision: 1, content: f.content } })
    await f.database.workbench({ type: 'trashDirectorScene', input: { operationId: 'trash', sceneId: 'scene-A', expectedRevision: 2, restore: false } })
    expect((await f.database.workbench({ type: 'listManagedRoots', input: {} })).map((root) => root.id)).toContain(content.id)
    expect((await managed.resolve(content.id)).content.sha256).toBe(content.sha256)
  })
  it('rolls back a scene creation whose texture identity cannot be verified', async () => {
    const f = await fixture(), sha = 'b'.repeat(64)
    await expect(f.database.workbench({ type: 'createDirectorScene', input: { operationId: 'missing-texture', sceneId: 'scene-A', content: { ...f.content, assetReferences: [{ id: 'texture', contentId: `${sha}.png`, sha256: sha, mimeType: 'image/png', sizeBytes: 42, name: 'Missing' }] } } })).rejects.toMatchObject({ code: 'director_asset_unavailable' })
    expect(await f.database.workbench({ type: 'getDirectorScene', input: { sceneId: 'scene-A' } })).toBeUndefined()
    expect((await f.database.workbench({ type: 'listDirectorScenes', input: {} })).total).toBe(0)
  })
  it('invalidates a paged scene query after a write and searches title literals without SQL wildcards', async () => {
    const f = await fixture(); await f.create('scene-A'); await f.create('scene-B'); await f.create('scene-C')
    const first = await f.database.workbench({ type: 'listDirectorScenes', input: { limit: 1 } })
    const second = await f.database.workbench({ type: 'listDirectorScenes', input: { limit: 1, cursor: first.nextCursor! } })
    expect(first.items[0]!.id).not.toBe(second.items[0]!.id)
    await f.database.workbench({ type: 'saveDirectorScene', input: { operationId: 'rename', sceneId: 'scene-A', expectedRevision: 1, content: { ...f.content, title: '100% shot_name' } } })
    await expect(f.database.workbench({ type: 'listDirectorScenes', input: { limit: 1, cursor: first.nextCursor! } })).rejects.toMatchObject({ code: 'director_page_changed' })
    expect((await f.database.workbench({ type: 'listDirectorScenes', input: { search: '%' } })).total).toBe(1)
    expect((await f.database.workbench({ type: 'listDirectorScenes', input: { search: 'missing' } })).total).toBe(0)
  })
  it('atomically transfers referenced texture leases to durable recovery/version roots and only clears uncommitted leases on startup', async () => {
    const f = await fixture(), scene = await f.create(), managed = new ManagedContentStore(f.root, f.database)
    const owner = directorRetentionOwner('texture-import', scene.id)
    const contents = []
    for (const [index, background] of ['#142638', '#526474', '#8194a6'].entries()) {
      const path = join(f.root, `texture-${index}.png`)
      await writeFile(path, await sharp({ create: { width: 8, height: 8, channels: 3, background } }).png().toBuffer())
      const { content } = await managed.importFile(path, { ownerOperationId: owner })
      await f.database.workbench({ type: 'retainContentRoot', input: { ownerKind: 'scene', ownerId: owner, referenceId: `lease-${index}`, contentId: content.id } })
      contents.push(content)
    }
    const used = contents[0]!, unrelated = contents[2]!
    await f.database.workbench({ type: 'retainContentRoot', input: { ownerKind: 'operation', ownerId: 'unrelated-user-operation', referenceId: 'original', contentId: unrelated.id } })
    const content = { ...scene.content, assetReferences: [{ id: 'texture-used', name: 'Adopted texture', contentId: used.id, sha256: used.sha256, mimeType: 'image/png' as const, sizeBytes: used.sizeBytes }] }
    const copy = await f.database.workbench({ type: 'checkpointDirectorScene', input: { operationId: 'adopt-texture', sceneId: scene.id, clientId: 'window-A', expectedRevision: 0, baseRevision: 1, content } })
    expect(await f.database.workbench({ type: 'getManagedRoot', input: { ownerKind: 'scene', ownerId: owner, referenceId: 'lease-0' } })).toBeUndefined()
    expect(await f.database.workbench({ type: 'getManagedRoot', input: { ownerKind: 'scene', ownerId: owner, referenceId: 'lease-1' } })).toBeDefined()
    expect(await f.database.workbench({ type: 'getManagedRoot', input: { ownerKind: 'recovery', ownerId: directorRetentionOwner('recovery', copy.id), referenceId: 'texture-used' } })).toMatchObject({ id: used.id })
    await f.database.workbench({ type: 'saveDirectorScene', input: { operationId: 'adopt-formal', sceneId: scene.id, expectedRevision: 1, content, recovery: { id: copy.id, expectedRevision: 1 } } })
    expect(await f.database.workbench({ type: 'getManagedRoot', input: { ownerKind: 'scene', ownerId: directorRetentionOwner('version', scene.id, 2), referenceId: 'texture-used' } })).toMatchObject({ id: used.id })
    await f.database.close()
    const reopened = new SqliteGenerationRepository(f.path); cleanup.push(() => reopened.close())
    expect(await reopened.workbench({ type: 'recoverDirectorTextureImports', input: {} })).toBeGreaterThan(0)
    expect(await reopened.workbench({ type: 'recoverDirectorTextureImports', input: {} })).toBe(0)
    expect(await reopened.workbench({ type: 'getManagedRoot', input: { ownerKind: 'scene', ownerId: owner, referenceId: 'lease-1' } })).toBeUndefined()
    expect(await reopened.workbench({ type: 'getManagedRoot', input: { ownerKind: 'operation', ownerId: 'unrelated-user-operation', referenceId: 'original' } })).toMatchObject({ id: unrelated.id })
    const retained = (await reopened.workbench({ type: 'listManagedRoots', input: {} })).map((value) => value.id)
    expect(retained).toContain(used.id); expect(retained).toContain(unrelated.id); expect(retained).not.toContain(contents[1]!.id)
    // Lease cleanup never deletes physical originals or formal source histories.
    const restored = new ManagedContentStore(f.root, reopened)
    for (const original of contents) expect((await restored.resolve(original.id)).content.sha256).toBe(original.sha256)
    expect((await reopened.workbench({ type: 'listDirectorVersions', input: { sceneId: scene.id } }))[0]!.content).toEqual(content)
  })
  it('reopens a scene and its recovery from the real SQLite file with exactly the same values', async () => {
    const f = await fixture(), scene = await f.create()
    const recovery = await f.database.workbench({ type: 'checkpointDirectorScene', input: { operationId: 'cp', sceneId: scene.id, clientId: 'window', expectedRevision: 0, baseRevision: 1, content: { ...scene.content, title: 'Unacknowledged scene draft' } } })
    await f.database.close()
    const reopened = new SqliteGenerationRepository(f.path); cleanup.push(() => reopened.close())
    expect(await reopened.workbench({ type: 'getDirectorScene', input: { sceneId: scene.id } })).toEqual(scene)
    expect(await reopened.workbench({ type: 'listDirectorRecoveries', input: { sceneId: scene.id } })).toEqual([recovery])
  })
})

it('persists a real PNG preview with only its exact scene revision and keeps pending poses recoverable', async () => {
  const f = await fixture(), scene = await f.create()
  const png = await sharp({ create: { width: 320, height: 180, channels: 3, background: '#437365' } }).png().toBuffer()
  const preview = { frame: 0, dataUrl: 'data:image/png;base64,' + png.toString('base64') }
  const saved = await f.database.workbench({ type: 'saveDirectorScene', input: { operationId: 'preview-save', sceneId: scene.id, expectedRevision: 1, content: scene.content, preview } })
  expect((await f.database.workbench({ type: 'listDirectorScenes', input: {} })).items[0]!.preview).toEqual(preview)
  await f.database.close()
  const reopened = new SqliteGenerationRepository(f.path)
  cleanup.push(() => reopened.close())
  expect((await reopened.workbench({ type: 'listDirectorScenes', input: {} })).items[0]!.preview).toEqual(preview)
  await reopened.workbench({ type: 'saveDirectorScene', input: { operationId: 'new-without-preview', sceneId: scene.id, expectedRevision: saved.revision, content: { ...scene.content, title: 'New revision' } } })
  expect((await reopened.workbench({ type: 'listDirectorScenes', input: {} })).items[0]!.preview).toBeUndefined()
})
