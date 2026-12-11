import { createHash } from 'node:crypto'

/** Forward-only migration. No historical migration or provider schema is rewritten. */
export const STORYBOARD_SCHEMA_V19_SQL = `
CREATE TABLE storyboard_books (
 id TEXT PRIMARY KEY, title TEXT NOT NULL, schema_version INTEGER NOT NULL DEFAULT 1 CHECK(schema_version=1),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0), structure_revision INTEGER NOT NULL DEFAULT 1 CHECK(structure_revision>0),
 defaults_revision INTEGER NOT NULL DEFAULT 1 CHECK(defaults_revision>0),
 defaults_json TEXT NOT NULL CHECK(json_valid(defaults_json)), global_context TEXT NOT NULL,
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;
CREATE INDEX storyboard_books_page_idx ON storyboard_books(deleted_at,updated_at DESC,id);
CREATE TABLE storyboard_columns (
 id TEXT PRIMARY KEY, book_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('text','image','audio','video','motion','select','number','boolean','model','mode','parameter','linked_outputs')),
 binding_json TEXT NOT NULL CHECK(json_valid(binding_json)), title TEXT NOT NULL, options_json TEXT NOT NULL CHECK(json_valid(options_json)),
 generation_defaults_json TEXT NOT NULL CHECK(json_valid(generation_defaults_json)),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0), order_key INTEGER NOT NULL, deleted_at TEXT,
 UNIQUE(id,book_id), FOREIGN KEY(book_id) REFERENCES storyboard_books(id) ON DELETE RESTRICT
) STRICT;
CREATE UNIQUE INDEX storyboard_parameter_key_idx ON storyboard_columns(book_id,json_extract(binding_json,'$.parameterKey'))
 WHERE deleted_at IS NULL AND json_extract(binding_json,'$.kind')='parameter';
CREATE INDEX storyboard_columns_book_idx ON storyboard_columns(book_id,deleted_at,order_key,id);
CREATE TABLE storyboard_rows (
 id TEXT PRIMARY KEY, book_id TEXT NOT NULL, order_key INTEGER NOT NULL, shot_number TEXT NOT NULL, title TEXT NOT NULL,
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0), deleted_at TEXT,
 UNIQUE(id,book_id), FOREIGN KEY(book_id) REFERENCES storyboard_books(id) ON DELETE RESTRICT
) STRICT;
CREATE INDEX storyboard_rows_book_idx ON storyboard_rows(book_id,deleted_at,order_key,id);
CREATE TABLE storyboard_cells (
 id TEXT PRIMARY KEY, book_id TEXT NOT NULL, row_id TEXT NOT NULL, column_id TEXT NOT NULL,
 value_json TEXT NOT NULL CHECK(json_valid(value_json)), current_value_version_id TEXT,
 value_revision INTEGER NOT NULL DEFAULT 0 CHECK(value_revision>=0),
 draft_json TEXT NOT NULL CHECK(json_valid(draft_json)), draft_revision INTEGER NOT NULL DEFAULT 0 CHECK(draft_revision>=0),
 revision INTEGER NOT NULL DEFAULT 0 CHECK(revision>=0),
 UNIQUE(book_id,row_id,column_id), UNIQUE(id,book_id,row_id,column_id),
 FOREIGN KEY(row_id,book_id) REFERENCES storyboard_rows(id,book_id) ON DELETE RESTRICT,
 FOREIGN KEY(column_id,book_id) REFERENCES storyboard_columns(id,book_id) ON DELETE RESTRICT,
 FOREIGN KEY(current_value_version_id) REFERENCES storyboard_cell_versions(id) ON DELETE RESTRICT
) STRICT;
CREATE INDEX storyboard_cells_row_idx ON storyboard_cells(book_id,row_id,column_id);
CREATE TABLE storyboard_cell_versions (
 id TEXT PRIMARY KEY, cell_id TEXT NOT NULL, origin TEXT NOT NULL CHECK(origin IN ('manual','import','generation','restore')),
 version_json TEXT NOT NULL CHECK(json_valid(version_json)), source_run_id TEXT, source_artifact_id TEXT, created_at TEXT NOT NULL,
 FOREIGN KEY(cell_id) REFERENCES storyboard_cells(id) ON DELETE RESTRICT
) STRICT;
CREATE UNIQUE INDEX storyboard_candidate_identity_idx ON storyboard_cell_versions(cell_id,source_run_id,source_artifact_id)
 WHERE source_run_id IS NOT NULL AND source_artifact_id IS NOT NULL;
CREATE INDEX storyboard_cell_version_history_idx ON storyboard_cell_versions(cell_id,created_at DESC,id);
CREATE TRIGGER storyboard_version_immutable BEFORE UPDATE ON storyboard_cell_versions BEGIN SELECT RAISE(ABORT,'storyboard_version_immutable'); END;
CREATE TABLE storyboard_commands (
 command_id TEXT PRIMARY KEY, book_id TEXT NOT NULL, fingerprint TEXT NOT NULL, request_json TEXT NOT NULL CHECK(json_valid(request_json)),
 patches_json TEXT NOT NULL CHECK(json_valid(patches_json)), receipt_json TEXT NOT NULL CHECK(json_valid(receipt_json)),
 undone INTEGER NOT NULL DEFAULT 0 CHECK(undone IN (0,1)), redo_guard_json TEXT CHECK(redo_guard_json IS NULL OR json_valid(redo_guard_json)), created_at TEXT NOT NULL,
 FOREIGN KEY(book_id) REFERENCES storyboard_books(id) ON DELETE RESTRICT
) STRICT;
CREATE INDEX storyboard_commands_book_idx ON storyboard_commands(book_id,created_at,command_id);
CREATE TABLE storyboard_checkpoints (
 id TEXT PRIMARY KEY, book_id TEXT NOT NULL, title TEXT NOT NULL, sequence INTEGER NOT NULL, document_json TEXT NOT NULL CHECK(json_valid(document_json)), created_at TEXT NOT NULL,
 FOREIGN KEY(book_id) REFERENCES storyboard_books(id) ON DELETE RESTRICT
) STRICT;
CREATE TABLE storyboard_shot_snapshots (
 id TEXT PRIMARY KEY, book_id TEXT NOT NULL, row_id TEXT NOT NULL, semantic_hash TEXT NOT NULL, compiler_version TEXT NOT NULL,
 snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json)), created_at TEXT NOT NULL,
 FOREIGN KEY(row_id,book_id) REFERENCES storyboard_rows(id,book_id) ON DELETE RESTRICT
) STRICT;
CREATE INDEX storyboard_snapshot_source_idx ON storyboard_shot_snapshots(book_id,row_id,semantic_hash);
CREATE TRIGGER storyboard_snapshot_immutable BEFORE UPDATE ON storyboard_shot_snapshots BEGIN SELECT RAISE(ABORT,'storyboard_snapshot_immutable'); END;
CREATE TABLE storyboard_generation_requests (
 command_id TEXT PRIMARY KEY, book_id TEXT NOT NULL, row_id TEXT NOT NULL, column_id TEXT NOT NULL, cell_id TEXT NOT NULL,
 execution_scope_id TEXT NOT NULL, fingerprint TEXT NOT NULL, request_json TEXT NOT NULL CHECK(json_valid(request_json)),
 dependency_guard_json TEXT NOT NULL CHECK(json_valid(dependency_guard_json)), frozen_input_json TEXT NOT NULL CHECK(json_valid(frozen_input_json)),
 view_json TEXT NOT NULL CHECK(json_valid(view_json)), initial_empty INTEGER NOT NULL CHECK(initial_empty IN (0,1)),
 state TEXT NOT NULL, run_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 FOREIGN KEY(cell_id,book_id,row_id,column_id) REFERENCES storyboard_cells(id,book_id,row_id,column_id) ON DELETE RESTRICT,
 FOREIGN KEY(execution_scope_id) REFERENCES generation_execution_scopes(id) ON DELETE RESTRICT
) STRICT;
CREATE UNIQUE INDEX storyboard_active_cell_idx ON storyboard_generation_requests(cell_id) WHERE state IN ('preparing','queued','running','submission_unknown','materialization_pending');
CREATE TABLE storyboard_view_preferences (
 book_id TEXT NOT NULL, host_id TEXT NOT NULL, preferences_json TEXT NOT NULL CHECK(json_valid(preferences_json)),
 PRIMARY KEY(book_id,host_id), FOREIGN KEY(book_id) REFERENCES storyboard_books(id) ON DELETE RESTRICT
) STRICT;
CREATE TABLE storyboard_output_links (
 book_id TEXT NOT NULL, row_id TEXT NOT NULL, workflow_id TEXT NOT NULL, node_id TEXT NOT NULL, run_id TEXT NOT NULL,
 PRIMARY KEY(book_id,row_id,workflow_id,node_id,run_id), FOREIGN KEY(row_id,book_id) REFERENCES storyboard_rows(id,book_id) ON DELETE RESTRICT
) STRICT;
CREATE TABLE generation_execution_scopes_v19 (
 id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('chat','canvas','storyboard')),
 workspace_item_id TEXT, book_id TEXT, created_at TEXT NOT NULL, deleted_at TEXT,
 CHECK((kind IN ('chat','canvas') AND workspace_item_id IS NOT NULL AND book_id IS NULL) OR (kind='storyboard' AND workspace_item_id IS NULL AND book_id IS NOT NULL)),
 FOREIGN KEY(id) REFERENCES workflows(id) ON DELETE RESTRICT, FOREIGN KEY(book_id) REFERENCES storyboard_books(id) ON DELETE RESTRICT,
 UNIQUE(kind,workspace_item_id), UNIQUE(id,kind,workspace_item_id), UNIQUE(kind,book_id), UNIQUE(id,kind,book_id)
) STRICT;
INSERT INTO generation_execution_scopes_v19(id,kind,workspace_item_id,created_at,deleted_at) SELECT id,kind,workspace_item_id,created_at,deleted_at FROM generation_execution_scopes;
DROP TABLE generation_execution_scopes;
ALTER TABLE generation_execution_scopes_v19 RENAME TO generation_execution_scopes;
CREATE TABLE workbench_content_roots_v19 (
 owner_kind TEXT NOT NULL CHECK(owner_kind IN ('library','project','template','recovery','scene','operation','storyboard','storyboard_snapshot')),
 owner_id TEXT NOT NULL, reference_id TEXT NOT NULL, content_id TEXT NOT NULL,
 PRIMARY KEY(owner_kind,owner_id,reference_id), FOREIGN KEY(content_id) REFERENCES workbench_managed_content(id) ON DELETE RESTRICT
) STRICT;
INSERT INTO workbench_content_roots_v19 SELECT * FROM workbench_content_roots;
DROP TABLE workbench_content_roots;
ALTER TABLE workbench_content_roots_v19 RENAME TO workbench_content_roots;
CREATE INDEX workbench_content_root_content_idx ON workbench_content_roots(content_id,owner_kind,owner_id);
CREATE TABLE canonical_usage_records_v19 (
  attempt_id TEXT PRIMARY KEY,
  logical_task_id TEXT NOT NULL,
  run_id TEXT UNIQUE,
  parent_attempt_id TEXT,
  source_kind TEXT CHECK(source_kind IS NULL OR source_kind IN ('chat','canvas','storyboard')),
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
INSERT INTO canonical_usage_records_v19 SELECT * FROM canonical_usage_records;
DROP TABLE canonical_usage_records;
ALTER TABLE canonical_usage_records_v19 RENAME TO canonical_usage_records;
CREATE INDEX canonical_usage_accepted_idx ON canonical_usage_records(origin,accepted_at DESC,attempt_id DESC);
CREATE INDEX canonical_usage_media_idx ON canonical_usage_records(origin,media_kind,accepted_at DESC,attempt_id DESC);
CREATE INDEX canonical_usage_source_idx ON canonical_usage_records(workspace_item_id,source_kind,accepted_at DESC,attempt_id DESC);
CREATE INDEX canonical_usage_model_idx ON canonical_usage_records(model_config_id,connection_id,accepted_at DESC,attempt_id DESC);
CREATE INDEX canonical_usage_evidence_idx ON canonical_usage_records(token_status,accepted_at DESC,attempt_id DESC);
CREATE INDEX canonical_usage_storyboard_idx ON canonical_usage_records(json_extract(record_json,'$.owner.bookId'),accepted_at DESC,attempt_id DESC) WHERE source_kind='storyboard';
`
export const STORYBOARD_SCHEMA_V19_MIGRATION = Object.freeze({
 version: 19, name: 'storyboard_documents_commands_and_independent_ownership',
 checksum: createHash('sha256').update(STORYBOARD_SCHEMA_V19_SQL).digest('hex'), sql: STORYBOARD_SCHEMA_V19_SQL, disableForeignKeys: true,
})
