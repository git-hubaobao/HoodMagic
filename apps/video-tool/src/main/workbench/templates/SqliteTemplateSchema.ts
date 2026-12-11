import { createHash } from 'node:crypto'

export const WORKBENCH_TEMPLATE_SCHEMA_V12_SQL = `
CREATE TABLE workbench_template_state (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1), revision INTEGER NOT NULL DEFAULT 0 CHECK(revision>=0)
) STRICT;
INSERT INTO workbench_template_state(singleton,revision) VALUES(1,0);
CREATE TABLE workbench_template_folders (
  id TEXT PRIMARY KEY, parent_id TEXT, name TEXT NOT NULL, name_key TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
  FOREIGN KEY(parent_id) REFERENCES workbench_template_folders(id) ON DELETE RESTRICT
) STRICT;
CREATE INDEX workbench_template_folder_parent_idx ON workbench_template_folders(parent_id,position,name_key,id);
CREATE TABLE workbench_templates (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('prompt','canvas')),
  title TEXT NOT NULL, description TEXT NOT NULL, tags_json TEXT NOT NULL CHECK(json_valid(tags_json)),
  favorite INTEGER NOT NULL DEFAULT 0 CHECK(favorite IN (0,1)), folder_id TEXT,
  prompt_text TEXT, search_text TEXT NOT NULL, current_version INTEGER NOT NULL DEFAULT 1 CHECK(current_version>0),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0), created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT,
  legacy_json TEXT CHECK(legacy_json IS NULL OR json_valid(legacy_json)),
  FOREIGN KEY(folder_id) REFERENCES workbench_template_folders(id) ON DELETE RESTRICT,
  CHECK((kind='prompt' AND prompt_text IS NOT NULL) OR (kind='canvas' AND prompt_text IS NULL))
) STRICT;
CREATE INDEX workbench_template_list_idx ON workbench_templates(deleted_at,kind,favorite,updated_at DESC,id);
CREATE INDEX workbench_template_folder_idx ON workbench_templates(folder_id,deleted_at,updated_at DESC,id);
CREATE TABLE workbench_template_versions (
  template_id TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>0), created_at TEXT NOT NULL,
  summary_json TEXT NOT NULL CHECK(json_valid(summary_json)), bundle_json TEXT NOT NULL CHECK(json_valid(bundle_json)),
  PRIMARY KEY(template_id,version),
  FOREIGN KEY(template_id) REFERENCES workbench_templates(id) ON DELETE RESTRICT
) STRICT;
CREATE TRIGGER workbench_template_version_no_update BEFORE UPDATE ON workbench_template_versions
BEGIN SELECT RAISE(ABORT,'template versions are immutable'); END;
CREATE TRIGGER workbench_template_version_no_delete BEFORE DELETE ON workbench_template_versions
BEGIN SELECT RAISE(ABORT,'template versions remain available to independent instances'); END;
CREATE TABLE workbench_template_legacy_mappings (
  source_key TEXT PRIMARY KEY, entity_kind TEXT NOT NULL CHECK(entity_kind IN ('prompt','folder')), entity_id TEXT NOT NULL,
  private_json TEXT NOT NULL CHECK(json_valid(private_json)), migrated_at TEXT NOT NULL
) STRICT;
`
export const WORKBENCH_TEMPLATE_SCHEMA_V12_MIGRATION = Object.freeze({ version: 12, name: 'independent_prompt_and_versioned_canvas_templates', checksum: createHash('sha256').update(WORKBENCH_TEMPLATE_SCHEMA_V12_SQL).digest('hex'), sql: WORKBENCH_TEMPLATE_SCHEMA_V12_SQL })
