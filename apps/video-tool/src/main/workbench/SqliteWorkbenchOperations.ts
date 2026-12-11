import type { DatabaseSync } from 'node:sqlite'
import { libraryContentKind, libraryIdentity, libraryName, libraryRevision, WorkbenchInputError } from '../../shared/workbench/libraryValidation'
import type { ManagedWorkbenchContent, WorkbenchOperation, WorkbenchStoreCalls } from './WorkbenchStoreContracts'
import { canonicalWorkbenchJson, managedContentFromRow, operationFromRow, type WorkbenchRow } from './SqliteWorkbenchRecords'

const OPERATION_KINDS: readonly WorkbenchOperation['kind'][] = ['library_import', 'library_upload', 'library_item', 'library_text', 'library_selection', 'project_import', 'project_export', 'canvas_template', 'template_save', 'template_import', 'template_export', 'director_render', 'director_reference', 'create_generation', 'chat_audio_lyrics', 'chat_audio_cover', 'chat_audio_materialize', 'chat_result_canvas_transfer', 'storyboard_canvas_create', 'storyboard_canvas_add', 'storyboard_cover']

/** Called exclusively within the existing generation worker's serialized transaction. */
export class SqliteWorkbenchOperations {
  constructor(private readonly database: DatabaseSync, private readonly now: () => string) {}

  begin(value: WorkbenchStoreCalls['beginOperation']['input']): WorkbenchOperation {
    libraryIdentity(value.id)
    if (!OPERATION_KINDS.includes(value.kind) || !/^[a-f0-9]{64}$/u.test(value.fingerprint)) throw new WorkbenchInputError('invalid_operation', 'Invalid workbench operation.')
    const previous = this.get(value.id)
    if (previous) {
      if (previous.kind !== value.kind || previous.fingerprint !== value.fingerprint) throw new WorkbenchInputError('operation_conflict', 'This operation identity was already used with different input.')
      return previous
    }
    const createdAt = this.now()
    this.database.prepare('INSERT INTO workbench_operations(id,kind,fingerprint,state,private_json,result_json,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,1,?,?)').run(
      value.id, value.kind, value.fingerprint, libraryIdentity(value.state), canonicalWorkbenchJson(value.privateData), canonicalWorkbenchJson(value.publicResult), createdAt, createdAt,
    )
    return this.get(value.id)!
  }
  get(id: string): WorkbenchOperation | undefined {
    const row = this.database.prepare('SELECT * FROM workbench_operations WHERE id=?').get(libraryIdentity(id)) as WorkbenchRow | undefined
    return row ? operationFromRow(row) : undefined
  }
  list(value: WorkbenchStoreCalls['listOperations']['input']): readonly WorkbenchOperation[] {
    if (!Array.isArray(value.kinds) || value.kinds.length < 1 || value.kinds.length > OPERATION_KINDS.length || value.kinds.some((kind) => !OPERATION_KINDS.includes(kind))) throw new WorkbenchInputError('invalid_operation_kind', 'Invalid workbench operation filter.')
    const limit = Math.min(500, Math.max(1, libraryRevision(value.limit ?? 100)))
    const stateFilter = value.state === undefined ? '' : ' AND state=?'
    if (value.cursor && (!Number.isFinite(Date.parse(value.cursor.updatedAt)) || !value.cursor.updatedAt.endsWith('Z'))) throw new WorkbenchInputError('invalid_operation_cursor', 'Invalid operation cursor.')
    const cursorFilter = value.cursor ? ' AND (updated_at < ? OR (updated_at = ? AND id > ?))' : ''
    const rows = this.database.prepare(`SELECT * FROM workbench_operations WHERE kind IN (${value.kinds.map(() => '?').join(',')})${stateFilter}${cursorFilter} ORDER BY updated_at DESC,id LIMIT ?`).all(...value.kinds, ...(value.state === undefined ? [] : [libraryIdentity(value.state)]), ...(value.cursor ? [value.cursor.updatedAt, value.cursor.updatedAt, libraryIdentity(value.cursor.id)] : []), limit) as WorkbenchRow[]
    return rows.map(operationFromRow)
  }
  update(value: WorkbenchStoreCalls['updateOperation']['input']): WorkbenchOperation {
    const result = this.database.prepare('UPDATE workbench_operations SET state=?,private_json=?,result_json=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?').run(
      libraryIdentity(value.state), canonicalWorkbenchJson(value.privateData), canonicalWorkbenchJson(value.publicResult), this.now(), libraryIdentity(value.id), libraryRevision(value.expectedRevision),
    )
    if (Number(result.changes) !== 1) throw new WorkbenchInputError('operation_revision_conflict', 'The operation has changed. Read its current result before retrying.')
    return this.get(value.id)!
  }
  getContent(id: string): ManagedWorkbenchContent | undefined {
    const row = this.database.prepare('SELECT * FROM workbench_managed_content WHERE id=?').get(libraryIdentity(id)) as WorkbenchRow | undefined
    return row ? managedContentFromRow(row) : undefined
  }
  putContent(content: ManagedWorkbenchContent): ManagedWorkbenchContent {
    if (!/^[a-f0-9]{64}$/u.test(content.sha256) || !/^blobs\/[a-f0-9]{64}\.[a-z0-9]{1,12}$/u.test(content.relativePath) || !content.relativePath.startsWith(`blobs/${content.sha256}.`) || !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/iu.test(content.mimeType)) throw new WorkbenchInputError('invalid_content', 'Invalid managed content locator.')
    libraryIdentity(content.id); libraryContentKind(content.contentKind); libraryRevision(content.sizeBytes); libraryName(content.originalName)
    const existing = this.database.prepare('SELECT * FROM workbench_managed_content WHERE id=? OR (content_hash=? AND mime_type=?)').all(content.id, content.sha256, content.mimeType) as WorkbenchRow[]
    if (existing.length) {
      if (existing.length !== 1 || existing[0]?.content_hash !== content.sha256 || existing[0]?.mime_type !== content.mimeType || Number(existing[0]?.size_bytes) !== content.sizeBytes || existing[0]?.relative_path !== content.relativePath || existing[0]?.content_kind !== content.contentKind) throw new WorkbenchInputError('content_identity_conflict', 'Managed content identity does not match its bytes.')
      return managedContentFromRow(existing[0]!)
    }
    this.database.prepare('INSERT INTO workbench_managed_content(id,content_hash,mime_type,content_kind,relative_path,size_bytes,original_name,created_at) VALUES(?,?,?,?,?,?,?,?)').run(content.id, content.sha256, content.mimeType, content.contentKind, content.relativePath, content.sizeBytes, content.originalName, this.now())
    return this.getContent(content.id)!
  }
  getRoot(root: WorkbenchStoreCalls['getManagedRoot']['input']): ManagedWorkbenchContent | undefined {
    if (!['library', 'project', 'template', 'recovery', 'scene', 'operation', 'storyboard', 'storyboard_snapshot'].includes(root.ownerKind)) throw new WorkbenchInputError('invalid_retention_root', 'Invalid content owner kind.')
    const row = this.database.prepare('SELECT c.* FROM workbench_content_roots r JOIN workbench_managed_content c ON c.id=r.content_id WHERE r.owner_kind=? AND r.owner_id=? AND r.reference_id=?').get(root.ownerKind, libraryIdentity(root.ownerId), libraryIdentity(root.referenceId)) as WorkbenchRow | undefined
    return row ? managedContentFromRow(row) : undefined
  }
  retainRoot(root: WorkbenchStoreCalls['retainContentRoot']['input']): void {
    if (!['library', 'project', 'template', 'recovery', 'scene', 'operation', 'storyboard', 'storyboard_snapshot'].includes(root.ownerKind)) throw new WorkbenchInputError('invalid_retention_root', 'Invalid content owner kind.')
    libraryIdentity(root.ownerId); libraryIdentity(root.referenceId); libraryIdentity(root.contentId)
    if (!this.getContent(root.contentId)) throw new WorkbenchInputError('invalid_retention_root', 'The content to retain is missing.')
    this.database.prepare('INSERT INTO workbench_content_roots(owner_kind,owner_id,reference_id,content_id) VALUES(?,?,?,?) ON CONFLICT(owner_kind,owner_id,reference_id) DO UPDATE SET content_id=excluded.content_id').run(root.ownerKind, root.ownerId, root.referenceId, root.contentId)
  }
  replaceRoots(value: WorkbenchStoreCalls['replaceRoots']['input']): void {
    if (!['library', 'project', 'template', 'recovery', 'scene', 'operation', 'storyboard', 'storyboard_snapshot'].includes(value.ownerKind) || !Array.isArray(value.roots) || value.roots.length > 100_000) throw new WorkbenchInputError('invalid_retention_root', 'Invalid content retention roots.')
    libraryIdentity(value.ownerId)
    const seen = new Set<string>()
    for (const root of value.roots) {
      libraryIdentity(root.contentId); libraryIdentity(root.referenceId)
      if (seen.has(root.referenceId) || !this.getContent(root.contentId)) throw new WorkbenchInputError('invalid_retention_root', 'A retained content identity is missing or duplicated.')
      seen.add(root.referenceId)
    }
    this.database.prepare('DELETE FROM workbench_content_roots WHERE owner_kind=? AND owner_id=?').run(value.ownerKind, value.ownerId)
    const insert = this.database.prepare('INSERT INTO workbench_content_roots(owner_kind,owner_id,reference_id,content_id) VALUES(?,?,?,?)')
    for (const root of value.roots) insert.run(value.ownerKind, value.ownerId, root.referenceId, root.contentId)
  }
  listRoots(): readonly ManagedWorkbenchContent[] {
    return (this.database.prepare('SELECT DISTINCT c.* FROM workbench_managed_content c JOIN workbench_content_roots r ON r.content_id=c.id ORDER BY c.id').all() as WorkbenchRow[]).map(managedContentFromRow)
  }
  consent(value: WorkbenchStoreCalls['publicUploadConsent']['input']): boolean {
    libraryIdentity(value.connectionId)
    if (!/^[a-f0-9]{64}$/u.test(value.endpointFingerprint)) throw new WorkbenchInputError('invalid_consent', 'A verified connection fingerprint is required.')
    if (value.accept === true) this.database.prepare('INSERT INTO workbench_public_upload_consents(connection_id,endpoint_fingerprint,accepted_at) VALUES(?,?,?) ON CONFLICT(connection_id) DO UPDATE SET endpoint_fingerprint=excluded.endpoint_fingerprint,accepted_at=excluded.accepted_at').run(value.connectionId, value.endpointFingerprint, this.now())
    const row = this.database.prepare('SELECT endpoint_fingerprint FROM workbench_public_upload_consents WHERE connection_id=?').get(value.connectionId)
    return row?.endpoint_fingerprint === value.endpointFingerprint
  }
}
