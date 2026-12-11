import { createCanvasTemplatePreview, parseCanvasTemplatePreview } from '../../../shared/workbench/canvasTemplatePreview'
import { SqliteCanvasTemplateContexts } from './SqliteCanvasTemplateContexts'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { CanvasTemplateVersionSummary, WorkbenchTemplateSummary } from '../../../shared/workbench/templates'
import { parseTemplateMetadata, parseTemplateSlots } from '../../../shared/workbench/templateValidation'
export { parseTemplateSlots } from '../../../shared/workbench/templateValidation'
import { validateCanvasTemplateBundle } from './validateCanvasTemplateBundle'
import { libraryIdentity, libraryName, libraryRecord, libraryRevision, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { workbenchJson } from '../SqliteWorkbenchRecords'
import { SqliteWorkbenchOperations } from '../SqliteWorkbenchOperations'
import { SqliteTemplateCatalog } from './SqliteTemplateCatalog'
import { bumpTemplateRevision, safeTemplateJson, templateSearchText, type TemplateRow } from './SqliteTemplateRecords'
import type { SaveCanvasTemplateVersion, StoredCanvasTemplateVersion } from './TemplateStoreContracts'

export class SqliteCanvasTemplateVersions {
  private readonly catalog: SqliteTemplateCatalog
  constructor(private readonly db: DatabaseSync, private readonly now: () => string) { this.catalog = new SqliteTemplateCatalog(db, now) }
  get(input: { id: string; version?: number }): StoredCanvasTemplateVersion | undefined {
    const current = this.catalog.get(libraryIdentity(input.id))
    if (!current) return undefined
    if (current.template.kind !== 'canvas') throw new WorkbenchInputError('template_kind_mismatch', 'Choose a Canvas template version.')
    const version = input.version === undefined ? current.template.version : libraryRevision(input.version)
    const row = this.db.prepare('SELECT * FROM workbench_template_versions WHERE template_id=? AND version=?').get(input.id, version) as TemplateRow | undefined
    if (!row) return undefined
    const bundle = workbenchJson<unknown>(row.bundle_json)
    validateCanvasTemplateBundle(bundle)
    return { summary: this.summary(row), bundle }
  }
  list(input: { id: string; cursor?: number; limit?: number }): { items: readonly CanvasTemplateVersionSummary[]; nextCursor?: number } {
    const id = libraryIdentity(input.id), limit = input.limit === undefined ? 100 : libraryRevision(input.limit)
    if (limit < 1 || limit > 100) throw new WorkbenchInputError('invalid_template_page', 'Read at most 100 template versions per page.')
    const rows = this.db.prepare(`SELECT template_id,version,created_at,summary_json FROM workbench_template_versions WHERE template_id=?${input.cursor === undefined ? '' : ' AND version<?'} ORDER BY version DESC LIMIT ?`).all(id, ...(input.cursor === undefined ? [] : [libraryRevision(input.cursor)]), limit + 1) as TemplateRow[]
    const items = rows.slice(0, limit).map((row) => this.summary(row))
    return { items, ...(rows.length > limit && items.length ? { nextCursor: items[items.length - 1]!.version } : {}) }
  }
  save(value: SaveCanvasTemplateVersion): WorkbenchTemplateSummary {
    libraryIdentity(value.operationId)
    if ((value.id === undefined) !== (value.expectedRevision === undefined) || typeof value.includesExamples !== 'boolean') throw new WorkbenchInputError('invalid_template_version', 'Updating a Canvas template requires its current revision.')
    const metadata = parseTemplateMetadata(value.metadata), requiredSlots = parseTemplateSlots(value.requiredSlots), bundle = value.bundle
    validateCanvasTemplateBundle(bundle)
    if (requiredSlots.some((slot) => !bundle.canvas.nodes.some((node) => node.id === slot.nodeId))) throw new WorkbenchInputError('invalid_template_slots', 'A required slot points to a missing template node.')
    safeTemplateJson(bundle) // Bound and validate JSON, but keep the original document key order below.
    const input = { ...value, metadata, requiredSlots }, scoped = { action: 'save_canvas_template_version', input }
    const receipt = this.catalog.receipt<WorkbenchTemplateSummary>(value.operationId, scoped)
    if (receipt) { if (!this.catalog.get(receipt.id)) throw new WorkbenchInputError('template_purged', 'This saved template was permanently deleted. Start a new save to archive the current Canvas.'); return receipt }
    this.catalog.assertMetadata(metadata)
    const id = value.id === undefined ? randomUUID() : libraryIdentity(value.id), timestamp = this.now()
    let version = 1
    if (value.id) {
      const row = this.catalog.row(id); this.catalog.assertRevision(row, value.expectedRevision!); this.catalog.assertWritable(row)
      if (row.kind !== 'canvas') throw new WorkbenchInputError('template_kind_mismatch', 'A prompt template cannot become a Canvas blueprint.')
      version = Number(row.current_version) + 1
      this.catalog.setMetadata(id, metadata, null)
      this.db.prepare('UPDATE workbench_templates SET current_version=? WHERE id=?').run(version, id)
    } else {
      this.db.prepare("INSERT INTO workbench_templates(id,kind,title,description,tags_json,favorite,folder_id,prompt_text,search_text,created_at,updated_at) VALUES(?,'canvas',?,?,?,?,?,NULL,?,?,?)").run(id, metadata.title, metadata.description, safeTemplateJson(metadata.tags), metadata.favorite ? 1 : 0, metadata.folderId, templateSearchText([metadata.title, metadata.description, metadata.tags.join(' ')].join('\n')), timestamp, timestamp)
    }
    const originals = bundle.manifest.files.filter((file) => file.path.startsWith('blobs/'))
    const preview = createCanvasTemplatePreview(bundle)
    const summary: CanvasTemplateVersionSummary = {
      ...(preview ? { preview } : {}),
      templateId: id, version, createdAt: timestamp, title: metadata.title, nodeCount: bundle.canvas.nodes.length, edgeCount: bundle.canvas.edges.length,
      outputCount: bundle.results.reduce((count, result) => count + result.outputs.length, 0), originalBytes: originals.reduce((sum, file) => sum + file.sizeBytes, 0),
      includesExamples: value.includesExamples, requiredSlots, externalDependencies: bundle.manifest.externalDependencies, runtimeBindingHints: bundle.manifest.runtimeBindingHints,
    }
    this.db.prepare('INSERT INTO workbench_template_versions(template_id,version,created_at,summary_json,bundle_json) VALUES(?,?,?,?,?)').run(id, version, timestamp, safeTemplateJson(summary), JSON.stringify(bundle))
    const roots = new SqliteWorkbenchOperations(this.db, this.now)
    for (const file of originals) {
      if (!/^blobs\/[a-f0-9]{64}\.[a-z0-9]{1,12}$/u.test(file.path)) throw new WorkbenchInputError('invalid_template_original', 'The template original identity is invalid.')
      const contentId = file.path.slice(6), content = roots.getContent(contentId)
      if (!content || content.sha256 !== file.sha256 || content.sizeBytes !== file.sizeBytes || content.mimeType !== file.mimeType) throw new WorkbenchInputError('template_original_missing', 'An immutable template original was not registered or does not match its bytes.')
      roots.retainRoot({ ownerKind: 'template', ownerId: `${id}@${version}`, referenceId: contentId, contentId })
    }
    if (value.workspaceItemId) new SqliteCanvasTemplateContexts(this.db, this.now).put({ workspaceItemId: value.workspaceItemId, title: metadata.title, folderId: metadata.folderId, templateId: id, baseTemplateVersion: version, templateRevision: this.catalog.get(id)!.template.revision, ...(value.savedGraphRevision === undefined ? {} : { savedGraphRevision: value.savedGraphRevision }) })
    bumpTemplateRevision(this.db)
    return this.catalog.commitReceipt(value.operationId, scoped, this.catalog.get(id)!.template)
  }
  private summary(row: TemplateRow): CanvasTemplateVersionSummary {
    const value = workbenchJson<CanvasTemplateVersionSummary>(row.summary_json)
    if (!libraryRecord(value) || value.templateId !== row.template_id || value.version !== row.version || !Array.isArray(value.externalDependencies) || !Array.isArray(value.runtimeBindingHints)) throw new WorkbenchInputError('template_version_damaged', 'This immutable template version is damaged; other versions have not been changed.')
    return { ...(parseCanvasTemplatePreview(value.preview) ? { preview: parseCanvasTemplatePreview(value.preview)! } : {}), templateId: libraryIdentity(value.templateId), version: libraryRevision(value.version), createdAt: String(row.created_at), title: libraryName(value.title), nodeCount: libraryRevision(value.nodeCount), edgeCount: libraryRevision(value.edgeCount), outputCount: libraryRevision(value.outputCount), originalBytes: libraryRevision(value.originalBytes), includesExamples: value.includesExamples === true, requiredSlots: parseTemplateSlots(value.requiredSlots), externalDependencies: value.externalDependencies, runtimeBindingHints: value.runtimeBindingHints }
  }
}
