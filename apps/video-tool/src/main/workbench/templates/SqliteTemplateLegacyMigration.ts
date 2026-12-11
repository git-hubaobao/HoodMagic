import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { libraryIdentity, libraryName, libraryRevision, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { templateTags, templateText } from '../../../shared/workbench/templateValidation'
import { SqliteWorkbenchOperations } from '../SqliteWorkbenchOperations'
import { SqliteTemplateCatalog } from './SqliteTemplateCatalog'
import { bumpTemplateRevision, safeTemplateJson } from './SqliteTemplateRecords'
import type { LegacyTemplateMigration } from './TemplateStoreContracts'

const key = (kind: 'folder' | 'prompt', id: string) => `${kind}:${createHash('sha256').update(libraryIdentity(id)).digest('hex')}`

/** Original identities remain valid; migration never overwrites later edits or resurrects a removed folder. */
export class SqliteTemplateLegacyMigration {
  private readonly catalog: SqliteTemplateCatalog
  constructor(private readonly db: DatabaseSync, private readonly now: () => string) { this.catalog = new SqliteTemplateCatalog(db, now) }
  known(input: { ids: readonly string[]; kind: 'prompt' | 'folder' }): readonly string[] {
    if (!Array.isArray(input.ids) || input.ids.length > 500 || !['prompt', 'folder'].includes(input.kind)) throw new WorkbenchInputError('invalid_template_legacy_query', 'Invalid legacy template identity query.')
    return input.ids.map(libraryIdentity).filter((id) => Boolean(this.db.prepare('SELECT 1 FROM workbench_template_legacy_mappings WHERE source_key=?').get(key(input.kind, id))))
  }
  migrate(input: LegacyTemplateMigration): { migratedTemplates: number; migratedFolders: number } {
    if (!Array.isArray(input.folders) || input.folders.length > 1000 || !Array.isArray(input.templates) || input.templates.length > 500) throw new WorkbenchInputError('template_migration_batch_limit', 'Migrate bounded template and folder batches.')
    let migratedTemplates = 0, migratedFolders = 0
    const pending = new Map(input.folders.map((folder) => [libraryIdentity(folder.legacyId), folder]))
    if (pending.size !== input.folders.length || new Set(input.templates.map((item) => libraryIdentity(item.legacyId))).size !== input.templates.length) throw new WorkbenchInputError('duplicate_legacy_template', 'A legacy template or category identity is duplicated.')
    while (pending.size) {
      let progressed = false
      for (const [id, folder] of pending) {
        const previous = this.db.prepare('SELECT entity_id FROM workbench_template_legacy_mappings WHERE source_key=?').get(key('folder', id))
        if (previous) { pending.delete(id); progressed = true; continue }
        if (folder.parentLegacyId && pending.has(folder.parentLegacyId)) continue
        const parent = folder.parentLegacyId ? this.db.prepare('SELECT entity_id FROM workbench_template_legacy_mappings WHERE source_key=?').get(key('folder', folder.parentLegacyId)) : undefined
        if (folder.parentLegacyId && !parent) throw new WorkbenchInputError('legacy_template_parent_missing', 'The original template category parent is unavailable. No partial migration was committed.')
        const parentId = parent && this.db.prepare('SELECT 1 FROM workbench_template_folders WHERE id=?').get(parent.entity_id!) ? String(parent.entity_id) : null
        if (this.db.prepare('SELECT 1 FROM workbench_template_folders WHERE id=?').get(id)) throw new WorkbenchInputError('legacy_template_identity_conflict', 'A legacy category identity conflicts with an unrelated folder.')
        this.catalog.createFolder(id, libraryName(folder.name), parentId, libraryRevision(folder.position), true)
        this.record('folder', id, id, folder.compatibility)
        pending.delete(id); progressed = true; migratedFolders++
      }
      if (!progressed) throw new WorkbenchInputError('legacy_template_folder_cycle', 'The original template categories contain a cycle. No partial migration was committed.')
    }
    const roots = new SqliteWorkbenchOperations(this.db, this.now)
    for (const item of input.templates) {
      const id = libraryIdentity(item.legacyId)
      if (this.db.prepare('SELECT 1 FROM workbench_template_legacy_mappings WHERE source_key=?').get(key('prompt', id))) continue
      if (this.catalog.get(id)) throw new WorkbenchInputError('legacy_template_identity_conflict', 'The legacy template identity belongs to an unrelated template.')
      if (!Array.isArray(item.retainedContentIds) || item.retainedContentIds.length > 1000 || typeof item.favorite !== 'boolean' || !Number.isFinite(Date.parse(item.createdAt))) throw new WorkbenchInputError('invalid_legacy_template', 'The legacy template metadata or retained originals are invalid.')
      const folder = item.categoryLegacyId ? this.db.prepare('SELECT entity_id FROM workbench_template_legacy_mappings WHERE source_key=?').get(key('folder', item.categoryLegacyId)) : undefined
      const folderId = folder && this.db.prepare('SELECT 1 FROM workbench_template_folders WHERE id=?').get(folder.entity_id!) ? String(folder.entity_id) : null
      this.catalog.createPrompt(id, templateText(item.prompt), { title: libraryName(item.title), description: '', tags: templateTags(item.tags), favorite: item.favorite, folderId }, { legacy: item.compatibility, createdAt: item.createdAt })
      const contentIds = (item.retainedContentIds as readonly unknown[]).map((value): string => libraryIdentity(value))
      for (const contentId of new Set<string>(contentIds)) roots.retainRoot({ ownerKind: 'template', ownerId: `legacy-template:${createHash('sha256').update(id).digest('hex')}`, referenceId: contentId, contentId })
      this.record('prompt', id, id, item.compatibility)
      migratedTemplates++
    }
    if (migratedFolders || migratedTemplates) bumpTemplateRevision(this.db)
    return { migratedTemplates, migratedFolders }
  }
  private record(kind: 'folder' | 'prompt', oldId: string, id: string, compatibility: unknown): void {
    this.db.prepare('INSERT INTO workbench_template_legacy_mappings(source_key,entity_kind,entity_id,private_json,migrated_at) VALUES(?,?,?,?,?)').run(key(kind, oldId), kind, id, safeTemplateJson(compatibility, 1024 * 1024), this.now())
  }
}
