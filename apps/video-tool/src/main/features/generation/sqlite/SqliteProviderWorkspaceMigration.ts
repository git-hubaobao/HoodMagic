import { createHash } from 'node:crypto'

/** Additive V18 upgrade. Existing migration checksums remain immutable. */
export const PROVIDER_WORKSPACE_SCHEMA_V18_SQL = `
ALTER TABLE artifacts ADD COLUMN associated_artifacts_json TEXT CHECK(associated_artifacts_json IS NULL OR json_valid(associated_artifacts_json));
CREATE TABLE chat_audio_messages_v18 (
  id TEXT PRIMARY KEY, workspace_item_id TEXT NOT NULL, execution_scope_id TEXT NOT NULL,
  first_run_id TEXT NOT NULL UNIQUE, revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
  mode TEXT NOT NULL CHECK(mode IN ('speech','music','video_to_sound','text_to_sound')),
  prompt TEXT NOT NULL, lyrics TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT,
  FOREIGN KEY(execution_scope_id) REFERENCES generation_execution_scopes(id) ON DELETE RESTRICT,
  FOREIGN KEY(first_run_id) REFERENCES generation_runs(id) ON DELETE RESTRICT,
  UNIQUE(id,workspace_item_id,execution_scope_id)
) STRICT;
INSERT INTO chat_audio_messages_v18 SELECT * FROM chat_audio_messages;
DROP TABLE chat_audio_messages;
ALTER TABLE chat_audio_messages_v18 RENAME TO chat_audio_messages;
CREATE INDEX chat_audio_messages_page_idx ON chat_audio_messages(workspace_item_id,deleted_at,created_at DESC,id DESC);
`
export const PROVIDER_WORKSPACE_SCHEMA_V18_MIGRATION = Object.freeze({
  version: 18, name: 'provider_workspace_audio_modes_and_associated_outputs',
  checksum: createHash('sha256').update(PROVIDER_WORKSPACE_SCHEMA_V18_SQL).digest('hex'),
  sql: PROVIDER_WORKSPACE_SCHEMA_V18_SQL,
})
