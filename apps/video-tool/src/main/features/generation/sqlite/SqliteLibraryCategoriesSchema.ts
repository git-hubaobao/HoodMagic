import { createHash } from 'node:crypto'

const sql = `
CREATE TABLE workbench_library_categories (
  entry_id TEXT NOT NULL REFERENCES workbench_library_entries(id) ON DELETE RESTRICT,
  category TEXT NOT NULL CHECK(category IN ('portrait')),
  PRIMARY KEY(entry_id, category)
) STRICT;
CREATE TABLE workbench_portrait_migrations (
  entry_id TEXT PRIMARY KEY REFERENCES workbench_library_entries(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK(version = 1), migrated_at TEXT NOT NULL
) STRICT;
`
export const LIBRARY_CATEGORIES_V23_MIGRATION = Object.freeze({ version: 23, name: 'library_portrait_categories_and_legacy_mapping', sql, checksum: createHash('sha256').update(sql).digest('hex') })
