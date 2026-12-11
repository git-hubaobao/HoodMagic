import { createHash } from 'node:crypto'

// Never edit V12: its checksum is already recorded by installed databases.
export const WORKBENCH_TEMPLATE_SCHEMA_V15_SQL = `
DROP TRIGGER workbench_template_version_no_delete;
CREATE TABLE workbench_template_tombstones (
  template_id TEXT PRIMARY KEY, kind TEXT NOT NULL, revision INTEGER NOT NULL,
  version INTEGER NOT NULL, purged_at TEXT NOT NULL
) STRICT;
CREATE TRIGGER workbench_template_version_delete_only_trashed BEFORE DELETE ON workbench_template_versions
WHEN NOT EXISTS (SELECT 1 FROM workbench_templates t WHERE t.id=OLD.template_id AND t.deleted_at IS NOT NULL)
BEGIN SELECT RAISE(ABORT,'only trashed template versions can be purged'); END;
CREATE TRIGGER workbench_template_delete_only_trashed BEFORE DELETE ON workbench_templates
WHEN OLD.deleted_at IS NULL
BEGIN SELECT RAISE(ABORT,'only trashed templates can be purged'); END;
CREATE TRIGGER workbench_template_no_resurrection BEFORE INSERT ON workbench_templates
WHEN EXISTS (SELECT 1 FROM workbench_template_tombstones WHERE template_id=NEW.id)
BEGIN SELECT RAISE(ABORT,'purged template identity cannot be reused'); END;
CREATE TABLE workbench_template_edit_contexts (
  workspace_item_id TEXT PRIMARY KEY, template_id TEXT, base_template_version INTEGER,
  template_revision INTEGER, saved_graph_revision INTEGER, title TEXT NOT NULL, folder_id TEXT,
  updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX workbench_template_edit_source ON workbench_template_edit_contexts(template_id,updated_at DESC);
`
export const WORKBENCH_TEMPLATE_SCHEMA_V15_MIGRATION = Object.freeze({ version: 15, name: 'template_purge_and_edit_workspaces', checksum: createHash('sha256').update(WORKBENCH_TEMPLATE_SCHEMA_V15_SQL).digest('hex'), sql: WORKBENCH_TEMPLATE_SCHEMA_V15_SQL })
