/** Add this SQL to the additive creative migration in the generation worker. */
export const CHAT_TEXT_SCHEMA_SQL = `
CREATE TABLE chat_text_drafts (
  workspace_item_id TEXT PRIMARY KEY, revision INTEGER NOT NULL DEFAULT 0 CHECK(revision>=0),
  text TEXT NOT NULL DEFAULT '', model_config_id TEXT, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;
CREATE TABLE chat_text_messages (
  id TEXT PRIMARY KEY, workspace_item_id TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>0),
  role TEXT NOT NULL CHECK(role IN ('user','assistant')), text TEXT NOT NULL, provenance_json TEXT CHECK(provenance_json IS NULL OR json_valid(provenance_json)),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT,
  FOREIGN KEY(workspace_item_id) REFERENCES chat_text_drafts(workspace_item_id) ON DELETE RESTRICT
) STRICT;
CREATE INDEX chat_text_messages_page ON chat_text_messages(workspace_item_id,created_at,id);
CREATE TABLE chat_text_versions (
  message_id TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>0), text TEXT NOT NULL, saved_at TEXT NOT NULL,
  PRIMARY KEY(message_id,revision), FOREIGN KEY(message_id) REFERENCES chat_text_messages(id) ON DELETE RESTRICT
) STRICT;
CREATE TABLE chat_text_receipts (
  operation_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, result_json TEXT NOT NULL CHECK(json_valid(result_json)), created_at TEXT NOT NULL
) STRICT;
CREATE TABLE chat_text_generation_owners (
  message_id TEXT PRIMARY KEY, workspace_item_id TEXT NOT NULL, execution_scope_id TEXT NOT NULL,
  first_run_id TEXT NOT NULL UNIQUE, accepted_message_revision INTEGER NOT NULL,
  FOREIGN KEY(message_id) REFERENCES chat_text_messages(id) ON DELETE RESTRICT
) STRICT;
CREATE TABLE chat_text_generation_outputs (
  run_id TEXT NOT NULL, artifact_id TEXT NOT NULL, message_id TEXT NOT NULL,
  text TEXT NOT NULL, outcome TEXT NOT NULL CHECK(outcome IN ('applied','user_edited','target_deleted')),
  adopted_revision INTEGER, PRIMARY KEY(run_id,artifact_id),
  FOREIGN KEY(message_id) REFERENCES chat_text_messages(id) ON DELETE RESTRICT
) STRICT;
`
