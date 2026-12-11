import { createHash } from 'node:crypto'

/** Keep v24 byte-for-byte stable; source deletion must not destroy adopted renders. */
export const ANIMATION_LIFECYCLE_SQL = `
CREATE TABLE animation_render_archives (
 id TEXT PRIMARY KEY, animation_id TEXT NOT NULL, request_fingerprint TEXT NOT NULL,
 record_json TEXT NOT NULL CHECK(json_valid(record_json)), updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX animation_archives_document_idx ON animation_render_archives(animation_id,updated_at DESC,id);
CREATE TABLE animation_source_tombstones (animation_id TEXT PRIMARY KEY,purged_at TEXT NOT NULL) STRICT;
CREATE TABLE animation_editor_leases (
 animation_id TEXT PRIMARY KEY, editor_id TEXT NOT NULL, expires_at TEXT NOT NULL,
 FOREIGN KEY(animation_id) REFERENCES animation_documents(id) ON DELETE RESTRICT
) STRICT;
CREATE INDEX animation_catalog_updated_idx ON animation_documents(deleted_at,updated_at DESC,id);
`
export const ANIMATION_LIFECYCLE_V25_MIGRATION = Object.freeze({ version: 25, name: 'animation_catalog_lifecycle_and_retained_renders', checksum: createHash('sha256').update(ANIMATION_LIFECYCLE_SQL).digest('hex'), sql: ANIMATION_LIFECYCLE_SQL })
