import { captureAnimationArchive, restoreAnimationArchive } from './AnimationArchiveStore'
import type { DatabaseSync } from 'node:sqlite'
import { markAuthoritativeCasRefusal } from '../persistence/AuthoritativeCasRefusal'
import { createHash } from 'node:crypto'
import type { AnimationContent, AnimationDocument, AnimationRender, AnimationVersion } from '../../shared/animation/contracts'
import { AnimationError, animationIdentity, parseAnimationContent } from '../../shared/animation/model'
import { canonicalWorkbenchJson, workbenchFingerprint } from '../workbench/SqliteWorkbenchRecords'
import type { AnimationStoreCalls, AnimationStoreRequest } from './AnimationStore'
import { AnimationLifecycleStore } from './AnimationLifecycleStore'
import { setTitleFadeIn } from '../../shared/animation/animationEdits'
import { markAuthoritativePreflightRefusal } from '../persistence/AuthoritativePreflightRefusal'

/** Called only by the existing SQLite worker inside its write transaction. */
export function dispatchAnimationStore(database: DatabaseSync, now: () => string, request: AnimationStoreRequest): unknown {
  return new SqliteAnimationStore(database, now).execute(request)
}
export class SqliteAnimationStore {
  constructor(private readonly db: DatabaseSync, private readonly now: () => string) {}
  execute(request: AnimationStoreRequest): unknown {
    const lifecycle = new AnimationLifecycleStore(this.db, this.now)
    switch (request.type) {
      case 'archiveRevision': return workbenchFingerprint(captureAnimationArchive(this.db, this.now()))
      case 'archiveSnapshot': return captureAnimationArchive(this.db, this.now())
      case 'archiveRestore': return restoreAnimationArchive(this.db, this.now(), request.input)
      case 'list': return this.db.prepare('SELECT id FROM animation_documents WHERE deleted_at IS NULL ORDER BY updated_at DESC,id').all().map((row) => this.require(String(row.id)))
      case 'listCatalog': return lifecycle.catalog(request.input)
      case 'editorLease': return lifecycle.lease(request.input)
      case 'setProjects': return lifecycle.setProjects(request.input)
      case 'deletionImpact': return lifecycle.impact(request.input.animationId)
      case 'trash': case 'restoreTrashed': return lifecycle.lifecycle(request.type, request.input)
      case 'purge': return lifecycle.purge(request.input)
      case 'rename': return this.receipt(request.input.operationId, request, () => {
        const current = this.require(request.input.animationId); this.expected(current, request.input.expectedRevision); lifecycle.assertEditorAllowed(current.id)
        return this.persist(current, parseAnimationContent({ ...current.content, title: request.input.title }))
      })
      case 'duplicate': return this.receipt(request.input.operationId, request, () => {
        const source = this.require(request.input.animationId); this.expected(source, request.input.expectedRevision)
        const id = `animation-${workbenchFingerprint(['animation-copy', request.input.operationId]).slice(0, 32)}`, content = parseAnimationContent({ ...source.content, title: request.input.title ?? `${source.content.title} (copy)` }), at = this.now()
        this.checkAssets(content)
        this.db.prepare('INSERT INTO animation_documents(id,revision,content_json,created_at,updated_at) VALUES(?,1,?,?,?)').run(id, canonicalWorkbenchJson(content), at, at)
        this.version(id, 1, content, at); return this.require(id)
      })
      case 'get': return this.get(request.input.animationId)
      case 'create': lifecycle.assertNotPurged(request.input.animationId); return this.receipt(request.input.operationId, request, () => {
        const id = animationIdentity(request.input.animationId), content = parseAnimationContent(request.input.content), at = this.now()
        if (this.get(id)) throw new AnimationError('animation_identity_conflict', 'An animation already uses this identity.')
        this.checkAssets(content)
        this.db.prepare('INSERT INTO animation_documents(id,revision,content_json,created_at,updated_at) VALUES(?,1,?,?,?)').run(id, canonicalWorkbenchJson(content), at, at)
        this.version(id, 1, content, at); return this.require(id)
      })
      case 'save': lifecycle.assertNotPurged(request.input.animationId); return this.receipt(request.input.operationId, request, () => {
        const current = this.require(request.input.animationId)
        this.expected(current, request.input.expectedRevision)
        lifecycle.assertEditorAllowed(current.id, request.input.editorId)
        return this.persist(current, parseAnimationContent(request.input.content))
      })
      case 'saveFade': return this.receipt(request.input.operationId, request, () => {
        const current = this.require(request.input.animationId)
        lifecycle.assertEditorAllowed(current.id)
        const base = this.db.prepare('SELECT content_json FROM animation_versions WHERE animation_id=? AND revision=?').get(current.id, request.input.expectedRevision)
        if (!base) throw markAuthoritativeCasRefusal(new AnimationError('animation_revision_conflict', 'The base version is unavailable. Re-read the editable animation.', '$.expectedRevision'), 'animation')
        const original = parseAnimationContent(JSON.parse(String(base.content_json)))
        let content: AnimationContent
        try { content = setTitleFadeIn(original, current.content, request.input.edit) }
        catch (error) {
          if (error instanceof AnimationError && error.code === 'animation_revision_conflict') throw markAuthoritativeCasRefusal(error, 'animation')
          if (error instanceof AnimationError && error.code === 'animation_fade_invalid') throw markAuthoritativePreflightRefusal(error, 'animation', error.path)
          throw error
        }
        return this.persist(current, content)
      })
      case 'versions': return this.db.prepare('SELECT * FROM animation_versions WHERE animation_id=? ORDER BY revision DESC LIMIT 1000').all(animationIdentity(request.input.animationId)).map((row) => ({ animationId: String(row.animation_id), revision: Number(row.revision), content: parseAnimationContent(JSON.parse(String(row.content_json))), createdAt: String(row.created_at) } satisfies AnimationVersion))
      case 'restore': return this.receipt(request.input.operationId, request, () => {
        const current = this.require(request.input.animationId)
        this.expected(current, request.input.expectedRevision)
        lifecycle.assertEditorAllowed(current.id, request.input.editorId)
        const version = this.db.prepare('SELECT content_json FROM animation_versions WHERE animation_id=? AND revision=?').get(current.id, request.input.sourceRevision)
        if (!version) throw new AnimationError('animation_version_missing', 'The requested source version is unavailable.')
        return this.persist(current, parseAnimationContent(JSON.parse(String(version.content_json))))
      })
      case 'renderGet': return this.render(request.input.renderId)
      case 'reviewInterrupted': {
        const render = this.render(request.input.renderId)
        if (!render) throw new AnimationError('animation_export_missing', 'The animation render is unavailable.')
        if (render.state === 'cancelled' && render.error === 'animation_interrupted_reviewed') return render
        if (render.state !== 'interrupted' || render.updatedAt !== request.input.expectedUpdatedAt) throw new AnimationError('animation_render_changed', 'The render changed. Read its current state before confirming interruption.')
        const reviewed: AnimationRender = { ...render, state: 'cancelled', error: 'animation_interrupted_reviewed', updatedAt: this.now() }
        this.db.prepare('UPDATE animation_renders SET record_json=?,updated_at=? WHERE id=?').run(canonicalWorkbenchJson(reviewed), reviewed.updatedAt, reviewed.id)
        return reviewed
      }
      case 'renderPut': {
        const render = request.input.render, id = animationIdentity(render.id), current = this.render(id)
        const document = this.require(render.animationId)
        if (!current) { this.expected(document, render.sourceRevision); lifecycle.assertEditorAllowed(document.id, request.input.editorId) }
        const old = this.db.prepare('SELECT request_fingerprint FROM animation_renders WHERE id=?').get(id)
        if (old && old.request_fingerprint !== request.input.requestFingerprint) throw new AnimationError('animation_operation_conflict', 'This export identity belongs to a different snapshot.')
        const frozen = (value: AnimationRender) => workbenchFingerprint([value.id, value.animationId, value.sourceRevision, value.sourceHash, value.environment, value.environmentSnapshot ?? null, value.format, value.frame ?? 0, value.snapshot, value.totalFrames, value.createdAt])
        if (current && frozen(current) !== frozen(render)) throw new AnimationError('animation_export_snapshot_conflict', 'A render cannot change its accepted source, environment or frame snapshot.')
        if (current && ['succeeded', 'cancelled', 'failed', 'interrupted'].includes(current.state) && render.state !== current.state) throw new AnimationError('animation_export_terminal', 'A completed export cannot be restarted under the same identity.')
        const snapshot = parseAnimationContent(render.snapshot)
        this.retain(`animation-render:${id}`, snapshot)
        this.db.prepare('INSERT INTO animation_renders(id,animation_id,request_fingerprint,record_json,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET record_json=excluded.record_json,updated_at=excluded.updated_at').run(id, render.animationId, request.input.requestFingerprint, canonicalWorkbenchJson({ ...render, snapshot }), render.updatedAt)
        return render
      }
      case 'renders': return this.renderRows(request.input.animationId)
      case 'rendersForEntry': {
        const entryId = animationIdentity(request.input.entryId), archive = this.hasTable('animation_render_archives')
        return this.db.prepare(`SELECT record_json FROM animation_renders WHERE json_extract(record_json,'$.entryId')=? AND json_extract(record_json,'$.state')='succeeded'${archive ? " UNION ALL SELECT record_json FROM animation_render_archives WHERE json_extract(record_json,'$.entryId')=? AND json_extract(record_json,'$.state')='succeeded'" : ''}`).all(entryId, ...(archive ? [entryId] : [])).map(row => JSON.parse(String(row.record_json)) as AnimationRender).sort((a, b) => a.id.localeCompare(b.id))
      }
      case 'recover': {
        if (this.hasTable('animation_editor_leases')) this.db.prepare('DELETE FROM animation_editor_leases').run()
        let count = 0
        for (const row of this.db.prepare('SELECT id,record_json FROM animation_renders').all()) {
          const value = JSON.parse(String(row.record_json)) as AnimationRender
          if (['succeeded', 'failed', 'cancelled', 'interrupted'].includes(value.state)) continue
          this.db.prepare('UPDATE animation_renders SET record_json=?,updated_at=? WHERE id=?').run(canonicalWorkbenchJson({ ...value, state: 'interrupted', error: 'animation_app_restarted', updatedAt: this.now() }), this.now(), String(row.id)); count++
        }
        return count
      }
      default: throw new AnimationError('animation_store_method_invalid', 'The animation storage action is unavailable.')
    }
  }
  private get(id: string): AnimationDocument | undefined {
    const row = this.db.prepare('SELECT * FROM animation_documents WHERE id=?').get(animationIdentity(id))
    return row ? { id: String(row.id), revision: Number(row.revision), content: parseAnimationContent(JSON.parse(String(row.content_json))), createdAt: String(row.created_at), updatedAt: String(row.updated_at), ...(row.deleted_at ? { deletedAt: String(row.deleted_at) } : {}) } : undefined
  }
  private require(id: string): AnimationDocument { const doc = this.get(id); if (!doc || doc.deletedAt) throw new AnimationError('animation_missing', 'The animation is unavailable.'); return doc }
  private expected(doc: AnimationDocument, revision: number): void { if (!Number.isSafeInteger(revision) || revision !== doc.revision) throw markAuthoritativeCasRefusal(new AnimationError('animation_revision_conflict', 'The animation changed. Re-read the current version before merging your draft.'), 'animation') }
  private persist(current: AnimationDocument, content: AnimationDocument['content']): AnimationDocument {
    const at = this.now(); this.checkAssets(content)
    this.db.prepare('UPDATE animation_documents SET revision=revision+1,content_json=?,updated_at=? WHERE id=? AND revision=?').run(canonicalWorkbenchJson(content), at, current.id, current.revision)
    this.version(current.id, current.revision + 1, content, at)
    return this.require(current.id)
  }
  private version(id: string, revision: number, content: AnimationDocument['content'], at: string): void {
    this.db.prepare('INSERT INTO animation_versions(animation_id,revision,content_json,created_at) VALUES(?,?,?,?)').run(id, revision, canonicalWorkbenchJson(content), at)
    this.retain(`animation:${id}:${revision}`, content)
  }
  private checkAssets(content: AnimationDocument['content']): void {
    for (const asset of content.assets) {
      const row = this.db.prepare('SELECT content_hash,mime_type FROM workbench_managed_content WHERE id=?').get(asset.contentId)
      if (!row || row.content_hash !== asset.sha256 || row.mime_type !== asset.mimeType) throw new AnimationError('animation_asset_missing', 'An animation asset no longer matches its managed original.')
    }
  }
  private retain(ownerId: string, content: AnimationDocument['content']): void {
    for (const asset of content.assets) this.db.prepare("INSERT INTO workbench_content_roots(owner_kind,owner_id,reference_id,content_id) VALUES('project',?,?,?) ON CONFLICT(owner_kind,owner_id,reference_id) DO UPDATE SET content_id=excluded.content_id").run(ownerId, asset.id, asset.contentId)
  }
  private hasTable(name: string): boolean { return !!this.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(name) }
  private renderRows(animationId: string): readonly AnimationRender[] { return this.db.prepare(`SELECT record_json FROM animation_renders WHERE animation_id=?${this.hasTable('animation_render_archives') ? ' UNION ALL SELECT record_json FROM animation_render_archives WHERE animation_id=?' : ''}`).all(animationIdentity(animationId), ...(this.hasTable('animation_render_archives') ? [animationId] : [])).map(row => JSON.parse(String(row.record_json)) as AnimationRender).sort((a,b)=> b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id)) }
  private render(id: string): AnimationRender | undefined { const valid = animationIdentity(id), row = this.db.prepare('SELECT record_json FROM animation_renders WHERE id=?').get(valid) ?? (this.hasTable('animation_render_archives') ? this.db.prepare('SELECT record_json FROM animation_render_archives WHERE id=?').get(valid) : undefined); return row ? JSON.parse(String(row.record_json)) as AnimationRender : undefined }
  private receipt<T>(operationId: string, value: unknown, apply: () => T): T {
    animationIdentity(operationId)
    const fingerprint = workbenchFingerprint(value), existing = this.db.prepare('SELECT fingerprint,result_json FROM animation_receipts WHERE operation_id=?').get(operationId)
    if (existing) {
      if (existing.fingerprint !== fingerprint) throw new AnimationError('animation_operation_conflict', 'This operation identity already has different input.')
      const result = JSON.parse(String(existing.result_json)) as T
      if (result && typeof result === 'object' && 'id' in result && 'content' in result && typeof result.id === 'string') new AnimationLifecycleStore(this.db, this.now).assertNotPurged(result.id)
      return result
    }
    const result = apply()
    this.db.prepare('INSERT INTO animation_receipts(operation_id,fingerprint,result_json,created_at) VALUES(?,?,?,?)').run(operationId, fingerprint, canonicalWorkbenchJson(result), this.now())
    return result
  }
}
export const animationSourceHash = (source: string): string => createHash('sha256').update(source).digest('hex')
