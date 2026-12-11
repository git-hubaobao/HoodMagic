import { createHash } from 'node:crypto'

/** Additive ownership metadata. Existing Canvas history is not rewritten or renamed. */
export const CHAT_AUDIO_SCHEMA_V13_SQL = `
ALTER TABLE generation_runs ADD COLUMN owner_json TEXT CHECK(owner_json IS NULL OR json_valid(owner_json));
CREATE INDEX generation_runs_owner_idx ON generation_runs(json_extract(owner_json,'$.workspaceItemId'),json_extract(owner_json,'$.messageId'),submission_sequence DESC,id);
CREATE TABLE generation_execution_scopes (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('chat','canvas')),
  workspace_item_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  deleted_at TEXT,
  FOREIGN KEY(id) REFERENCES workflows(id) ON DELETE RESTRICT,
  UNIQUE(kind,workspace_item_id),
  UNIQUE(id,kind,workspace_item_id)
) STRICT;
CREATE TABLE chat_audio_drafts (
  workspace_item_id TEXT PRIMARY KEY,
  execution_scope_id TEXT NOT NULL UNIQUE,
  revision INTEGER NOT NULL DEFAULT 0 CHECK(revision>=0),
  draft_json TEXT NOT NULL CHECK(json_valid(draft_json)),
  updated_at TEXT NOT NULL,
  FOREIGN KEY(execution_scope_id) REFERENCES generation_execution_scopes(id) ON DELETE RESTRICT
) STRICT;
CREATE TABLE chat_audio_messages (
  id TEXT PRIMARY KEY,
  workspace_item_id TEXT NOT NULL,
  execution_scope_id TEXT NOT NULL,
  first_run_id TEXT NOT NULL UNIQUE,
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
  mode TEXT NOT NULL CHECK(mode IN ('speech','music')),
  prompt TEXT NOT NULL,
  lyrics TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  FOREIGN KEY(execution_scope_id) REFERENCES generation_execution_scopes(id) ON DELETE RESTRICT,
  FOREIGN KEY(first_run_id) REFERENCES generation_runs(id) ON DELETE RESTRICT,
  UNIQUE(id,workspace_item_id,execution_scope_id)
) STRICT;
CREATE INDEX chat_audio_messages_page_idx ON chat_audio_messages(workspace_item_id,deleted_at,created_at DESC,id DESC);
`
export const CHAT_AUDIO_SCHEMA_V13_MIGRATION = Object.freeze({ version: 13, name: 'atomic_generation_ownership_and_chat_audio', checksum: createHash('sha256').update(CHAT_AUDIO_SCHEMA_V13_SQL).digest('hex'), sql: CHAT_AUDIO_SCHEMA_V13_SQL })
