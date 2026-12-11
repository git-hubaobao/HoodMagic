import { createHash } from 'node:crypto'

export const GENERATION_DATABASE_SCHEMA_V2_SQL = `
ALTER TABLE materialization_journal RENAME TO materialization_journal_v1;

CREATE TABLE materialization_journal (
  operation_id TEXT PRIMARY KEY,
  workflow_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending', 'files_committed', 'completed', 'failed')),
  artifacts_json TEXT NOT NULL DEFAULT '[]',
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error_code TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

INSERT INTO materialization_journal(
  operation_id, workflow_id, run_id, node_id, operation, state, artifacts_json,
  attempts, last_error_code, created_at, updated_at
)
SELECT operation_id, workflow_id, run_id, node_id, operation, 'completed', '[]',
       attempts, NULL, created_at, updated_at
FROM materialization_journal_v1;

DROP TABLE materialization_journal_v1;

CREATE INDEX materialization_journal_state_idx
  ON materialization_journal(state, updated_at, operation_id);
`

export const GENERATION_DATABASE_SCHEMA_V3_SQL = `
CREATE TABLE provider_task_routing_snapshots (
  run_id TEXT PRIMARY KEY,
  workflow_id TEXT NOT NULL,
  snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json)),
  FOREIGN KEY (run_id) REFERENCES provider_bindings(run_id) ON DELETE RESTRICT,
  UNIQUE (run_id, workflow_id)
) STRICT;

CREATE INDEX provider_task_routing_snapshots_workflow_idx
  ON provider_task_routing_snapshots(workflow_id, run_id);
`

export const GENERATION_DATABASE_SCHEMA_V5_SQL = `
ALTER TABLE generation_runs
  ADD COLUMN output_summary_json TEXT CHECK (output_summary_json IS NULL OR json_valid(output_summary_json));
`

/**
 * Legacy workflow-run JSON is a snapshot-only compatibility source.  Keep its
 * rows in the indexed store for presentation and command ownership evidence,
 * but never hand a non-terminal snapshot to durable recovery.
 */
export const GENERATION_DATABASE_SCHEMA_V6_SQL = `
ALTER TABLE generation_runs
  ADD COLUMN legacy_workflow_projection INTEGER NOT NULL DEFAULT 0
  CHECK (legacy_workflow_projection IN (0, 1));

CREATE INDEX generation_runs_legacy_workflow_active_recovery_idx
  ON generation_runs(updated_at, workflow_id, id)
  WHERE legacy_workflow_projection = 0
    AND status NOT IN ('cancelled', 'failed', 'interrupted', 'succeeded');
`

/** Persist the Main-projected lifecycle/provider progress without retaining provider payloads. */
export const GENERATION_DATABASE_SCHEMA_V7_SQL = `
ALTER TABLE generation_runs
  ADD COLUMN progress_json TEXT CHECK (progress_json IS NULL OR json_valid(progress_json));
`

/** Persist the Main-owned distinction between provider output and adopted source baselines. */
export const GENERATION_DATABASE_SCHEMA_V8_SQL = `
ALTER TABLE generation_runs
  ADD COLUMN purpose TEXT NOT NULL DEFAULT 'generation'
  CHECK (purpose IN ('generation', 'asset_adoption'));

ALTER TABLE artifacts
  ADD COLUMN origin TEXT NOT NULL DEFAULT 'provider_generation'
  CHECK (origin IN ('provider_generation', 'uploaded_asset'));
`

export const GENERATION_DATABASE_SCHEMA_V2_CHECKSUM = createHash('sha256')
  .update(GENERATION_DATABASE_SCHEMA_V2_SQL)
  .digest('hex')
export const GENERATION_DATABASE_SCHEMA_V3_CHECKSUM = createHash('sha256')
  .update(GENERATION_DATABASE_SCHEMA_V3_SQL)
  .digest('hex')
export const GENERATION_DATABASE_SCHEMA_V5_CHECKSUM = createHash('sha256')
  .update(GENERATION_DATABASE_SCHEMA_V5_SQL)
  .digest('hex')
export const GENERATION_DATABASE_SCHEMA_V6_CHECKSUM = createHash('sha256')
  .update(GENERATION_DATABASE_SCHEMA_V6_SQL)
  .digest('hex')
export const GENERATION_DATABASE_SCHEMA_V7_CHECKSUM = createHash('sha256')
  .update(GENERATION_DATABASE_SCHEMA_V7_SQL)
  .digest('hex')
export const GENERATION_DATABASE_SCHEMA_V8_CHECKSUM = createHash('sha256')
  .update(GENERATION_DATABASE_SCHEMA_V8_SQL)
  .digest('hex')
