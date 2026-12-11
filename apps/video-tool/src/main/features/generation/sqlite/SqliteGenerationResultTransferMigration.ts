import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

/**
 * Generalized ALTER TABLE: create new, copy, drop old, rename new, restore
 * indexes/triggers/views, foreign_key_check, commit. Never rename the old table:
 * dependent FKs must continue to name generation_runs/artifacts.
 */
export const GENERATION_DATABASE_SCHEMA_V16_SQL = `
CREATE TABLE generation_runs_v16 (
  id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
  workflow_id TEXT NOT NULL CHECK (length(trim(workflow_id)) > 0),
  node_id TEXT NOT NULL CHECK (length(trim(node_id)) > 0),
  media_kind TEXT NOT NULL CHECK (media_kind IN ('text', 'image', 'video', 'audio')),
  status TEXT NOT NULL CHECK (
    status IN ('accepted', 'preparing', 'prepared', 'submitting', 'submission_unknown',
      'queued', 'running', 'finalizing', 'succeeded', 'failed', 'cancelled', 'interrupted')
  ),
  revision INTEGER NOT NULL CHECK (revision >= 0),
  submission_sequence INTEGER NOT NULL CHECK (submission_sequence >= 0),
  event_sequence INTEGER NOT NULL DEFAULT 0 CHECK (event_sequence >= 0),
  command_id TEXT NOT NULL UNIQUE CHECK (length(trim(command_id)) > 0),
  command_fingerprint TEXT NOT NULL CHECK (length(command_fingerprint) > 0),
  input_snapshot_json TEXT NOT NULL CHECK (json_valid(input_snapshot_json)),
  configuration_snapshot_json TEXT NOT NULL CHECK (json_valid(configuration_snapshot_json)),
  graph_snapshot_json TEXT CHECK (graph_snapshot_json IS NULL OR json_valid(graph_snapshot_json)),
  retry_mode TEXT CHECK (retry_mode IS NULL OR retry_mode IN ('current_node_configuration', 'same_snapshot')),
  retry_source_run_id TEXT,
  submitted_by TEXT NOT NULL CHECK (submitted_by IN ('user', 'retry', 'recovery')),
  expected_node_revision INTEGER NOT NULL CHECK (expected_node_revision >= 0),
  error_json TEXT CHECK (error_json IS NULL OR json_valid(error_json)),
  cancellation_reason TEXT CHECK (cancellation_reason IS NULL OR cancellation_reason IN ('shutdown', 'superseded', 'user')),
  interruption_reason TEXT,
  legacy_source_json TEXT CHECK (legacy_source_json IS NULL OR json_valid(legacy_source_json)),
  accepted_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  output_summary_json TEXT CHECK (output_summary_json IS NULL OR json_valid(output_summary_json)),
  legacy_workflow_projection INTEGER NOT NULL DEFAULT 0 CHECK (legacy_workflow_projection IN (0, 1)),
  progress_json TEXT CHECK (progress_json IS NULL OR json_valid(progress_json)),
  purpose TEXT NOT NULL DEFAULT 'generation' CHECK (purpose IN ('generation', 'asset_adoption', 'result_transfer')),
  owner_json TEXT CHECK (owner_json IS NULL OR json_valid(owner_json)),
  transfer_source_json TEXT CHECK (transfer_source_json IS NULL OR json_valid(transfer_source_json)),
  FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE RESTRICT,
  CHECK (
    (status IN ('cancelled', 'failed', 'interrupted', 'succeeded') AND completed_at IS NOT NULL) OR
    (status NOT IN ('cancelled', 'failed', 'interrupted', 'succeeded') AND completed_at IS NULL)
  ),
  CHECK ((status = 'failed' AND error_json IS NOT NULL) OR status <> 'failed'),
  CHECK ((retry_mode IS NULL AND retry_source_run_id IS NULL) OR (retry_mode IS NOT NULL AND retry_source_run_id IS NOT NULL)),
  UNIQUE (id, workflow_id),
  UNIQUE (id, workflow_id, node_id),
  UNIQUE (id, workflow_id, node_id, media_kind),
  UNIQUE (id, workflow_id, node_id, submission_sequence, accepted_at)
) STRICT;
INSERT INTO generation_runs_v16 (
  id, workflow_id, node_id, media_kind, status, revision, submission_sequence, event_sequence,
  command_id, command_fingerprint, input_snapshot_json, configuration_snapshot_json, graph_snapshot_json,
  retry_mode, retry_source_run_id, submitted_by, expected_node_revision, error_json, cancellation_reason,
  interruption_reason, legacy_source_json, accepted_at, updated_at, completed_at, output_summary_json,
  legacy_workflow_projection, progress_json, purpose, owner_json
)
SELECT id, workflow_id, node_id, media_kind, status, revision, submission_sequence, event_sequence,
  command_id, command_fingerprint, input_snapshot_json, configuration_snapshot_json, graph_snapshot_json,
  retry_mode, retry_source_run_id, submitted_by, expected_node_revision, error_json, cancellation_reason,
  interruption_reason, legacy_source_json, accepted_at, updated_at, completed_at, output_summary_json,
  legacy_workflow_projection, progress_json, purpose, owner_json
FROM generation_runs;
DROP TABLE generation_runs;
ALTER TABLE generation_runs_v16 RENAME TO generation_runs;

CREATE TABLE artifacts_v16 (
  id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
  workflow_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  media_kind TEXT NOT NULL CHECK (media_kind IN ('text', 'image', 'video', 'audio')),
  role TEXT NOT NULL CHECK (length(trim(role)) > 0),
  output_index INTEGER NOT NULL CHECK (output_index >= 0),
  is_primary INTEGER NOT NULL CHECK (is_primary IN (0, 1)),
  availability TEXT NOT NULL CHECK (availability IN ('available', 'missing', 'quarantined')),
  locator_kind TEXT NOT NULL CHECK (locator_kind IN ('controlled_local', 'inline_text', 'provider_asset', 'remote_reference')),
  locator_value TEXT NOT NULL CHECK (length(locator_value) > 0),
  locator_expires_at TEXT,
  content_identity TEXT NOT NULL CHECK (length(trim(content_identity)) > 0),
  metadata_json TEXT NOT NULL CHECK (json_valid(metadata_json)),
  created_at TEXT NOT NULL,
  legacy_projection INTEGER NOT NULL DEFAULT 0 CHECK (legacy_projection IN (0, 1)),
  origin TEXT NOT NULL DEFAULT 'provider_generation'
    CHECK (origin IN ('provider_generation', 'uploaded_asset', 'transferred_generation')),
  FOREIGN KEY (run_id, workflow_id, node_id, media_kind)
    REFERENCES generation_runs(id, workflow_id, node_id, media_kind) ON DELETE RESTRICT,
  UNIQUE (id, run_id, workflow_id, node_id)
) STRICT;
INSERT INTO artifacts_v16 SELECT * FROM artifacts;
DROP TABLE artifacts;
ALTER TABLE artifacts_v16 RENAME TO artifacts;
`

const quoteIdentifier = (name: string): string => `"${name.replaceAll('"', '""')}"`

export const rebuildGenerationResultTransferTables = (database: DatabaseSync): void => {
  // Only read sqlite_schema. Custom indexes, triggers and views survive the rebuild too.
  const objects = database
    .prepare(`
    SELECT type, name, sql FROM sqlite_schema WHERE sql IS NOT NULL AND (
      type IN ('trigger', 'view') OR (type = 'index' AND tbl_name IN ('generation_runs', 'artifacts'))
    ) ORDER BY CASE type WHEN 'index' THEN 0 WHEN 'view' THEN 1 ELSE 2 END, rowid
  `)
    .all() as { type: 'index' | 'trigger' | 'view'; name: string; sql: string }[]
  for (const object of objects) {
    if (object.type !== 'index') database.exec(`DROP ${object.type.toUpperCase()} ${quoteIdentifier(object.name)}`)
  }
  database.exec(GENERATION_DATABASE_SCHEMA_V16_SQL)
  for (const object of objects) database.exec(object.sql)
}

export const GENERATION_DATABASE_SCHEMA_V16_MIGRATION = Object.freeze({
  version: 16,
  name: 'transferred_generation_result_versions',
  checksum: createHash('sha256')
    .update(GENERATION_DATABASE_SCHEMA_V16_SQL)
    .update('restore-index-trigger-view-v1')
    .digest('hex'),
  sql: '',
  disableForeignKeys: true,
  apply: rebuildGenerationResultTransferTables,
})
