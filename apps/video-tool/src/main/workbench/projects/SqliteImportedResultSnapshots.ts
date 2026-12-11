import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import { parseImportedResultSnapshot, type ImportedResultSnapshot } from '../../../shared/workbench/importedResults'
import { libraryIdentity, libraryRevision, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { WorkbenchOperation, WorkbenchStoreCalls } from '../WorkbenchStoreContracts'
import { canonicalWorkbenchJson, workbenchFingerprint, workbenchJson, type WorkbenchRow } from '../SqliteWorkbenchRecords'
import { SqliteWorkbenchOperations } from '../SqliteWorkbenchOperations'

const outputRoot = (snapshotId: string, outputId: string): string => `imported:${workbenchFingerprint([snapshotId, outputId])}`
/** Called only inside the existing serialized SQLite worker transaction. */
export class SqliteImportedResultSnapshots {
  private readonly operations: SqliteWorkbenchOperations
  constructor(private readonly database: DatabaseSync, now: () => string) { this.operations = new SqliteWorkbenchOperations(database, now) }

  put(input: WorkbenchStoreCalls['putImportedSnapshots']['input']): void {
    const operation = this.importOperation(input.operationId)
    if (!['allocating', 'prepared', 'publishing'].includes(operation.state)) throw new WorkbenchInputError('invalid_import_phase', 'Imported content can only be prepared before final publication.')
    if (!Array.isArray(input.snapshots) || input.snapshots.length > 50) throw new WorkbenchInputError('import_snapshot_batch_limit', 'Prepare at most 50 result snapshots in one transaction.')
    for (const value of input.snapshots) {
      const snapshot = parseImportedResultSnapshot(value), serialized = canonicalWorkbenchJson(snapshot)
      const previous = this.database.prepare('SELECT operation_id,snapshot_json FROM workbench_imported_snapshots WHERE id=?').get(snapshot.id)
      if (previous) {
        if (previous.operation_id !== operation.id || previous.snapshot_json !== serialized) throw new WorkbenchInputError('imported_identity_conflict', 'An imported snapshot identity already belongs to different immutable content.')
        continue
      }
      for (const output of snapshot.outputs) {
        if (output.content.kind !== 'managed') continue
        const content = this.operations.getContent(output.content.contentId)
        if (!content || content.sha256 !== output.content.sha256 || content.mimeType !== output.content.mimeType || content.sizeBytes !== output.content.sizeBytes || content.contentKind !== output.mediaKind) throw new WorkbenchInputError('imported_content_mismatch', 'An imported result must point to previously verified content of the same media kind.')
      }
      this.database.prepare('INSERT INTO workbench_imported_snapshots(id,workflow_id,workspace_item_id,source_node_id,operation_id,media_kind,snapshot_json,published,created_at) VALUES(?,?,?,?,?,?,?,0,?)').run(snapshot.id, snapshot.workflowId, snapshot.workspaceItemId, snapshot.sourceNodeId, operation.id, snapshot.mediaKind, serialized, snapshot.createdAt)
      const insert = this.database.prepare('INSERT INTO workbench_imported_outputs(id,snapshot_id,ordinal,content_id) VALUES(?,?,?,?)')
      for (const output of snapshot.outputs) {
        insert.run(output.id, snapshot.id, output.index, output.content.kind === 'managed' ? output.content.contentId : null)
        if (output.content.kind === 'managed') this.operations.retainRoot({ ownerKind: 'project', ownerId: snapshot.workspaceItemId, referenceId: outputRoot(snapshot.id, output.id), contentId: output.content.contentId })
      }
    }
  }

  get(input: WorkbenchStoreCalls['getImportedSnapshot']['input']): ImportedResultSnapshot | undefined {
    const parameters: SQLInputValue[] = [libraryIdentity(input.snapshotId)]
    const owner = input.workflowId === undefined ? '' : ' AND workflow_id=?'
    if (input.workflowId !== undefined) parameters.push(libraryIdentity(input.workflowId))
    const row = this.database.prepare(`SELECT snapshot_json FROM workbench_imported_snapshots WHERE id=?${owner}${input.includePrepared === true ? '' : ' AND published=1'}`).get(...parameters)
    return row ? parseImportedResultSnapshot(workbenchJson(row.snapshot_json)) : undefined
  }
  list(input: WorkbenchStoreCalls['listImportedSnapshots']['input']): WorkbenchStoreCalls['listImportedSnapshots']['result'] {
    const limit = input.limit === undefined ? 100 : libraryRevision(input.limit)
    if (limit < 1 || limit > 500) throw new WorkbenchInputError('invalid_page_size', 'Read between 1 and 500 imported snapshots at a time.')
    const clauses = [input.includePrepared === true ? '1=1' : 'published=1'], parameters: SQLInputValue[] = []
    if (input.includePrepared !== true) clauses.push("NOT EXISTS (SELECT 1 FROM workbench_operations publication WHERE publication.id=operation_id AND json_extract(publication.private_json,'$.destination.kind')='current_canvas' AND publication.state<>'indexed')")
    if (input.workflowId !== undefined) { clauses.push('workflow_id=?'); parameters.push(libraryIdentity(input.workflowId)) }
    if (input.operationId !== undefined) { clauses.push('operation_id=?'); parameters.push(libraryIdentity(input.operationId)) }
    if (input.cursor !== undefined) { clauses.push('id>?'); parameters.push(libraryIdentity(input.cursor)) }
    const rows = this.database.prepare(`SELECT id,snapshot_json FROM workbench_imported_snapshots WHERE ${clauses.join(' AND ')} ORDER BY id LIMIT ?`).all(...parameters, limit + 1) as WorkbenchRow[]
    return { items: rows.slice(0, limit).map((row) => parseImportedResultSnapshot(workbenchJson(row.snapshot_json))), ...(rows.length > limit ? { nextCursor: String(rows[limit - 1]!.id) } : {}) }
  }
  commit(input: WorkbenchStoreCalls['commitImportedPublication']['input']): WorkbenchOperation {
    const operation = this.importOperation(input.operationId)
    const publicResult = { workflowId: libraryIdentity(input.publicResult.workflowId), workspaceItemId: libraryIdentity(input.publicResult.workspaceItemId) }
    if (operation.state === 'published') {
      if (canonicalWorkbenchJson(operation.publicResult) !== canonicalWorkbenchJson(publicResult)) throw new WorkbenchInputError('import_publication_conflict', 'This import was already published with different identities.')
      return operation
    }
    if (operation.state !== 'publishing') throw new WorkbenchInputError('invalid_import_phase', 'Only a fully prepared import may be published.')
    const mismatch = this.database.prepare('SELECT 1 FROM workbench_imported_snapshots WHERE operation_id=? AND (workflow_id<>? OR workspace_item_id<>?) LIMIT 1').get(operation.id, publicResult.workflowId, publicResult.workspaceItemId)
    if (mismatch) throw new WorkbenchInputError('import_owner_conflict', 'The prepared results do not belong to the same project publication.')
    const saved = this.operations.update({ id: operation.id, expectedRevision: input.expectedRevision, state: 'published', privateData: operation.privateData, publicResult })
    this.database.prepare('UPDATE workbench_imported_snapshots SET published=1 WHERE operation_id=?').run(operation.id)
    return saved
  }
  discard(operationId: string): number {
    const operation = this.importOperation(operationId)
    if (operation.state === 'published' || this.database.prepare('SELECT 1 FROM workbench_imported_snapshots WHERE operation_id=? AND published=1 LIMIT 1').get(operation.id)) throw new WorkbenchInputError('published_import_cannot_discard', 'A published project must be removed through normal project deletion, not import cleanup.')
    const rows = this.database.prepare('SELECT snapshot_json FROM workbench_imported_snapshots WHERE operation_id=?').all(operation.id) as WorkbenchRow[]
    for (const row of rows) {
      const snapshot = parseImportedResultSnapshot(workbenchJson(row.snapshot_json))
      for (const output of snapshot.outputs) this.database.prepare("DELETE FROM workbench_content_roots WHERE owner_kind='project' AND owner_id=? AND reference_id=?").run(snapshot.workspaceItemId, outputRoot(snapshot.id, output.id))
    }
    const result = this.database.prepare('DELETE FROM workbench_imported_snapshots WHERE operation_id=? AND published=0').run(operation.id)
    return Number(result.changes)
  }
  private importOperation(id: string): WorkbenchOperation {
    const operation = this.operations.get(libraryIdentity(id))
    if (!operation || !['project_import', 'canvas_template', 'chat_audio_materialize', 'director_reference'].includes(operation.kind)) throw new WorkbenchInputError('import_operation_missing', 'The import operation no longer exists.')
    return operation
  }
}
