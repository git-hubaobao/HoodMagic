import { createHash } from 'node:crypto'

/** Additive migration: legacy usage JSON and existing generation records are never rewritten. */
export const CANONICAL_USAGE_SCHEMA_V10_SQL = `
CREATE TABLE canonical_usage_state (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1), revision INTEGER NOT NULL DEFAULT 0 CHECK(revision>=0)
) STRICT;
INSERT INTO canonical_usage_state(singleton,revision) VALUES(1,0);
CREATE TABLE canonical_usage_records (
  attempt_id TEXT PRIMARY KEY,
  logical_task_id TEXT NOT NULL,
  run_id TEXT UNIQUE,
  parent_attempt_id TEXT,
  source_kind TEXT CHECK(source_kind IS NULL OR source_kind IN ('chat','canvas')),
  workspace_item_id TEXT,
  source_availability TEXT NOT NULL CHECK(source_availability IN ('available','deleted','unresolved')),
  media_kind TEXT NOT NULL CHECK(media_kind IN ('text','image','video','audio')),
  operation TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  connection_id TEXT,
  model_config_id TEXT,
  status TEXT NOT NULL,
  accepted_at TEXT NOT NULL,
  completed_at TEXT,
  token_status TEXT NOT NULL CHECK(token_status IN ('reported','estimated','partial','unavailable')),
  confirmed_tokens INTEGER CHECK(confirmed_tokens IS NULL OR confirmed_tokens>=0),
  estimated_tokens INTEGER CHECK(estimated_tokens IS NULL OR estimated_tokens>=0),
  origin TEXT NOT NULL CHECK(origin IN ('local_generation','external_history')),
  observation_sequence INTEGER NOT NULL CHECK(observation_sequence>=0),
  search_text TEXT NOT NULL,
  record_json TEXT NOT NULL CHECK(json_valid(record_json))
) STRICT;
CREATE INDEX canonical_usage_accepted_idx ON canonical_usage_records(origin,accepted_at DESC,attempt_id DESC);
CREATE INDEX canonical_usage_media_idx ON canonical_usage_records(origin,media_kind,accepted_at DESC,attempt_id DESC);
CREATE INDEX canonical_usage_source_idx ON canonical_usage_records(workspace_item_id,source_kind,accepted_at DESC,attempt_id DESC);
CREATE INDEX canonical_usage_model_idx ON canonical_usage_records(model_config_id,connection_id,accepted_at DESC,attempt_id DESC);
CREATE INDEX canonical_usage_evidence_idx ON canonical_usage_records(token_status,accepted_at DESC,attempt_id DESC);
CREATE TABLE canonical_usage_aliases (
  alias_key TEXT PRIMARY KEY, attempt_id TEXT NOT NULL,
  FOREIGN KEY(attempt_id) REFERENCES canonical_usage_records(attempt_id) ON DELETE CASCADE
) STRICT;
CREATE INDEX canonical_usage_alias_attempt_idx ON canonical_usage_aliases(attempt_id);
CREATE TABLE canonical_usage_projection_cursors (
  source_key TEXT PRIMARY KEY, cursor_json TEXT NOT NULL CHECK(json_valid(cursor_json)), updated_at TEXT NOT NULL
) STRICT;
`
export const CANONICAL_USAGE_SCHEMA_V10_MIGRATION = Object.freeze({
  version: 10,
  name: 'canonical_four_media_usage_evidence',
  checksum: createHash('sha256').update(CANONICAL_USAGE_SCHEMA_V10_SQL).digest('hex'),
  sql: CANONICAL_USAGE_SCHEMA_V10_SQL,
})
