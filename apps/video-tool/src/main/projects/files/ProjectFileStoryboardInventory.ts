import { DatabaseSync } from 'node:sqlite'
import { generationStoragePaths } from '../../features/generation/sqlite/GenerationStoragePaths'
import { readGenerationStorePointer } from '../../features/generation/sqlite/GenerationStoragePointer'
import { unsupported } from './ProjectFileLibrary'

// An output link is a local index, not a transferable execution permission. Only
// accept links reconstructible from the frozen cell recipe and a saved original.
function outputLinks(db: DatabaseSync) {
  const links = db.prepare(`SELECT l.*, g.command_id, g.cell_id,
    EXISTS(SELECT 1 FROM storyboard_cell_versions v
      JOIN artifacts a ON a.id=v.source_artifact_id AND a.run_id=l.run_id
        AND a.workflow_id=l.workflow_id AND a.node_id=l.node_id AND a.availability='available'
      JOIN workbench_managed_content m ON m.id=json_extract(v.version_json,'$.mediaSource.contentId')
        AND m.content_kind=a.media_kind AND a.content_identity IN (m.content_hash,'sha256:' || m.content_hash)
      WHERE v.cell_id=g.cell_id AND v.source_run_id=l.run_id AND v.origin='generation'
        AND json_extract(v.version_json,'$.mediaSource.mediaKind')=r.media_kind
        AND json_extract(v.version_json,'$.mediaSource.availability')='available'
        AND EXISTS(SELECT 1 FROM json_each(g.view_json,'$.versionIds') WHERE value=v.id)
        AND json_extract(v.version_json,'$.frozenInputId')=g.command_id
        AND json_extract(v.version_json,'$.sourceArtifactId')=a.id
        AND json_extract(v.version_json,'$.sourceRunId')=l.run_id) AS saved
    FROM storyboard_output_links l
    LEFT JOIN generation_runs r ON r.id=l.run_id AND r.workflow_id=l.workflow_id AND r.node_id=l.node_id
      AND json_extract(r.owner_json,'$.kind')='canvas' AND json_extract(r.owner_json,'$.workflowId')=l.workflow_id
      AND json_extract(r.owner_json,'$.nodeId')=l.node_id
      AND r.status IN ('succeeded','failed','cancelled','interrupted')
      AND EXISTS(SELECT 1 FROM generation_execution_scopes scope WHERE scope.id=l.workflow_id
        AND scope.kind='canvas' AND scope.workspace_item_id=json_extract(r.owner_json,'$.workspaceItemId'))
    LEFT JOIN storyboard_generation_requests g ON g.command_id=r.command_id AND g.run_id=l.run_id
      AND g.book_id=l.book_id AND g.row_id=l.row_id AND g.execution_scope_id=l.workflow_id
      AND json_extract(g.frozen_input_json,'$.canvasBinding.workflowId')=l.workflow_id
      AND json_extract(g.frozen_input_json,'$.canvasBinding.nodeId')=l.node_id
      AND json_extract(g.frozen_input_json,'$.canvasBinding.workflowRevision')=r.expected_node_revision
      AND json_extract(g.frozen_input_json,'$.mediaKind')=r.media_kind
      AND json_extract(g.frozen_input_json,'$.canvasBinding.workspaceItemId')=json_extract(r.owner_json,'$.workspaceItemId')
    ORDER BY l.book_id,l.row_id,l.workflow_id,l.node_id,l.run_id`).all()
  if (links.some(link => !link.saved)) throw unsupported()
  return links
}

export async function privateStoryboardInventory(directory: string) {
  const paths = generationStoragePaths(directory), pointer = await readGenerationStorePointer(paths)
  if (pointer && pointer.store !== 'sqlite') throw unsupported()
  const db = new DatabaseSync(pointer?.databasePath ?? paths.databasePath, { readOnly: true })
  try {
    db.exec('BEGIN')
    const rows = db.prepare(`SELECT b.id, b.revision, b.deleted_at,
      (SELECT count(*) FROM storyboard_cell_versions v JOIN storyboard_cells c ON c.id=v.cell_id WHERE c.book_id=b.id) AS versions,
      (SELECT count(*) FROM storyboard_shot_snapshots s WHERE s.book_id=b.id) AS shots,
      (SELECT count(*) FROM storyboard_generation_requests g WHERE g.book_id=b.id) AS recipes,
      EXISTS(SELECT 1 FROM storyboard_generation_requests g WHERE g.book_id=b.id AND g.state NOT IN ('succeeded','failed','cancelled')) AS pending
      FROM storyboard_books b ORDER BY b.id LIMIT 1001`).all()
    if (rows.length > 1000 || rows.some(r => r.deleted_at !== null || r.pending)) throw unsupported()
    const links = outputLinks(db)
    return rows.map(r => ({ bookId: String(r.id), revision: Number(r.revision), versions: Number(r.versions),
      snapshots: Number(r.shots) + Number(r.recipes), links: links.filter(link => link.book_id === r.id) }))
  } finally { db.close() }
}
