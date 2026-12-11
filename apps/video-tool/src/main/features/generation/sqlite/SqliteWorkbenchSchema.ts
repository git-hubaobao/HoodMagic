import { createHash } from 'node:crypto'

export const WORKBENCH_SCHEMA_V9_SQL = `
CREATE TABLE workbench_library_state (
  singleton INTEGER PRIMARY KEY CHECK(singleton = 1), revision INTEGER NOT NULL DEFAULT 0 CHECK(revision >= 0)
) STRICT;
INSERT INTO workbench_library_state(singleton, revision) VALUES(1, 0);
CREATE TABLE workbench_library_entries (
  id TEXT PRIMARY KEY, source_key TEXT NOT NULL UNIQUE, source_json TEXT NOT NULL CHECK(json_valid(source_json)),
  content_kind TEXT NOT NULL CHECK(content_kind IN ('text','image','video','audio','file')),
  title TEXT NOT NULL, search_text TEXT NOT NULL, title_custom INTEGER NOT NULL DEFAULT 0 CHECK(title_custom IN (0,1)),
  metadata_json TEXT NOT NULL CHECK(json_valid(metadata_json)), revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
) STRICT;
CREATE TABLE workbench_library_folders (
  id TEXT PRIMARY KEY, scope_key TEXT NOT NULL, parent_id TEXT, name TEXT NOT NULL, name_key TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0), legacy_source_key TEXT UNIQUE,
  FOREIGN KEY(parent_id) REFERENCES workbench_library_folders(id) ON DELETE RESTRICT
) STRICT;
CREATE UNIQUE INDEX workbench_folder_sibling_name_idx ON workbench_library_folders(scope_key, COALESCE(parent_id,''), name_key);
CREATE INDEX workbench_folder_parent_idx ON workbench_library_folders(scope_key, parent_id, position, id);
CREATE TABLE workbench_library_placements (
  id TEXT PRIMARY KEY, entry_id TEXT NOT NULL, scope_key TEXT NOT NULL, folder_id TEXT,
  cloud_object_json TEXT CHECK(cloud_object_json IS NULL OR json_valid(cloud_object_json)),
  deleted_at TEXT, revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
  FOREIGN KEY(entry_id) REFERENCES workbench_library_entries(id) ON DELETE RESTRICT,
  FOREIGN KEY(folder_id) REFERENCES workbench_library_folders(id) ON DELETE RESTRICT,
  UNIQUE(entry_id, scope_key)
) STRICT;
CREATE INDEX workbench_placement_scope_idx ON workbench_library_placements(scope_key, deleted_at, folder_id, entry_id);
CREATE TABLE workbench_legacy_source_mappings (
  source_key TEXT PRIMARY KEY, entry_id TEXT NOT NULL,
  FOREIGN KEY(entry_id) REFERENCES workbench_library_entries(id) ON DELETE RESTRICT
) STRICT;
CREATE TABLE workbench_managed_content (
  id TEXT PRIMARY KEY, content_hash TEXT NOT NULL, mime_type TEXT NOT NULL,
  content_kind TEXT NOT NULL CHECK(content_kind IN ('text','image','video','audio','file')),
  relative_path TEXT NOT NULL UNIQUE, size_bytes INTEGER NOT NULL CHECK(size_bytes >= 0), original_name TEXT NOT NULL,
  created_at TEXT NOT NULL, UNIQUE(content_hash, mime_type)
) STRICT;
CREATE TABLE workbench_content_roots (
  owner_kind TEXT NOT NULL CHECK(owner_kind IN ('library','project','template','recovery','scene','operation')),
  owner_id TEXT NOT NULL, reference_id TEXT NOT NULL, content_id TEXT NOT NULL,
  PRIMARY KEY(owner_kind, owner_id, reference_id),
  FOREIGN KEY(content_id) REFERENCES workbench_managed_content(id) ON DELETE RESTRICT
) STRICT;
CREATE INDEX workbench_content_root_content_idx ON workbench_content_roots(content_id, owner_kind, owner_id);
CREATE TABLE workbench_operations (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, fingerprint TEXT NOT NULL, state TEXT NOT NULL,
  private_json TEXT NOT NULL CHECK(json_valid(private_json)), result_json TEXT NOT NULL CHECK(json_valid(result_json)),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0), created_at TEXT NOT NULL, updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX workbench_operation_state_idx ON workbench_operations(kind, state, updated_at DESC, id);
CREATE TABLE workbench_mutation_receipts (
  operation_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, result_json TEXT NOT NULL CHECK(json_valid(result_json)), created_at TEXT NOT NULL
) STRICT;
CREATE TABLE workbench_public_upload_consents (
  connection_id TEXT PRIMARY KEY, endpoint_fingerprint TEXT NOT NULL, accepted_at TEXT NOT NULL
) STRICT;
`
export const WORKBENCH_SCHEMA_V9_MIGRATION = Object.freeze({
  version: 9,
  name: 'workbench_library_organization_and_durable_operations',
  checksum: createHash('sha256').update(WORKBENCH_SCHEMA_V9_SQL).digest('hex'),
  sql: WORKBENCH_SCHEMA_V9_SQL,
})
