import type { DatabaseSync } from 'node:sqlite'
import type { CanvasTemplateEditContext } from '../../../shared/workbench/templates'
import { libraryIdentity, libraryName, libraryRevision, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { SqliteTemplateCatalog } from './SqliteTemplateCatalog'

type Row = Record<string, unknown>
/** Associations are independent records; neither Canvas nor template deletion cascades to the other. */
export class SqliteCanvasTemplateContexts {
  constructor(private readonly db: DatabaseSync, private readonly now: () => string) {}
  get(workspaceItemId: string): CanvasTemplateEditContext | undefined {
    const row = this.db.prepare('SELECT * FROM workbench_template_edit_contexts WHERE workspace_item_id=?').get(libraryIdentity(workspaceItemId))
    return row ? this.project(row) : undefined
  }
  list(templateId: string): readonly CanvasTemplateEditContext[] {
    return this.db.prepare('SELECT * FROM workbench_template_edit_contexts WHERE template_id=? ORDER BY updated_at DESC,workspace_item_id').all(libraryIdentity(templateId)).map((row) => this.project(row))
  }
  put(value: CanvasTemplateEditContext): CanvasTemplateEditContext {
    const id = libraryIdentity(value.workspaceItemId), title = libraryName(value.title), folderId = value.folderId === null ? null : libraryIdentity(value.folderId)
    if (value.templateId) {
      const current = new SqliteTemplateCatalog(this.db, this.now).get(libraryIdentity(value.templateId))
      if (!current || current.template.kind !== 'canvas' || current.template.deletedAt || current.template.revision !== libraryRevision(value.templateRevision) || current.template.version !== libraryRevision(value.baseTemplateVersion)) throw new WorkbenchInputError('template_revision_conflict', 'The template changed before its editing association was saved.')
    }
    this.db.prepare(`INSERT INTO workbench_template_edit_contexts(workspace_item_id,template_id,base_template_version,template_revision,saved_graph_revision,title,folder_id,updated_at)
      VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(workspace_item_id) DO UPDATE SET template_id=excluded.template_id,base_template_version=excluded.base_template_version,template_revision=excluded.template_revision,saved_graph_revision=excluded.saved_graph_revision,title=excluded.title,folder_id=excluded.folder_id,updated_at=excluded.updated_at`).run(id, value.templateId ?? null, value.templateId ? value.baseTemplateVersion! : null, value.templateId ? value.templateRevision! : null, value.savedGraphRevision === undefined ? null : libraryRevision(value.savedGraphRevision), title, folderId, this.now())
    return this.get(id)!
  }
  private project(row: Row): CanvasTemplateEditContext {
    return { workspaceItemId: String(row.workspace_item_id), title: String(row.title), folderId: row.folder_id === null ? null : String(row.folder_id), ...(row.template_id === null ? {} : { templateId: String(row.template_id), baseTemplateVersion: Number(row.base_template_version), templateRevision: Number(row.template_revision) }), ...(row.saved_graph_revision === null ? {} : { savedGraphRevision: Number(row.saved_graph_revision) }) }
  }
}
