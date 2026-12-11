import { createHash } from 'node:crypto'

/** Independent historical content: no rows or fabricated success events enter generation_runs. */
export const IMPORTED_RESULT_SCHEMA_V11_SQL = `
CREATE TABLE workbench_imported_snapshots (
  id TEXT PRIMARY KEY, workflow_id TEXT NOT NULL, workspace_item_id TEXT NOT NULL, source_node_id TEXT NOT NULL,
  operation_id TEXT NOT NULL, media_kind TEXT NOT NULL CHECK(media_kind IN ('text','image','video','audio')),
  snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json)), published INTEGER NOT NULL DEFAULT 0 CHECK(published IN (0,1)),
  created_at TEXT NOT NULL,
  FOREIGN KEY(operation_id) REFERENCES workbench_operations(id) ON DELETE RESTRICT
) STRICT;
CREATE INDEX workbench_imported_snapshot_owner_idx ON workbench_imported_snapshots(workflow_id,published,created_at,id);
CREATE INDEX workbench_imported_snapshot_operation_idx ON workbench_imported_snapshots(operation_id,published,id);
CREATE TABLE workbench_imported_outputs (
  id TEXT PRIMARY KEY, snapshot_id TEXT NOT NULL, ordinal INTEGER NOT NULL CHECK(ordinal>=0), content_id TEXT,
  FOREIGN KEY(snapshot_id) REFERENCES workbench_imported_snapshots(id) ON DELETE CASCADE,
  FOREIGN KEY(content_id) REFERENCES workbench_managed_content(id) ON DELETE RESTRICT,
  UNIQUE(snapshot_id,ordinal)
) STRICT;
CREATE INDEX workbench_imported_output_content_idx ON workbench_imported_outputs(content_id);
`
export const IMPORTED_RESULT_SCHEMA_V11_MIGRATION = Object.freeze({ version: 11, name: 'independent_imported_result_snapshots', checksum: createHash('sha256').update(IMPORTED_RESULT_SCHEMA_V11_SQL).digest('hex'), sql: IMPORTED_RESULT_SCHEMA_V11_SQL })
