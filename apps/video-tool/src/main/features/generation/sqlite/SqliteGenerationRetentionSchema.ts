import { createHash } from 'node:crypto'

export const GENERATION_EVENT_RETENTION_SCHEMA_SQL = `
CREATE TABLE workflow_event_retention (
  workflow_id TEXT PRIMARY KEY,
  replay_floor INTEGER NOT NULL DEFAULT 0 CHECK (replay_floor >= 0),
  compacted_at TEXT,
  FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE RESTRICT
) STRICT;

CREATE TABLE run_event_identities (
  event_id TEXT PRIMARY KEY CHECK (length(trim(event_id)) > 0),
  identity_sha256 TEXT NOT NULL CHECK (
    length(identity_sha256) = 64 AND identity_sha256 NOT GLOB '*[^a-f0-9]*'
  ),
  workflow_id TEXT NOT NULL CHECK (length(trim(workflow_id)) > 0),
  node_id TEXT NOT NULL CHECK (length(trim(node_id)) > 0),
  run_id TEXT NOT NULL CHECK (length(trim(run_id)) > 0),
  type TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision >= 0),
  occurred_at TEXT NOT NULL,
  correlation_id TEXT NOT NULL CHECK (length(trim(correlation_id)) > 0),
  workflow_sequence INTEGER NOT NULL CHECK (workflow_sequence > 0),
  run_sequence INTEGER NOT NULL CHECK (run_sequence > 0),
  persisted_at TEXT NOT NULL,
  UNIQUE (workflow_id, workflow_sequence),
  UNIQUE (run_id, run_sequence)
) STRICT;

CREATE TABLE run_terminal_event_guards (
  run_id TEXT PRIMARY KEY CHECK (length(trim(run_id)) > 0),
  event_id TEXT NOT NULL UNIQUE CHECK (length(trim(event_id)) > 0),
  identity_sha256 TEXT NOT NULL CHECK (
    length(identity_sha256) = 64 AND identity_sha256 NOT GLOB '*[^a-f0-9]*'
  ),
  type TEXT NOT NULL CHECK (
    type IN ('run.canceled', 'run.cancelled', 'run.failed', 'run.interrupted', 'run.succeeded')
  ),
  persisted_at TEXT NOT NULL
) STRICT;

CREATE TABLE run_event_archive (
  event_id TEXT PRIMARY KEY CHECK (length(trim(event_id)) > 0),
  workflow_id TEXT NOT NULL CHECK (length(trim(workflow_id)) > 0),
  node_id TEXT NOT NULL CHECK (length(trim(node_id)) > 0),
  run_id TEXT NOT NULL CHECK (length(trim(run_id)) > 0),
  workflow_sequence INTEGER NOT NULL CHECK (workflow_sequence > 0),
  run_sequence INTEGER NOT NULL CHECK (run_sequence > 0),
  type TEXT NOT NULL CHECK (
    type IN (
      'command.claimed', 'provider.bound', 'run.accepted', 'run.submitted',
      'run.canceled', 'run.cancelled', 'run.failed', 'run.interrupted', 'run.succeeded'
    ) OR type LIKE 'artifact.%' OR type LIKE 'selection.%'
  ),
  revision INTEGER NOT NULL CHECK (revision >= 0),
  occurred_at TEXT NOT NULL,
  correlation_id TEXT NOT NULL CHECK (length(trim(correlation_id)) > 0),
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  persisted_at TEXT NOT NULL,
  UNIQUE (workflow_id, workflow_sequence),
  UNIQUE (run_id, run_sequence)
) STRICT;

CREATE INDEX run_event_archive_workflow_sequence_idx
  ON run_event_archive(workflow_id, workflow_sequence);

CREATE TABLE generation_retention_policy (
  singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
  event_replay_days INTEGER CHECK (event_replay_days IS NULL OR event_replay_days BETWEEN 1 AND 36500),
  terminal_run_days INTEGER CHECK (terminal_run_days IS NULL OR terminal_run_days BETWEEN 1 AND 36500),
  max_events_per_pass INTEGER NOT NULL CHECK (max_events_per_pass BETWEEN 1 AND 10000)
) STRICT;

INSERT INTO workflow_event_retention(workflow_id, replay_floor, compacted_at)
SELECT id, 0, NULL FROM workflows;

INSERT INTO generation_retention_policy(
  singleton_id, event_replay_days, terminal_run_days, max_events_per_pass
) VALUES (1, NULL, NULL, 1000);
`

export const GENERATION_EVENT_RETENTION_SCHEMA_CHECKSUM = createHash('sha256')
  .update(GENERATION_EVENT_RETENTION_SCHEMA_SQL)
  .digest('hex')
