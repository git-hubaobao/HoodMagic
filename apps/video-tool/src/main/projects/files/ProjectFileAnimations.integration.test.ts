import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import sharp from 'sharp'
import { afterEach, expect, it } from 'vitest'
import type { AnimationContent, AnimationDeletionImpact, AnimationRender } from '../../../shared/animation/contracts'
import { createAnimationContent } from '../../../shared/animation/model'
import { managedContentPreviewUrl } from '../../../shared/workbench/managedContentLocator'
import type { AnimationStoreRequest } from '../../animation/AnimationStore'
import { animationSourceHash } from '../../animation/SqliteAnimationStore'
import type { CreativeArchiveLibrary } from '../../creative/CreativeArchiveModel'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { ManagedContentStore } from '../../workbench/library/ManagedContentStore'
import { collectProjectFileAnimations, projectFileAnimationsRevision, remapProjectFileAnimations, restoreProjectFileAnimations,
  validateProjectFileAnimations } from './ProjectFileAnimations'

const opened: SqliteGenerationRepository[] = []
afterEach(async () => { for (const s of opened.splice(0)) await s.close() })
async function profile(previous?: string) {
  const tmp = resolve('../../tmp'); await mkdir(tmp, { recursive: true })
  const directory = previous ?? await mkdtemp(join(tmp, 'c2-animations-'))
  const store = new SqliteGenerationRepository(join(directory, 'generation.sqlite')); opened.push(store)
  const managed = new ManagedContentStore(directory, store)
  const call = (input: AnimationStoreRequest) => store.workbench({ type: 'animationCall', input })
  function sql(statement: string) {
    const db = new DatabaseSync(store.databasePath)
    try { db.exec(statement) } finally { db.close() }
  }
  async function image(color: string) {
    const file = join(directory, `${color}.png`)
    await sharp({ create: { width: 4, height: 4, channels: 3, background: color } }).png().toFile(file)
    const { content: c } = await managed.importFile(file)
    return { id: color, contentId: c.id, sha256: c.sha256, mimeType: c.mimeType, sizeBytes: c.sizeBytes, name: c.originalName }
  }
  return { directory, store, managed, call, sql, image }
}
const animationId = 'source-one', at = '2026-11-18T00:00:00.000Z'
const title = createAnimationContent(animationId, 'remotion-title', key => key)
const legacy = { ...createAnimationContent(animationId, 'title', key => key), source: 'throw new Error("must never execute source-one")' }
const create = (content: AnimationContent) => ({ type: 'create' as const, input: { animationId, operationId: 'create-one', content } })
function render(snapshot: AnimationContent): AnimationRender {
  return { id: 'old-render', animationId, sourceRevision: 1, sourceHash: animationSourceHash(snapshot.source), environment: 'legacy',
    format: 'png', frame: 1, snapshot, state: 'cancelled', completedFrames: 0, totalFrames: 1, createdAt: at, updatedAt: at }
}

it('copies only the sidecar and managed originals, reopens cold, preserves old versions, render roots and the native library binding', async () => {
  const f = await profile(), g = await profile()
  const { sizeBytes, ...asset } = await f.image('red'), output = await f.image('green')
  const first = { ...legacy, assets: [asset] }
  await f.call(create(first))
  const signature = await projectFileAnimationsRevision(f.store)
  const source = { kind: 'managed_file' as const, fileId: output.contentId }
  const projection = { source, contentKind: 'image' as const, title: 'PNG', createdAt: at,
    metadata: { availability: 'available' as const }, placements: [{ scope: { kind: 'local' as const }, folderId: null }] }
  const [publication] = await f.store.workbench({ type: 'syncSources', input: { sources: [projection] } })
  const entryId = publication!.entry.id
  const library: CreativeArchiveLibrary = { folders: [], entries: [{ id: entryId, title: 'PNG', contentKind: 'image', revision: 1,
    createdAt: at, source, contentId: output.contentId, categories: [] }], placements: [{ id: 'placement', entryId, origin: 'local', folderId: null, revision: 1 }] }
  const succeeded = { ...render(first), state: 'succeeded' as const, completedFrames: 1, contentId: output.contentId,
    entryId, previewUrl: managedContentPreviewUrl(output.contentId) }
  await f.call({ type: 'renderPut', input: { requestFingerprint: 'private', render: succeeded } })
  await expect(collectProjectFileAnimations(f.store)).rejects.toThrow() // no published root yet
  await f.store.workbench({ type: 'retainContentRoot', input: { ownerKind: 'project', ownerId: 'animation-output:old-render', referenceId: 'original', contentId: output.contentId } })
  expect(await projectFileAnimationsRevision(f.store)).not.toBe(signature)
  await f.call({ type: 'save', input: { animationId, operationId: 'save-one', expectedRevision: 1, content: title } })
  const a = await collectProjectFileAnimations(f.store)
  expect(a.originals).toHaveLength(2)
  const json = JSON.stringify(a), blobs = [{ ...asset, sizeBytes }, output]
  expect(json).not.toMatch(/previewUrl|private|create-one|save-one/)
  expect(validateProjectFileAnimations(JSON.parse(json), blobs, library)).toEqual(a)
  for (const bad of [[output], [{ ...asset, sizeBytes, mimeType: 'audio/wav' }, output], [output, { ...asset, sizeBytes, sha256: output.sha256 }]])
    expect(() => validateProjectFileAnimations(a, bad, library)).toThrow()
  expect(() => validateProjectFileAnimations(a, blobs)).toThrow()
  expect(() => validateProjectFileAnimations(a, blobs, { ...library, entries: [{ ...library.entries[0]!, contentId: asset.contentId }] })).toThrow()
  const ids: Record<string, string> = { [entryId]: 'copy-entry' }
  const copy = remapProjectFileAnimations(a, ids), copied = ids[animationId]!, renderId = ids['old-render']!
  expect(copy.documents[0]).toMatchObject({ id: copied, revision: 2, content: title })
  expect(copy.renders[0]).toMatchObject({ id: renderId, animationId: copied, entryId: 'copy-entry', sourceRevision: 1, snapshot: first })
  expect(a.renders[0]!.entryId).toBe(entryId)
  const install = async (contentId: string) => g.managed.importFile((await f.managed.resolve(contentId)).filePath)
  await install(output.contentId)
  const [registered] = await g.store.workbench({ type: 'syncSources', input: { sources: [{ ...projection,
    source: { kind: 'imported_result', snapshotId: 'copy-placement', outputId: 'copy-entry' } }] } })
  const native = registered!.entry.id, map = { 'copy-entry': native }
  await g.store.workbench({ type: 'retainContentRoot', input: { ownerKind: 'library', ownerId: native, referenceId: 'retained-original', contentId: output.contentId } })
  await expect(restoreProjectFileAnimations(g.store, copy, false, map)).rejects.toThrow() // missing old asset
  await install(asset.contentId)
  await expect(restoreProjectFileAnimations(g.store, copy, false)).rejects.toThrow()
  g.sql("CREATE TRIGGER fail_root BEFORE INSERT ON workbench_content_roots BEGIN SELECT RAISE(ABORT, 'injected failure'); END")
  await expect(restoreProjectFileAnimations(g.store, copy, false, map)).rejects.toThrow('injected failure')
  expect((await collectProjectFileAnimations(g.store)).documents).toEqual([])
  g.sql('DROP TRIGGER fail_root')
  await restoreProjectFileAnimations(g.store, copy, false, map)
  await g.store.close()
  const cold = await profile(g.directory)
  await restoreProjectFileAnimations(cold.store, copy, true, map)
  await expect(restoreProjectFileAnimations(cold.store, copy, false, map)).rejects.toThrow()
  expect(await cold.call({ type: 'rendersForEntry', input: { entryId: native } })).toEqual([{ ...succeeded, id: renderId, animationId: copied, entryId: native }])
  expect(await cold.call({ type: 'recover', input: {} })).toBe(0)
  for (const [ownerId, referenceId, contentId] of [[`animation:${copied}:1`, asset.id, asset.contentId],
    [`animation-render:${renderId}`, asset.id, asset.contentId], [`animation-output:${renderId}`, 'original', output.contentId]] as const) {
    const root = await cold.store.workbench({ type: 'getManagedRoot', input: { ownerKind: 'project', ownerId, referenceId } })
    expect(root?.id).toBe(contentId)
    expect((await cold.managed.resolve(contentId)).content.sha256).toBe(root?.sha256)
  }
  expect(await cold.call({ type: 'restore', input: { animationId: copied, expectedRevision: 2, operationId: 'restore-one', sourceRevision: 1 } })).toMatchObject({ revision: 3, content: first })
  await expect(restoreProjectFileAnimations(cold.store, copy, true, map)).rejects.toThrow()
  expect((await collectProjectFileAnimations(cold.store)).versions).toHaveLength(3)
})

it('retains trash and purged snapshots but never restores a purged editable source', async () => {
  const f = await profile(), g = await profile()
  const { sizeBytes: _size, ...asset } = await f.image('blue')
  const snapshot = { ...legacy, assets: [asset] }
  await f.call(create(snapshot))
  await f.call({ type: 'renderPut', input: { requestFingerprint: 'private', render: render(snapshot) } })
  await f.call({ type: 'trash', input: { animationId, operationId: 'trash', expectedRevision: 1 } })
  expect((await collectProjectFileAnimations(f.store)).documents[0]!.deletedAt).toBeDefined()
  const impact = await f.call({ type: 'deletionImpact', input: { animationId } }) as AnimationDeletionImpact
  await f.call({ type: 'purge', input: { operationId: 'purge', animationId, expectedRevision: 2, impactFingerprint: impact.impactFingerprint, confirmation: 'PERMANENTLY_DELETE_ANIMATION' } })
  const archive = await collectProjectFileAnimations(f.store)
  expect(archive).toMatchObject({ documents: [], versions: [], tombstones: [{ animationId }], originals: [{ contentId: asset.contentId }] })
  await g.managed.importFile((await f.managed.resolve(asset.contentId)).filePath)
  await restoreProjectFileAnimations(g.store, archive, false)
  await expect(g.call(create(title))).rejects.toThrow()
  expect(await collectProjectFileAnimations(g.store)).toEqual(archive)
  expect(await g.call({ type: 'renderGet', input: { renderId: 'old-render' } })).toEqual(render(snapshot))
})

it('rejects leases, unfinished or unreviewed renders and mismatched storage rows without recovering them', async () => {
  const f = await profile(); await f.call(create(legacy))
  const lease = { animationId, editorId: 'editor' }
  await f.call({ type: 'editorLease', input: { ...lease, action: 'acquire' } })
  await expect(projectFileAnimationsRevision(f.store)).rejects.toThrow()
  await f.call({ type: 'editorLease', input: { ...lease, action: 'release' } })
  await f.call({ type: 'renderPut', input: { requestFingerprint: 'private', render: { ...render(legacy), state: 'queued' } } })
  await expect(collectProjectFileAnimations(f.store)).rejects.toThrow()
  expect(await f.call({ type: 'recover', input: {} })).toBe(1)
  await expect(collectProjectFileAnimations(f.store)).rejects.toThrow()
  const r = await f.call({ type: 'renderGet', input: { renderId: 'old-render' } }) as AnimationRender
  await f.call({ type: 'reviewInterrupted', input: { renderId: r.id, expectedUpdatedAt: r.updatedAt } })
  expect((await collectProjectFileAnimations(f.store)).renders[0]!.state).toBe('cancelled')
  f.sql("UPDATE animation_renders SET id='different'")
  await expect(collectProjectFileAnimations(f.store)).rejects.toThrow()
})

it('reads beyond the 1000-version UI page and refuses a hole even when the latest revision matches', async () => {
  const f = await profile(); await f.call(create(title))
  f.sql(`WITH RECURSIVE n(x) AS (VALUES(2) UNION ALL SELECT x+1 FROM n WHERE x<1001)
    INSERT INTO animation_versions SELECT id,x,content_json,updated_at FROM n,animation_documents;
    UPDATE animation_documents SET revision=1001`)
  expect((await collectProjectFileAnimations(f.store)).versions).toHaveLength(1001)
  f.sql('DELETE FROM animation_versions WHERE revision=10')
  await expect(collectProjectFileAnimations(f.store)).rejects.toThrow()
})
