import { createHash } from 'node:crypto'
import { lstat, realpath } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { sourceJsonValueEqual as same } from '@hoodmagic/video-core/src/workflowGraph'
import type { DirectorSceneContent } from '../../../shared/workbench/director'
import { assertPathInside, generationStoragePaths } from '../../features/generation/sqlite/GenerationStoragePaths'
import { readGenerationStorePointer } from '../../features/generation/sqlite/GenerationStoragePointer'
import { check, inspectDirectors, type DirectorDocument, type DirectorOutput, type ProjectFileDirectors } from '../../projects/files/ProjectFileDirectorValidation'
import { ManagedContentStore } from '../library/ManagedContentStore'
import { PROJECT_CONTAINER_LIMITS } from '../projects/ProjectContainerPaths'
import { SqliteWorkbenchOperations } from '../SqliteWorkbenchOperations'
import { canonicalWorkbenchJson, workbenchFingerprint, workbenchJson } from '../SqliteWorkbenchRecords'
import type { WorkbenchStoreMethod, WorkbenchStoreRequest, WorkbenchStoreResult } from '../WorkbenchStoreContracts'
import { directorRetentionOwner } from './SqliteDirectorScenes'

// Only the private project directory is an ownership boundary. Never use an
// archive-provided path or let a missing/legacy store create a fresh database.
async function open(directory: string, readOnly: boolean) {
  const paths = generationStoragePaths(directory), pointer = await readGenerationStorePointer(paths)
  if (pointer && pointer.store !== 'sqlite') throw new Error('Not a private SQLite domain.')
  const path = pointer?.databasePath ?? paths.databasePath
  check((await lstat(path)).isFile())
  assertPathInside(await realpath(directory), await realpath(path), 'Director project store')
  return new DatabaseSync(path, { readOnly, enableForeignKeyConstraints: true })
}

function assertSettled(db: DatabaseSync) {
  // Never archive an active job or turn an ambiguous publication into a result.
  check(!db.prepare(`SELECT 1 FROM workbench_operations w LEFT JOIN director_output_sources o ON o.export_id=w.id
    WHERE w.kind='director_render' AND (w.state NOT IN ('completed','failed','cancelled','interrupted') OR
    (w.state='completed' AND (o.export_id IS NULL OR json_extract(w.private_json,'$.originals.contentId') IS NOT o.content_id
      OR json_extract(w.private_json,'$.snapshot') IS NOT json(o.snapshot_json)
      OR json_extract(w.result_json,'$.contentId') IS NOT o.content_id)) OR
    (w.state<>'completed' AND (o.export_id IS NOT NULL OR json_extract(w.private_json,'$.originals') IS NOT NULL))) LIMIT 1`).get())
  const size = db.prepare(`SELECT
    (SELECT coalesce(sum(length(cast(content_json AS blob))),0) FROM director_scene_versions) +
    (SELECT coalesce(sum(length(cast(content_json AS blob))),0) FROM director_scenes) +
    (SELECT coalesce(sum(length(cast(content_json AS blob))),0) FROM director_recoveries) +
    (SELECT coalesce(sum(length(data_url)),0) FROM director_scene_previews) +
    (SELECT coalesce(sum(length(cast(snapshot_json AS blob))),0) FROM director_output_sources) AS bytes`).get()
  check(size && Number(size.bytes) <= PROJECT_CONTAINER_LIMITS.jsonBytes)
}

function roots(archive: ProjectFileDirectors, visit: (kind: 'scene' | 'recovery', owner: string, ref: string, contentId: string) => void) {
  for (const item of archive.scenes) {
    for (const v of item.versions) for (const asset of v.content.assetReferences)
      visit('scene', directorRetentionOwner('version', v.sceneId, v.revision), asset.id, asset.contentId)
    for (const r of item.recoveries) for (const asset of r.content.assetReferences)
      visit('recovery', directorRetentionOwner('recovery', r.id), asset.id, asset.contentId)
  }
  for (const output of archive.outputs) {
    const hash = workbenchFingerprint(output.exportId), owner = `director-output:${hash}`
    visit('scene', owner, 'output', output.contentId)
    for (const asset of output.snapshot.scene.assetReferences) visit('scene', owner, `texture:${asset.id}`, asset.contentId)
    if (output.thumbnail) visit('scene', `director-preview:${hash}`, 'thumbnail', output.thumbnail.contentId)
  }
}

function checkBlobs(store: SqliteWorkbenchOperations, archive: ProjectFileDirectors) {
  for (const b of archive.originals) {
    const actual = store.getContent(b.contentId)
    check(actual && actual.id === b.contentId && actual.relativePath === `blobs/${b.contentId}` && actual.sha256 === b.sha256 &&
      actual.sizeBytes === b.sizeBytes && actual.mimeType === b.mimeType && actual.contentKind === (b.mimeType === 'video/mp4' ? 'video' : 'image'))
  }
}

function snapshot(db: DatabaseSync): ProjectFileDirectors {
  assertSettled(db)
  const store = new SqliteWorkbenchOperations(db, () => new Date().toISOString())
  const docs = new Map<string, DirectorDocument>()
  const lease = db.prepare("SELECT 1 FROM workbench_content_roots WHERE owner_kind IN ('scene','operation') AND owner_id=? LIMIT 1")
  for (const r of db.prepare('SELECT * FROM director_scenes ORDER BY id LIMIT 1001').all()) {
    const id = String(r.id)
    check(docs.size < 1000 && !lease.get(directorRetentionOwner('texture-import', id)))
    const content = workbenchJson<DirectorSceneContent>(r.content_json)
    check(content.title === r.title && content.cameras.length === r.camera_count && content.objects.length === r.object_count && content.shots.length === r.shot_count)
    docs.set(id, { scene: { id, revision: Number(r.revision), content, createdAt: String(r.created_at), updatedAt: String(r.updated_at),
      ...(r.deleted_at === null ? {} : { deletedAt: String(r.deleted_at) }),
      ...(r.derived_from_json === null ? {} : { derivedFrom: workbenchJson<NonNullable<DirectorDocument['scene']['derivedFrom']>>(r.derived_from_json) }) }, versions: [], recoveries: [] })
  }
  // The interactive listDirectorVersions deliberately truncates at 100.
  for (const r of db.prepare('SELECT * FROM director_scene_versions ORDER BY scene_id,revision').iterate()) {
    const sceneId = String(r.scene_id), doc = docs.get(sceneId); check(doc)
    doc.versions.push({ sceneId, revision: Number(r.revision), content: workbenchJson(r.content_json), savedAt: String(r.saved_at) })
  }
  for (const r of db.prepare('SELECT * FROM director_recoveries ORDER BY id').iterate()) {
    const sceneId = String(r.scene_id), doc = docs.get(sceneId); check(doc)
    doc.recoveries.push({ id: String(r.id), sceneId, clientId: String(r.client_id), revision: Number(r.revision), baseRevision: Number(r.base_revision),
      content: workbenchJson(r.content_json), createdAt: String(r.created_at), updatedAt: String(r.updated_at) })
  }
  for (const r of db.prepare('SELECT * FROM director_scene_previews').iterate()) {
    const doc = docs.get(String(r.scene_id)); check(doc)
    doc.preview = { sceneRevision: Number(r.scene_revision), frame: Number(r.frame), dataUrl: String(r.data_url) }
  }
  const outputs: DirectorOutput[] = []
  for (const r of db.prepare(`SELECT o.*, json_extract(w.private_json,'$.originals.thumbnailId') AS thumbnail_id, w.id AS job
      FROM director_output_sources o LEFT JOIN workbench_operations w ON o.export_id=w.id AND w.kind='director_render' ORDER BY o.export_id`).iterate()) {
    const exportId = String(r.export_id), contentId = String(r.content_id), original = store.getContent(contentId)
    const thumb = store.getRoot({ ownerKind: 'scene', ownerId: `director-preview:${workbenchFingerprint(exportId)}`, referenceId: 'thumbnail' })
    check(original && (r.job === null || (thumb && r.thumbnail_id === thumb.id)))
    outputs.push({ exportId, contentId, sizeBytes: original.sizeBytes, snapshot: workbenchJson(r.snapshot_json), createdAt: String(r.created_at),
      ...(thumb ? { thumbnail: { contentId: thumb.id, sha256: thumb.sha256, mimeType: thumb.mimeType, sizeBytes: thumb.sizeBytes } } : {}) })
  }
  const result = inspectDirectors([...docs.values()], outputs)
  checkBlobs(store, result)
  roots(result, (ownerKind, ownerId, referenceId, id) => check(store.getRoot({ ownerKind, ownerId, referenceId })?.id === id))
  return result
}

export async function readDirectorProject(directory: string): Promise<ProjectFileDirectors> {
  const db = await open(directory, true)
  try { db.exec('BEGIN'); return snapshot(db) } finally { db.close() }
}

export async function directorProjectSignature(directory: string) {
  // Recovery checkpoints, discards and output publications do not bump director_state.
  return createHash('sha256').update(JSON.stringify(await readDirectorProject(directory))).digest('hex')
}

function install(db: DatabaseSync, archive: ProjectFileDirectors, store: SqliteWorkbenchOperations) {
  const scene = db.prepare(`INSERT INTO director_scenes(id,revision,title,search_text,content_json,derived_from_json,
    object_count,camera_count,shot_count,duration_seconds,created_at,updated_at,deleted_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`)
  const version = db.prepare('INSERT INTO director_scene_versions(scene_id,revision,content_json,saved_at) VALUES(?,?,?,?)')
  const recovery = db.prepare(`INSERT INTO director_recoveries(id,scene_id,client_id,revision,base_revision,content_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)`)
  const preview = db.prepare('INSERT INTO director_scene_previews(scene_id,scene_revision,frame,data_url) VALUES(?,?,?,?)')
  for (const item of archive.scenes) {
    const { scene: s, preview: p } = item, c = s.content
    scene.run(s.id, s.revision, c.title, c.title.normalize('NFKC').toLocaleLowerCase('en-US'), canonicalWorkbenchJson(c), s.derivedFrom ? canonicalWorkbenchJson(s.derivedFrom) : null,
      c.objects.length, c.cameras.length, c.shots.length, c.timeline.frameCount / c.timeline.fps, s.createdAt, s.updatedAt, s.deletedAt ?? null)
    for (const v of item.versions) version.run(s.id, v.revision, canonicalWorkbenchJson(v.content), v.savedAt)
    for (const r of item.recoveries) recovery.run(r.id, s.id, r.clientId, r.revision, r.baseRevision, canonicalWorkbenchJson(r.content), r.createdAt, r.updatedAt)
    if (p) preview.run(s.id, p.sceneRevision, p.frame, p.dataUrl)
  }
  const output = db.prepare('INSERT INTO director_output_sources(export_id,content_id,snapshot_json,created_at) VALUES(?,?,?,?)')
  for (const o of archive.outputs) output.run(o.exportId, o.contentId, canonicalWorkbenchJson(o.snapshot), o.createdAt)
  roots(archive, (ownerKind, ownerId, referenceId, contentId) => {
    check(!store.getRoot({ ownerKind, ownerId, referenceId }))
    store.retainRoot({ ownerKind, ownerId, referenceId, contentId })
  })
  check(db.prepare('UPDATE director_state SET revision=revision+1 WHERE singleton=1').run().changes === 1)
}

/** No job recreation, receipt replay or duplicate library publication. Verify
 * bytes before taking the writer lock; recheck all metadata within it. */
export async function restoreDirectorProject(directory: string, archive: ProjectFileDirectors, resume: boolean) {
  const db = await open(directory, false)
  try {
    const store = new SqliteWorkbenchOperations(db, () => new Date().toISOString())
    const managed = new ManagedContentStore(directory, {
      async workbench<K extends WorkbenchStoreMethod>(request: WorkbenchStoreRequest<K>) {
        check(request.type === 'getManagedContent' && 'id' in request.input && typeof request.input.id === 'string')
        return store.getContent(request.input.id) as WorkbenchStoreResult<K>
      },
    })
    for (const b of archive.originals) await managed.resolve(b.contentId)
    db.exec('BEGIN IMMEDIATE')
    const existing = snapshot(db)
    checkBlobs(store, archive)
    if (existing.scenes.length) check(resume && same(existing, archive))
    else if (archive.scenes.length) {
      check(!db.prepare("SELECT 1 FROM director_receipts UNION ALL SELECT 1 FROM workbench_operations WHERE kind='director_render' LIMIT 1").get())
      install(db, archive, store)
      check(same(snapshot(db), archive))
    }
    db.exec('COMMIT')
  } finally { db.close() } // SQLite rolls back an uncommitted staging transaction.
}
