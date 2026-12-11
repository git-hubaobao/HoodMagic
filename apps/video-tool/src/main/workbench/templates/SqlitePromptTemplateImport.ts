import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { parsePurePromptTemplatePack } from '../../../shared/workbench/promptTemplatePack'
import { libraryIdentity, libraryRecord, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { WorkbenchTemplateReceipt } from '../../../shared/workbench/templates'
import type { PromptTemplateImportBatch } from './TemplateStoreContracts'
import { SqliteTemplateCatalog } from './SqliteTemplateCatalog'
import { bumpTemplateRevision, safeTemplateJson } from './SqliteTemplateRecords'

export class SqlitePromptTemplateImport {
  constructor(private readonly db: DatabaseSync, private readonly now: () => string) {}
  import(input: PromptTemplateImportBatch): WorkbenchTemplateReceipt {
    const operationId = libraryIdentity(input.operationId), document = parsePurePromptTemplatePack(input.document)
    if (input.compatibility !== undefined && !libraryRecord(input.compatibility)) throw new WorkbenchInputError('invalid_template_compatibility', 'Legacy template compatibility data is invalid.')
    const catalog = new SqliteTemplateCatalog(this.db, this.now), scope = { action: 'import_text_templates', document, ...(input.compatibility === undefined ? {} : { compatibility: input.compatibility }) }
    safeTemplateJson(scope)
    const previous = catalog.receipt<WorkbenchTemplateReceipt>(operationId, scope)
    if (previous) return previous
    const folders = new Map(document.folders.map((folder) => [folder.id, randomUUID()])), pending = new Map(document.folders.map((folder) => [folder.id, folder]))
    while (pending.size) {
      let progress = false
      for (const [oldId, folder] of pending) {
        if (folder.parentId && pending.has(folder.parentId)) continue
        catalog.createFolder(folders.get(oldId)!, folder.name, folder.parentId ? folders.get(folder.parentId)! : null, folder.position, true)
        pending.delete(oldId); progress = true
      }
      if (!progress) throw new WorkbenchInputError('template_pack_folder_cycle', 'Template import did not have a valid folder order.')
    }
    const ids: string[] = []
    for (const template of document.templates) {
      const id = randomUUID(), compatibility = input.compatibility && Object.hasOwn(input.compatibility, template.id) ? input.compatibility[template.id] : undefined
      catalog.createPrompt(id, template.prompt, { title: template.title, description: template.description, tags: template.tags, favorite: template.favorite, folderId: template.folderId ? folders.get(template.folderId)! : null }, compatibility === undefined ? {} : { legacy: compatibility })
      ids.push(id)
    }
    return catalog.commitReceipt(operationId, scope, { operationId, templateIds: ids, revision: bumpTemplateRevision(this.db) })
  }
}
