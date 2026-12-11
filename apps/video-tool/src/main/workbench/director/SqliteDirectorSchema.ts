import { createHash } from 'node:crypto'

/** Additive workbench storage. No existing tasks, settings or scene originals are rewritten. */
export const DIRECTOR_SCHEMA_V14_SQL = `
CREATE TABLE director_state (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1), revision INTEGER NOT NULL CHECK(revision>=0)
) STRICT;
INSERT INTO director_state(singleton,revision) VALUES(1,0);
CREATE TABLE director_scenes (
  id TEXT PRIMARY KEY, revision INTEGER NOT NULL CHECK(revision>0), title TEXT NOT NULL,
  search_text TEXT NOT NULL, content_json TEXT NOT NULL CHECK(json_valid(content_json)),
  derived_from_json TEXT CHECK(derived_from_json IS NULL OR json_valid(derived_from_json)),
  object_count INTEGER NOT NULL, camera_count INTEGER NOT NULL, shot_count INTEGER NOT NULL,
  duration_seconds REAL NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;
CREATE INDEX director_scene_list_idx ON director_scenes(deleted_at,updated_at DESC,id);
CREATE TABLE director_scene_versions (
  scene_id TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>0),
  content_json TEXT NOT NULL CHECK(json_valid(content_json)), saved_at TEXT NOT NULL,
  PRIMARY KEY(scene_id,revision), FOREIGN KEY(scene_id) REFERENCES director_scenes(id) ON DELETE RESTRICT
) STRICT;
CREATE TABLE director_recoveries (
  id TEXT PRIMARY KEY, scene_id TEXT NOT NULL, client_id TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>0),
  base_revision INTEGER NOT NULL CHECK(base_revision>=0), content_json TEXT NOT NULL CHECK(json_valid(content_json)),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  FOREIGN KEY(scene_id) REFERENCES director_scenes(id) ON DELETE RESTRICT, UNIQUE(scene_id,client_id)
) STRICT;
CREATE INDEX director_recovery_scene_idx ON director_recoveries(scene_id,updated_at DESC,id);
CREATE TABLE director_receipts (
  operation_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, result_json TEXT NOT NULL CHECK(json_valid(result_json)), created_at TEXT NOT NULL
) STRICT;
CREATE TABLE director_output_sources (
  export_id TEXT PRIMARY KEY, content_id TEXT NOT NULL,
  snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json)), created_at TEXT NOT NULL,
  FOREIGN KEY(content_id) REFERENCES workbench_managed_content(id) ON DELETE RESTRICT
) STRICT;
CREATE INDEX director_output_content_idx ON director_output_sources(content_id,created_at DESC,export_id);
`
export const DIRECTOR_SCHEMA_V14_MIGRATION = Object.freeze({ version: 14, name: 'director_scenes_recovery_and_frozen_sources', checksum: createHash('sha256').update(DIRECTOR_SCHEMA_V14_SQL).digest('hex'), sql: DIRECTOR_SCHEMA_V14_SQL })

/** Preview attachment only. Legacy document hashes and V14 checksums stay intact. */
export const DIRECTOR_SCHEMA_V17_SQL = `
CREATE TABLE director_scene_previews (
  scene_id TEXT PRIMARY KEY, scene_revision INTEGER NOT NULL CHECK(scene_revision>0),
  frame INTEGER NOT NULL CHECK(frame>=0), data_url TEXT NOT NULL,
  FOREIGN KEY(scene_id) REFERENCES director_scenes(id) ON DELETE RESTRICT
) STRICT;
`
export const DIRECTOR_SCHEMA_V17_MIGRATION = Object.freeze({ version: 17, name: 'director_revision_bound_scene_previews', checksum: createHash('sha256').update(DIRECTOR_SCHEMA_V17_SQL).digest('hex'), sql: DIRECTOR_SCHEMA_V17_SQL })
