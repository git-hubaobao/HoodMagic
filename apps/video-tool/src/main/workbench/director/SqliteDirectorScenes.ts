import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import type { DirectorRecovery, DirectorRecoveryChoice, DirectorRecoverySave, DirectorScene, DirectorSceneContent, DirectorScenePage, DirectorSceneQuery, DirectorSceneSave, DirectorSceneVersion } from '../../../shared/workbench/director'
import { DirectorInputError, directorIdentity, directorOperationId, directorRecord, directorRevision, parseDirectorSceneContent, parseDirectorSceneQuery, parseDirectorScenePreview } from '../../../shared/workbench/directorValidation'
import { canonicalWorkbenchJson, workbenchFingerprint, workbenchJson, type WorkbenchRow } from '../SqliteWorkbenchRecords'
import { SqliteWorkbenchOperations } from '../SqliteWorkbenchOperations'
import type { DirectorStoreCalls } from './DirectorStoreContracts'
import { nativeDomainPreflight } from '../../persistence/NativeDomainPreflight'
import { pushInSelectedDirectorShot } from '../../../shared/workbench/directorEdits'

const searchText = (value: string) => value.normalize('NFKC').toLocaleLowerCase('en-US')
export const directorRetentionOwner = (kind: string, id: string, revision?: number): string => `director:${workbenchFingerprint([kind, id, revision ?? null])}`

/** Runs inside the existing worker's transaction. Receipts, scene revisions, saved
 * versions and content roots are committed together, never in separate IPC calls. */
export class SqliteDirectorScenes {
  private readonly roots: SqliteWorkbenchOperations
  constructor(private readonly database: DatabaseSync, private readonly now: () => string) { this.roots = new SqliteWorkbenchOperations(database, now) }

  recoverTextureImports(input: Record<string, never>): number {
    directorRecord(input, [])
    // Startup precedes any renderer editor. Durable scene versions, recoveries,
    // queued exports and projects each retain their own independent content roots.
    // Only the exact temporary owners of known scene IDs are released here.
    const rows = this.database.prepare('SELECT id FROM director_scenes').all()
    const remove = this.database.prepare("DELETE FROM workbench_content_roots WHERE owner_kind IN ('scene','operation') AND owner_id=?")
    let removed = 0
    for (const row of rows) removed += Number(remove.run(directorRetentionOwner('texture-import', String(row.id))).changes)
    return removed
  }

  get(id: string): DirectorScene | undefined {
    const row = this.database.prepare('SELECT * FROM director_scenes WHERE id=?').get(directorIdentity(id)) as WorkbenchRow | undefined
    if (!row) return undefined
    const derived = row.derived_from_json === null ? undefined : this.derived(workbenchJson(row.derived_from_json))
    return { id: String(row.id), revision: directorRevision(row.revision), content: parseDirectorSceneContent(workbenchJson(row.content_json)), createdAt: String(row.created_at), updatedAt: String(row.updated_at), ...(row.deleted_at === null ? {} : { deletedAt: String(row.deleted_at) }), ...(derived ? { derivedFrom: derived } : {}) }
  }
  require(id: string, includeDeleted = false): DirectorScene {
    const scene = this.get(id)
    if (!scene || scene.deletedAt && !includeDeleted) throw new DirectorInputError('director_scene_unavailable', 'The scene is missing or in the recycle bin.')
    return scene
  }
  list(input: DirectorSceneQuery): DirectorScenePage {
    const query = parseDirectorSceneQuery(input)
    const revision = Number(this.database.prepare('SELECT revision FROM director_state WHERE singleton=1').get()!.revision)
    const { cursor: _cursor, ...base } = query, fingerprint = workbenchFingerprint(base)
    let offset = 0
    if (query.cursor) {
      let cursor: Record<string, unknown>
      try { cursor = directorRecord(JSON.parse(Buffer.from(query.cursor, 'base64url').toString('utf8')), ['revision', 'fingerprint', 'offset']) } catch { throw new DirectorInputError('director_cursor_invalid', 'The scene page cursor is invalid.') }
      if (cursor.revision !== revision || cursor.fingerprint !== fingerprint) throw new DirectorInputError('director_page_changed', 'The scene list changed. Refresh before loading more scenes.')
      offset = directorRevision(cursor.offset)
    }
    const where = [query.trash ? 'deleted_at IS NOT NULL' : 'deleted_at IS NULL'], params: SQLInputValue[] = []
    if (query.search?.trim()) { where.push("search_text LIKE ? ESCAPE '\\'"); params.push(`%${searchText(query.search.trim()).replace(/[\\%_]/gu, '\\$&')}%`) }
    const filter = where.join(' AND ')
    const total = Number(this.database.prepare(`SELECT COUNT(*) AS count FROM director_scenes WHERE ${filter}`).get(...params)!.count)
    const rows = this.database.prepare(`SELECT id,revision,title,coalesce(json_array_length(content_json,'$.desk.project.objects'),object_count) AS object_count,camera_count,shot_count,coalesce(json_extract(content_json,'$.desk.project.timeline.durationSec'),duration_seconds) AS duration_seconds,created_at,updated_at,deleted_at FROM director_scenes WHERE ${filter} ORDER BY updated_at DESC,id LIMIT ? OFFSET ?`).all(...params, query.limit!, offset) as WorkbenchRow[]
    const items = rows.map((row) => ({ ...this.preview(String(row.id), Number(row.revision)), id: String(row.id), revision: Number(row.revision), title: String(row.title), objectCount: Number(row.object_count), cameraCount: Number(row.camera_count), shotCount: Number(row.shot_count), durationSeconds: Number(row.duration_seconds), createdAt: String(row.created_at), updatedAt: String(row.updated_at), ...(row.deleted_at === null ? {} : { deletedAt: String(row.deleted_at) }) }))
    return { items, total, revision, ...(offset + items.length < total ? { nextCursor: Buffer.from(JSON.stringify({ revision, fingerprint, offset: offset + items.length })).toString('base64url') } : {}) }
  }
  create(input: DirectorStoreCalls['createDirectorScene']['input']): DirectorScene {
    directorRecord(input, ['operationId', 'sceneId', 'content', 'derivedFrom'])
    const content = parseDirectorSceneContent(input.content), sceneId = directorIdentity(input.sceneId)
    const derived = input.derivedFrom === undefined ? undefined : this.derived(input.derivedFrom)
    return this.receipt(input.operationId, ['create', sceneId, content, derived ?? null], () => {
      if (this.get(sceneId)) throw new DirectorInputError('director_identity_conflict', 'A scene already owns this identity.')
      this.checkOriginals(content)
      const now = this.now()
      this.database.prepare('INSERT INTO director_scenes(id,revision,title,search_text,content_json,derived_from_json,object_count,camera_count,shot_count,duration_seconds,created_at,updated_at) VALUES(?,1,?,?,?,?,?,?,?,?,?,?)').run(sceneId, content.title, searchText(content.title), canonicalWorkbenchJson(content), derived ? canonicalWorkbenchJson(derived) : null, content.objects.length, content.cameras.length, content.shots.length, content.timeline.frameCount / content.timeline.fps, now, now)
      this.version(sceneId, 1, content); this.bump()
      return this.require(sceneId)
    })
  }
  save(input: DirectorSceneSave): DirectorScene {
    directorRecord(input, ['operationId', 'sceneId', 'expectedRevision', 'content', 'recovery', 'preview'])
    const content = parseDirectorSceneContent(input.content)
    const preview = input.preview === undefined ? undefined : parseDirectorScenePreview(input.preview)
    if (preview && preview.frame >= content.timeline.frameCount) throw new DirectorInputError('director_preview_invalid', 'The scene preview time is outside its document.')
    return this.receipt(input.operationId, ['save', input.sceneId, input.expectedRevision, content, input.recovery ?? null, ...(preview ? [preview] : [])], () => {
      const current = this.require(input.sceneId); this.expected(current, input.expectedRevision)
      if (current.content.desk && workbenchFingerprint({...current.content,desk:null,title:null})!==workbenchFingerprint({...content,desk:null,title:null}))
        throw new DirectorInputError('director_scene_version_unsupported','Cannot apply classic commands to an Agentic project.')
      if (!!current.content.desk !== !!content.desk || !!current.content.stage !== !!content.stage) throw new DirectorInputError('director_scene_version_unsupported', 'Convert in a copy.')
      for (const original of current.content.objects) {
        if (!original.locked) continue
        const changed = content.objects.find(item => item.id === original.id)
        if (!changed || changed.locked && canonicalWorkbenchJson({ ...original, name: changed.name, visible: changed.visible }) !== canonicalWorkbenchJson(changed)) throw new DirectorInputError('director_object_locked', 'Unlock before editing.')
      }
      if (input.recovery) {
        directorRecord(input.recovery, ['id', 'expectedRevision'])
        const recovery = this.recovery(input.recovery.id)
        if (!recovery || recovery.sceneId !== current.id || recovery.revision !== directorRevision(input.recovery.expectedRevision)) throw new DirectorInputError('director_recovery_conflict', 'The recovery copy changed. Both versions are preserved.')
      }
      const saved = this.persist(current, content)
      if (preview) this.database.prepare('INSERT INTO director_scene_previews(scene_id,scene_revision,frame,data_url) VALUES(?,?,?,?) ON CONFLICT(scene_id) DO UPDATE SET scene_revision=excluded.scene_revision,frame=excluded.frame,data_url=excluded.data_url').run(saved.id, saved.revision, preview.frame, preview.dataUrl)
      if (input.recovery) this.removeRecovery(input.recovery.id)
      return saved
    })
  }
  pushInShot(input: DirectorStoreCalls['pushInDirectorShot']['input']): DirectorScene {
    return this.receipt(input.operationId, ['slow-push-in', input], () => {
      const current = nativeDomainPreflight('director', () => this.require(input.sceneId), '$.sceneId')
      const base = this.database.prepare('SELECT content_json FROM director_scene_versions WHERE scene_id=? AND revision=?').get(current.id, directorRevision(input.expectedRevision))
      const pending = this.database.prepare('SELECT 1 FROM director_recoveries WHERE scene_id=? LIMIT 1').get(current.id)
      const content = nativeDomainPreflight('director', () => {
        if (current.content.desk) throw new DirectorInputError('director_scene_version_unsupported','Use desk_shot on an Agentic camera object.')
        if (!base || pending) throw new DirectorInputError('director_scene_conflict', 'The source version is unavailable or a recovery draft exists. Resolve it and reread the scene before editing.')
        return pushInSelectedDirectorShot(parseDirectorSceneContent(workbenchJson(base.content_json)), current.content, input.shotId)
      }, '$.edits[0].shotId')
      return this.persist(current, content)
    })
  }
  purge(input: DirectorStoreCalls['purgeDirectorScene']['input']): DirectorStoreCalls['purgeDirectorScene']['result'] {
    directorRecord(input, ['operationId','sceneId','expectedRevision'])
    return this.receipt(input.operationId, ['purge', input], () => {
      const scene = this.require(input.sceneId, true)
      this.expected(scene, input.expectedRevision)
      if (!scene.deletedAt) throw new DirectorInputError('director_purge_requires_trash', 'Move the scene to trash first.')
      const id = scene.id
      for (const row of this.database.prepare('SELECT id FROM director_recoveries WHERE scene_id=?').all(id)) this.removeRecovery(String(row.id))
      for (const row of this.database.prepare('SELECT revision FROM director_scene_versions WHERE scene_id=?').all(id))
        this.roots.replaceRoots({ownerKind:'scene',ownerId:directorRetentionOwner('version',id,Number(row.revision)),roots:[]})
      this.database.prepare("DELETE FROM workbench_content_roots WHERE owner_kind IN ('scene','operation') AND owner_id=?").run(directorRetentionOwner('texture-import',id))
      this.database.prepare('DELETE FROM director_scene_previews WHERE scene_id=?').run(id)
      this.database.prepare('DELETE FROM director_scene_versions WHERE scene_id=?').run(id)
      // Retain request fingerprints but never replay deleted scene data.
      this.database.prepare("UPDATE director_receipts SET result_json=json_object('purged',1) WHERE json_extract(result_json,'$.id')=? OR json_extract(result_json,'$.sceneId')=?").run(id,id)
      this.database.prepare('DELETE FROM director_scenes WHERE id=?').run(id)
      this.bump()
      return {sceneId:id, deleted:true as const}
    })
  }
  trash(input: DirectorStoreCalls['trashDirectorScene']['input']): DirectorScene {
    directorRecord(input, ['operationId', 'sceneId', 'expectedRevision', 'restore'])
    if (typeof input.restore !== 'boolean') throw new DirectorInputError('director_input_invalid', 'Choose whether to restore this scene.')
    return this.receipt(input.operationId, ['trash', input], () => {
      const current = this.require(input.sceneId, true); this.expected(current, input.expectedRevision)
      const deletedAt = input.restore ? null : this.now()
      this.database.prepare('UPDATE director_scenes SET revision=revision+1,deleted_at=?,updated_at=? WHERE id=?').run(deletedAt, this.now(), current.id)
      // Trash is reversible and retains the immutable versions, drafts and textures.
      this.version(current.id, current.revision + 1, current.content); this.bump()
      return this.require(current.id, true)
    })
  }
  recoveries(sceneId: string): readonly DirectorRecovery[] {
    this.require(sceneId, true)
    return (this.database.prepare('SELECT * FROM director_recoveries WHERE scene_id=? ORDER BY updated_at DESC,id').all(sceneId) as WorkbenchRow[]).map((row) => this.recoveryRow(row))
  }
  checkpoint(input: DirectorRecoverySave): DirectorRecovery {
    directorRecord(input, ['operationId', 'sceneId', 'clientId', 'expectedRevision', 'baseRevision', 'content'])
    const content = parseDirectorSceneContent(input.content), clientId = directorIdentity(input.clientId)
    return this.receipt(input.operationId, ['checkpoint', input.sceneId, clientId, input.expectedRevision, input.baseRevision, content], () => {
      const scene = this.require(input.sceneId)
      if (directorRevision(input.baseRevision) > scene.revision) throw new DirectorInputError('director_revision_conflict', 'The recovery copy refers to an unknown saved version.')
      const row = this.database.prepare('SELECT * FROM director_recoveries WHERE scene_id=? AND client_id=?').get(scene.id, clientId) as WorkbenchRow | undefined
      const previous = row ? this.recoveryRow(row) : undefined
      if ((previous?.revision ?? 0) !== directorRevision(input.expectedRevision)) throw new DirectorInputError('director_recovery_conflict', 'A newer recovery copy already exists. It was not overwritten.')
      this.checkOriginals(content)
      const id = previous?.id ?? `recovery-${workbenchFingerprint([scene.id, clientId])}`, now = this.now(), revision = (previous?.revision ?? 0) + 1
      this.database.prepare('INSERT INTO director_recoveries(id,scene_id,client_id,revision,base_revision,content_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,base_revision=excluded.base_revision,content_json=excluded.content_json,updated_at=excluded.updated_at').run(id, scene.id, clientId, revision, input.baseRevision, canonicalWorkbenchJson(content), previous?.createdAt ?? now, now)
      this.retain('recovery', directorRetentionOwner('recovery', id), content)
      this.adoptTextureImports(scene.id, content)
      return this.recovery(id)!
    })
  }
  restoreRecovery(input: DirectorRecoveryChoice): DirectorScene {
    return this.choice(input, 'restore-recovery', (scene, recovery) => { const saved = this.persist(scene, recovery.content); this.removeRecovery(recovery.id); return saved })
  }
  discardRecovery(input: DirectorRecoveryChoice): void { this.choice(input, 'discard-recovery', (_scene, recovery) => { this.removeRecovery(recovery.id); return null }) }
  versions(sceneId: string): readonly DirectorSceneVersion[] {
    this.require(sceneId, true)
    return (this.database.prepare('SELECT * FROM director_scene_versions WHERE scene_id=? ORDER BY revision DESC LIMIT 100').all(sceneId) as WorkbenchRow[]).map((row) => ({ sceneId, revision: Number(row.revision), content: parseDirectorSceneContent(workbenchJson(row.content_json)), savedAt: String(row.saved_at) }))
  }
  restoreVersion(input: DirectorStoreCalls['restoreDirectorVersion']['input']): DirectorScene {
    directorRecord(input, ['operationId', 'sceneId', 'expectedRevision', 'sourceRevision'])
    return this.receipt(input.operationId, ['restore-version', input], () => {
      const scene = this.require(input.sceneId); this.expected(scene, input.expectedRevision)
      const row = this.database.prepare('SELECT content_json FROM director_scene_versions WHERE scene_id=? AND revision=?').get(scene.id, directorRevision(input.sourceRevision))
      if (!row) throw new DirectorInputError('director_version_unavailable', 'The selected scene version does not exist.')
      return this.persist(scene, parseDirectorSceneContent(workbenchJson(row.content_json)))
    })
  }

  private preview(sceneId: string, revision: number): { preview?: import('../../../shared/workbench/director').DirectorScenePreview } {
    const row = this.database.prepare('SELECT frame,data_url FROM director_scene_previews WHERE scene_id=? AND scene_revision=?').get(sceneId, revision)
    return row ? { preview: parseDirectorScenePreview({ frame: Number(row.frame), dataUrl: String(row.data_url) }) } : {}
  }
  private persist(current: DirectorScene, content: DirectorSceneContent): DirectorScene {
    this.checkOriginals(content)
    this.database.prepare('UPDATE director_scenes SET revision=revision+1,title=?,search_text=?,content_json=?,object_count=?,camera_count=?,shot_count=?,duration_seconds=?,updated_at=? WHERE id=?').run(content.title, searchText(content.title), canonicalWorkbenchJson(content), content.objects.length, content.cameras.length, content.shots.length, content.timeline.frameCount / content.timeline.fps, this.now(), current.id)
    this.version(current.id, current.revision + 1, content); this.bump()
    return this.require(current.id)
  }
  private version(sceneId: string, revision: number, content: DirectorSceneContent): void {
    this.database.prepare('INSERT INTO director_scene_versions(scene_id,revision,content_json,saved_at) VALUES(?,?,?,?)').run(sceneId, revision, canonicalWorkbenchJson(content), this.now())
    this.retain('scene', directorRetentionOwner('version', sceneId, revision), content)
    this.adoptTextureImports(sceneId, content)
  }
  private adoptTextureImports(sceneId: string, content: DirectorSceneContent): void {
    const owner = directorRetentionOwner('texture-import', sceneId)
    const remove = this.database.prepare("DELETE FROM workbench_content_roots WHERE owner_kind IN ('scene','operation') AND owner_id=? AND content_id=?")
    for (const asset of content.assetReferences) remove.run(owner, asset.contentId)
  }
  private retain(ownerKind: 'scene' | 'recovery', ownerId: string, content: DirectorSceneContent): void { this.roots.replaceRoots({ ownerKind, ownerId, roots: content.assetReferences.map((asset) => ({ contentId: asset.contentId, referenceId: asset.id })) }) }
  private checkOriginals(content: DirectorSceneContent): void {
    for (const asset of content.assetReferences) {
      const original = this.roots.getContent(asset.contentId)
      if (!original || original.contentKind !== 'image' || original.sha256 !== asset.sha256 || original.sizeBytes !== asset.sizeBytes || original.mimeType !== asset.mimeType) throw new DirectorInputError('director_asset_unavailable', 'A scene texture original is missing or has a different identity.')
    }
  }
  private expected(scene: DirectorScene, revision: number): void { if (scene.revision !== directorRevision(revision)) throw new DirectorInputError('director_revision_conflict', 'The saved scene changed. Your draft has not overwritten it.') }
  private recovery(id: string): DirectorRecovery | undefined { const row = this.database.prepare('SELECT * FROM director_recoveries WHERE id=?').get(directorIdentity(id)) as WorkbenchRow | undefined; return row ? this.recoveryRow(row) : undefined }
  private recoveryRow(row: WorkbenchRow): DirectorRecovery { return { id: String(row.id), sceneId: String(row.scene_id), clientId: String(row.client_id), revision: Number(row.revision), baseRevision: Number(row.base_revision), content: parseDirectorSceneContent(workbenchJson(row.content_json)), createdAt: String(row.created_at), updatedAt: String(row.updated_at) } }
  private removeRecovery(id: string): void { this.database.prepare('DELETE FROM director_recoveries WHERE id=?').run(id); this.roots.replaceRoots({ ownerKind: 'recovery', ownerId: directorRetentionOwner('recovery', id), roots: [] }) }
  private choice<T>(input: DirectorRecoveryChoice, kind: string, apply: (scene: DirectorScene, recovery: DirectorRecovery) => T): T {
    directorRecord(input, ['operationId', 'sceneId', 'recoveryId', 'expectedRecoveryRevision', 'expectedSceneRevision'])
    return this.receipt(input.operationId, [kind, input], () => {
      const scene = this.require(input.sceneId); this.expected(scene, input.expectedSceneRevision)
      const recovery = this.recovery(input.recoveryId)
      if (!recovery || recovery.sceneId !== scene.id || recovery.revision !== directorRevision(input.expectedRecoveryRevision)) throw new DirectorInputError('director_recovery_conflict', 'The selected recovery copy changed. Read it again before deciding.')
      return apply(scene, recovery)
    })
  }
  private receipt<T>(operationId: string, input: unknown, apply: () => T): T {
    directorOperationId(operationId)
    const fingerprint = workbenchFingerprint(input)
    const previous = this.database.prepare('SELECT fingerprint,result_json FROM director_receipts WHERE operation_id=?').get(operationId)
    if (previous) { if (previous.fingerprint !== fingerprint) throw new DirectorInputError('director_operation_conflict', 'This operation identity belongs to a different scene action.'); if (previous.result_json === '{"purged":1}') throw new DirectorInputError('director_scene_unavailable', 'Scene permanently deleted.'); return workbenchJson<T>(previous.result_json) }
    const result = apply()
    this.database.prepare('INSERT INTO director_receipts(operation_id,fingerprint,result_json,created_at) VALUES(?,?,?,?)').run(operationId, fingerprint, canonicalWorkbenchJson(result), this.now())
    return result
  }
  private derived(input: unknown): NonNullable<DirectorScene['derivedFrom']> {
    const value = directorRecord(input, ['sceneId', 'sceneRevision', 'exportId'])
    return { sceneId: directorIdentity(value.sceneId), sceneRevision: directorRevision(value.sceneRevision), exportId: directorOperationId(value.exportId) }
  }
  private bump(): void { this.database.prepare('UPDATE director_state SET revision=revision+1 WHERE singleton=1').run() }
}
