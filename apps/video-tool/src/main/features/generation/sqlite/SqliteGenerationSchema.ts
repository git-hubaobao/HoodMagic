import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  assertGenerationDatabaseIntegrityLifecycle,
  configureGenerationDatabaseLifecycle,
  migrateGenerationDatabaseLifecycle,
  openGenerationDatabaseLifecycle,
} from './SqliteGenerationDatabaseLifecycle'
import { createGenerationDatabaseMigrationPlan } from './SqliteGenerationMigrationPlan'

export {
  GENERATION_DATABASE_SCHEMA_V2_CHECKSUM,
  GENERATION_DATABASE_SCHEMA_V2_SQL,
  GENERATION_DATABASE_SCHEMA_V3_CHECKSUM,
  GENERATION_DATABASE_SCHEMA_V3_SQL,
  GENERATION_DATABASE_SCHEMA_V5_CHECKSUM,
  GENERATION_DATABASE_SCHEMA_V5_SQL,
  GENERATION_DATABASE_SCHEMA_V6_CHECKSUM,
  GENERATION_DATABASE_SCHEMA_V6_SQL,
  GENERATION_DATABASE_SCHEMA_V7_CHECKSUM,
  GENERATION_DATABASE_SCHEMA_V7_SQL,
  GENERATION_DATABASE_SCHEMA_V8_CHECKSUM,
  GENERATION_DATABASE_SCHEMA_V8_SQL,
} from './SqliteGenerationSchemaMigrations'
export { GENERATION_EVENT_RETENTION_SCHEMA_CHECKSUM as GENERATION_DATABASE_SCHEMA_V4_CHECKSUM } from './SqliteGenerationRetentionSchema'

export const GENERATION_DATABASE_APPLICATION_ID = 0x484d4732
export const GENERATION_DATABASE_SCHEMA_VERSION = 27
export const GENERATION_DATABASE_BUSY_TIMEOUT_MS = 5_000

const terminalRunStatuses = "'cancelled', 'failed', 'interrupted', 'succeeded'"
const terminalEventTypes = "'run.canceled', 'run.cancelled', 'run.failed', 'run.interrupted', 'run.succeeded'"

export const GENERATION_DATABASE_SCHEMA_V1_SQL = `
CREATE TABLE schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  checksum_sha256 TEXT NOT NULL CHECK (length(checksum_sha256) = 64),
  app_version TEXT NOT NULL,
  applied_at TEXT NOT NULL
) STRICT;

CREATE TABLE workflows (
  id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
  runtime_sequence INTEGER NOT NULL DEFAULT 0 CHECK (runtime_sequence >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE generation_runs (
  id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
  workflow_id TEXT NOT NULL CHECK (length(trim(workflow_id)) > 0),
  node_id TEXT NOT NULL CHECK (length(trim(node_id)) > 0),
  media_kind TEXT NOT NULL CHECK (media_kind IN ('text', 'image', 'video', 'audio')),
  status TEXT NOT NULL CHECK (
    status IN (
      'accepted', 'preparing', 'prepared', 'submitting', 'submission_unknown',
      'queued', 'running', 'finalizing', 'succeeded', 'failed', 'cancelled', 'interrupted'
    )
  ),
  revision INTEGER NOT NULL CHECK (revision >= 0),
  submission_sequence INTEGER NOT NULL CHECK (submission_sequence >= 0),
  event_sequence INTEGER NOT NULL DEFAULT 0 CHECK (event_sequence >= 0),
  command_id TEXT NOT NULL UNIQUE CHECK (length(trim(command_id)) > 0),
  command_fingerprint TEXT NOT NULL CHECK (length(command_fingerprint) > 0),
  input_snapshot_json TEXT NOT NULL CHECK (json_valid(input_snapshot_json)),
  configuration_snapshot_json TEXT NOT NULL CHECK (json_valid(configuration_snapshot_json)),
  graph_snapshot_json TEXT CHECK (graph_snapshot_json IS NULL OR json_valid(graph_snapshot_json)),
  retry_mode TEXT CHECK (
    retry_mode IS NULL OR retry_mode IN ('current_node_configuration', 'same_snapshot')
  ),
  retry_source_run_id TEXT,
  submitted_by TEXT NOT NULL CHECK (submitted_by IN ('user', 'retry', 'recovery')),
  expected_node_revision INTEGER NOT NULL CHECK (expected_node_revision >= 0),
  error_json TEXT CHECK (error_json IS NULL OR json_valid(error_json)),
  cancellation_reason TEXT CHECK (
    cancellation_reason IS NULL OR cancellation_reason IN ('shutdown', 'superseded', 'user')
  ),
  interruption_reason TEXT,
  legacy_source_json TEXT CHECK (legacy_source_json IS NULL OR json_valid(legacy_source_json)),
  accepted_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE RESTRICT,
  CHECK (
    (status IN (${terminalRunStatuses}) AND completed_at IS NOT NULL) OR
    (status NOT IN (${terminalRunStatuses}) AND completed_at IS NULL)
  ),
  CHECK ((status = 'failed' AND error_json IS NOT NULL) OR status <> 'failed'),
  CHECK (
    (retry_mode IS NULL AND retry_source_run_id IS NULL) OR
    (retry_mode IS NOT NULL AND retry_source_run_id IS NOT NULL)
  ),
  UNIQUE (id, workflow_id),
  UNIQUE (id, workflow_id, node_id),
  UNIQUE (id, workflow_id, node_id, media_kind),
  UNIQUE (id, workflow_id, node_id, submission_sequence, accepted_at)
) STRICT;

CREATE INDEX generation_runs_node_cursor_idx
  ON generation_runs(workflow_id, node_id, submission_sequence, id);
CREATE INDEX generation_runs_node_recent_idx
  ON generation_runs(workflow_id, node_id, accepted_at DESC, id DESC);
CREATE INDEX generation_runs_workflow_status_idx
  ON generation_runs(workflow_id, status, updated_at, id);
CREATE INDEX generation_runs_active_recovery_idx
  ON generation_runs(updated_at, workflow_id, id)
  WHERE status NOT IN (${terminalRunStatuses});

CREATE TABLE provider_bindings (
  run_id TEXT PRIMARY KEY,
  workflow_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (length(trim(provider)) > 0),
  account_scope TEXT NOT NULL CHECK (length(trim(account_scope)) > 0),
  provider_task_id TEXT NOT NULL CHECK (length(trim(provider_task_id)) > 0),
  bound_at TEXT NOT NULL,
  FOREIGN KEY (run_id, workflow_id)
    REFERENCES generation_runs(id, workflow_id) ON DELETE RESTRICT,
  UNIQUE (provider, account_scope, provider_task_id)
) STRICT;

CREATE INDEX provider_bindings_workflow_idx ON provider_bindings(workflow_id, run_id);

CREATE TABLE artifacts (
  id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
  workflow_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  media_kind TEXT NOT NULL CHECK (media_kind IN ('text', 'image', 'video', 'audio')),
  role TEXT NOT NULL CHECK (length(trim(role)) > 0),
  output_index INTEGER NOT NULL CHECK (output_index >= 0),
  is_primary INTEGER NOT NULL CHECK (is_primary IN (0, 1)),
  availability TEXT NOT NULL CHECK (availability IN ('available', 'missing', 'quarantined')),
  locator_kind TEXT NOT NULL CHECK (
    locator_kind IN ('controlled_local', 'inline_text', 'provider_asset', 'remote_reference')
  ),
  locator_value TEXT NOT NULL CHECK (length(locator_value) > 0),
  locator_expires_at TEXT,
  content_identity TEXT NOT NULL CHECK (length(trim(content_identity)) > 0),
  metadata_json TEXT NOT NULL CHECK (json_valid(metadata_json)),
  created_at TEXT NOT NULL,
  legacy_projection INTEGER NOT NULL DEFAULT 0 CHECK (legacy_projection IN (0, 1)),
  FOREIGN KEY (run_id, workflow_id, node_id, media_kind)
    REFERENCES generation_runs(id, workflow_id, node_id, media_kind) ON DELETE RESTRICT,
  UNIQUE (id, run_id, workflow_id, node_id)
) STRICT;

CREATE INDEX artifacts_run_output_idx ON artifacts(run_id, output_index, id);
CREATE INDEX artifacts_workflow_node_idx ON artifacts(workflow_id, node_id, created_at, id);

CREATE TABLE run_artifact_refs (
  run_id TEXT NOT NULL,
  artifact_id TEXT NOT NULL,
  workflow_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
  PRIMARY KEY (run_id, artifact_id),
  UNIQUE (run_id, ordinal),
  FOREIGN KEY (run_id, workflow_id, node_id)
    REFERENCES generation_runs(id, workflow_id, node_id) ON DELETE CASCADE,
  FOREIGN KEY (artifact_id, run_id, workflow_id, node_id)
    REFERENCES artifacts(id, run_id, workflow_id, node_id)
    ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED
) STRICT;

CREATE TABLE selections (
  workflow_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  selection_id TEXT NOT NULL UNIQUE CHECK (length(trim(selection_id)) > 0),
  policy TEXT NOT NULL CHECK (policy IN ('auto_latest_success', 'pinned')),
  availability TEXT NOT NULL CHECK (availability IN ('available', 'missing', 'none')),
  revision INTEGER NOT NULL CHECK (revision >= 0),
  has_newer_version INTEGER NOT NULL CHECK (has_newer_version IN (0, 1)),
  run_id TEXT,
  artifact_id TEXT,
  submission_sequence INTEGER CHECK (submission_sequence IS NULL OR submission_sequence >= 0),
  accepted_at TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (workflow_id, node_id),
  FOREIGN KEY (run_id, workflow_id, node_id, submission_sequence, accepted_at)
    REFERENCES generation_runs(id, workflow_id, node_id, submission_sequence, accepted_at)
    ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (artifact_id, run_id, workflow_id, node_id)
    REFERENCES artifacts(id, run_id, workflow_id, node_id)
    ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,
  CHECK (
    (availability = 'none' AND run_id IS NULL AND artifact_id IS NULL
      AND submission_sequence IS NULL AND accepted_at IS NULL) OR
    (availability IN ('available', 'missing') AND run_id IS NOT NULL AND artifact_id IS NOT NULL
      AND submission_sequence IS NOT NULL AND accepted_at IS NOT NULL)
  )
) STRICT;

CREATE TABLE run_events (
  event_id TEXT PRIMARY KEY CHECK (length(trim(event_id)) > 0),
  workflow_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  workflow_sequence INTEGER NOT NULL CHECK (workflow_sequence > 0),
  run_sequence INTEGER NOT NULL CHECK (run_sequence > 0),
  type TEXT NOT NULL CHECK (
    type IN (
      'artifact.created', 'artifact.materialization_failed', 'artifact.materialization_started',
      'artifact.materialized', 'asset.promotion_completed', 'asset.promotion_failed',
      'asset.promotion_started', 'command.claimed', 'node.stale_changed', 'provider.bound',
      'run.accepted', 'run.cancel_requested', 'run.canceled', 'run.cancelled', 'run.failed',
      'run.interrupted', 'run.preparing', 'run.progressed', 'run.retry_scheduled',
      'run.submitted', 'run.submitting', 'run.status_changed', 'run.succeeded',
      'selection.changed', 'selection.updated'
    )
  ),
  revision INTEGER NOT NULL CHECK (revision >= 0),
  occurred_at TEXT NOT NULL,
  correlation_id TEXT NOT NULL CHECK (length(trim(correlation_id)) > 0),
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  persisted_at TEXT NOT NULL,
  FOREIGN KEY (run_id, workflow_id, node_id)
    REFERENCES generation_runs(id, workflow_id, node_id) ON DELETE RESTRICT,
  UNIQUE (workflow_id, workflow_sequence),
  UNIQUE (run_id, run_sequence)
) STRICT;

CREATE UNIQUE INDEX run_events_one_terminal_idx
  ON run_events(run_id)
  WHERE type IN (${terminalEventTypes});

CREATE TABLE command_claims (
  command_id TEXT PRIMARY KEY CHECK (length(trim(command_id)) > 0),
  workflow_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL CHECK (length(fingerprint) > 0),
  run_id TEXT NOT NULL,
  claimed_at TEXT NOT NULL,
  FOREIGN KEY (run_id, workflow_id)
    REFERENCES generation_runs(id, workflow_id)
    ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED
) STRICT;

CREATE INDEX command_claims_workflow_idx ON command_claims(workflow_id, claimed_at, command_id);

CREATE TABLE artifact_remote_links (
  artifact_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  workflow_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  target_key TEXT NOT NULL CHECK (length(trim(target_key)) > 0),
  ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
  target_kind TEXT NOT NULL CHECK (target_kind IN ('public_url', 'provider_asset')),
  content_hash TEXT NOT NULL CHECK (
    length(content_hash) = 64 AND content_hash NOT GLOB '*[^a-f0-9]*'
  ),
  status TEXT NOT NULL CHECK (
    status IN ('pending', 'uploading', 'submitting', 'processing', 'ready', 'failed')
  ),
  create_state TEXT NOT NULL CHECK (
    create_state IN ('not_started', 'submitting', 'bound', 'outcome_unknown')
  ),
  revision INTEGER NOT NULL CHECK (revision >= 0),
  storage_vendor TEXT NOT NULL,
  storage_account_scope TEXT NOT NULL,
  storage_bucket TEXT NOT NULL,
  storage_object_key TEXT NOT NULL,
  remote_provider TEXT,
  remote_account_scope TEXT,
  remote_group_id INTEGER CHECK (remote_group_id IS NULL OR remote_group_id > 0),
  remote_asset_id TEXT,
  public_url TEXT,
  lease_owner TEXT,
  lease_expires_at TEXT,
  cleanup_policy TEXT CHECK (
    cleanup_policy IS NULL OR cleanup_policy IN ('retain', 'delete_after_remote_active')
  ),
  cleanup_status TEXT CHECK (
    cleanup_status IS NULL OR cleanup_status IN ('not_required', 'pending', 'completed', 'failed')
  ),
  cleanup_error_code TEXT,
  error_code TEXT,
  retryable INTEGER CHECK (retryable IS NULL OR retryable IN (0, 1)),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (artifact_id, target_key),
  UNIQUE (artifact_id, ordinal),
  FOREIGN KEY (artifact_id, run_id, workflow_id, node_id)
    REFERENCES artifacts(id, run_id, workflow_id, node_id) ON DELETE CASCADE,
  CHECK (
    (remote_provider IS NULL AND remote_account_scope IS NULL
      AND remote_group_id IS NULL AND remote_asset_id IS NULL) OR
    (remote_provider IS NOT NULL AND remote_account_scope IS NOT NULL
      AND remote_group_id IS NOT NULL AND remote_asset_id IS NOT NULL)
  ),
  CHECK ((lease_owner IS NULL AND lease_expires_at IS NULL)
    OR (lease_owner IS NOT NULL AND lease_expires_at IS NOT NULL)),
  CHECK ((cleanup_policy IS NULL AND cleanup_status IS NULL)
    OR (cleanup_policy IS NOT NULL AND cleanup_status IS NOT NULL)),
  CHECK (create_state <> 'bound' OR remote_asset_id IS NOT NULL),
  CHECK (status <> 'ready' OR target_kind <> 'provider_asset'
    OR (create_state = 'bound' AND remote_asset_id IS NOT NULL))
) STRICT;

CREATE INDEX artifact_remote_links_exact_idx
  ON artifact_remote_links(
    content_hash, target_kind, target_key,
    status, updated_at DESC, artifact_id
  );
CREATE INDEX artifact_remote_links_active_recovery_idx
  ON artifact_remote_links(updated_at, artifact_id, target_key)
  WHERE status IN ('pending', 'uploading', 'submitting', 'processing');
CREATE INDEX artifact_remote_links_cleanup_recovery_idx
  ON artifact_remote_links(updated_at, artifact_id, target_key)
  WHERE status = 'ready' AND cleanup_policy = 'delete_after_remote_active'
    AND cleanup_status IN ('pending', 'failed');

CREATE TABLE execution_leases (
  run_id TEXT PRIMARY KEY,
  workflow_id TEXT NOT NULL,
  owner_id TEXT NOT NULL CHECK (length(trim(owner_id)) > 0),
  acquired_at TEXT NOT NULL,
  renewed_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  fencing_token INTEGER NOT NULL CHECK (fencing_token > 0),
  released_at TEXT,
  FOREIGN KEY (run_id, workflow_id)
    REFERENCES generation_runs(id, workflow_id) ON DELETE CASCADE,
  CHECK (renewed_at >= acquired_at),
  CHECK (expires_at > renewed_at),
  CHECK (released_at IS NULL OR released_at >= acquired_at)
) STRICT;

CREATE INDEX execution_leases_expiry_idx
  ON execution_leases(expires_at, run_id)
  WHERE released_at IS NULL;

CREATE TABLE migration_runs (
  migration_id TEXT PRIMARY KEY,
  source_root_fingerprint TEXT NOT NULL,
  backup_root TEXT NOT NULL,
  manifest_sha256 TEXT NOT NULL CHECK (length(manifest_sha256) = 64),
  target_schema_version INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (
    state IN ('prepared', 'importing', 'verifying', 'shadowing', 'ready', 'failed', 'rolled_back')
  ),
  report_path TEXT,
  report_sha256 TEXT CHECK (report_sha256 IS NULL OR length(report_sha256) = 64),
  cutover_pointer TEXT,
  started_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
) STRICT;

CREATE INDEX migration_runs_state_idx ON migration_runs(state, updated_at, migration_id);

CREATE TABLE migration_workflow_journal (
  migration_id TEXT NOT NULL,
  workflow_id TEXT NOT NULL,
  source_relative_path TEXT NOT NULL,
  source_sha256 TEXT NOT NULL CHECK (length(source_sha256) = 64),
  source_bytes INTEGER NOT NULL CHECK (source_bytes >= 0),
  source_version INTEGER NOT NULL CHECK (source_version >= 0),
  state TEXT NOT NULL CHECK (
    state IN ('pending', 'importing', 'imported', 'verified', 'failed', 'quarantined')
  ),
  run_count INTEGER NOT NULL DEFAULT 0 CHECK (run_count >= 0),
  artifact_count INTEGER NOT NULL DEFAULT 0 CHECK (artifact_count >= 0),
  selection_count INTEGER NOT NULL DEFAULT 0 CHECK (selection_count >= 0),
  event_count INTEGER NOT NULL DEFAULT 0 CHECK (event_count >= 0),
  claim_count INTEGER NOT NULL DEFAULT 0 CHECK (claim_count >= 0),
  binding_count INTEGER NOT NULL DEFAULT 0 CHECK (binding_count >= 0),
  link_count INTEGER NOT NULL DEFAULT 0 CHECK (link_count >= 0),
  lease_count INTEGER NOT NULL DEFAULT 0 CHECK (lease_count >= 0),
  warning_count INTEGER NOT NULL DEFAULT 0 CHECK (warning_count >= 0),
  quarantine_count INTEGER NOT NULL DEFAULT 0 CHECK (quarantine_count >= 0),
  invariant_report_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(invariant_report_json)),
  error_code TEXT,
  started_at TEXT,
  completed_at TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (migration_id, workflow_id),
  FOREIGN KEY (migration_id) REFERENCES migration_runs(migration_id) ON DELETE RESTRICT
) STRICT;

CREATE INDEX migration_workflow_state_idx
  ON migration_workflow_journal(migration_id, state, updated_at, workflow_id);

CREATE TABLE migration_quarantine (
  migration_id TEXT NOT NULL,
  workflow_id TEXT NOT NULL,
  record_id TEXT NOT NULL,
  entity_kind TEXT NOT NULL,
  source_identity TEXT NOT NULL,
  diagnostic_code TEXT NOT NULL,
  scrubbed_relative_path TEXT NOT NULL,
  scrubbed_sha256 TEXT NOT NULL CHECK (length(scrubbed_sha256) = 64),
  created_at TEXT NOT NULL,
  PRIMARY KEY (migration_id, workflow_id, record_id),
  FOREIGN KEY (migration_id, workflow_id)
    REFERENCES migration_workflow_journal(migration_id, workflow_id) ON DELETE RESTRICT
) STRICT;

CREATE TABLE materialization_journal (
  operation_id TEXT PRIMARY KEY,
  workflow_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  artifact_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  state TEXT NOT NULL,
  source_locator_redacted TEXT,
  target_locator_redacted TEXT,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error_code TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (artifact_id, run_id, workflow_id, node_id)
    REFERENCES artifacts(id, run_id, workflow_id, node_id) ON DELETE RESTRICT
) STRICT;
`

export const GENERATION_DATABASE_SCHEMA_V1_CHECKSUM = createHash('sha256')
  .update(GENERATION_DATABASE_SCHEMA_V1_SQL)
  .digest('hex')
const generationDatabaseSchema = createGenerationDatabaseMigrationPlan({
  applicationId: GENERATION_DATABASE_APPLICATION_ID,
  initialChecksum: GENERATION_DATABASE_SCHEMA_V1_CHECKSUM,
  initialSql: GENERATION_DATABASE_SCHEMA_V1_SQL,
  version: GENERATION_DATABASE_SCHEMA_VERSION,
})
export const configureGenerationDatabase = (
  database: DatabaseSync,
  busyTimeoutMs = GENERATION_DATABASE_BUSY_TIMEOUT_MS,
): void => configureGenerationDatabaseLifecycle(database, busyTimeoutMs)
export const migrateGenerationDatabase = (database: DatabaseSync, appliedAt: string = new Date().toISOString()): void =>
  migrateGenerationDatabaseLifecycle(database, generationDatabaseSchema, appliedAt)

export const assertGenerationDatabaseIntegrity = (database: DatabaseSync): void =>
  assertGenerationDatabaseIntegrityLifecycle(database)

export const openGenerationDatabase = (
  database: DatabaseSync,
  appliedAt: string = new Date().toISOString(),
  busyTimeoutMs = GENERATION_DATABASE_BUSY_TIMEOUT_MS,
): void => openGenerationDatabaseLifecycle(database, generationDatabaseSchema, appliedAt, busyTimeoutMs)
