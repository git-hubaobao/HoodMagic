import { withContentPublication } from '../../persistence/ContentPublicationGate'
import type { Dialog } from 'electron'
import type { CanvasTemplateInstanceRequest, WorkbenchTemplateDetail, WorkbenchTemplateMutation, WorkbenchTemplateOperation, WorkbenchTemplateQuery, WorkbenchTemplatesApi, TemplateOperationResume, TemplateOperationCancelResult } from '../../../shared/workbench/templates'
import type { ProjectTransferProgress } from '../../../shared/workbench/portableProject'
import { libraryIdentity, libraryName, libraryRecord, libraryRevision, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { parseTemplateMetadata, parseTemplateMutation, parseTemplateQuery } from '../../../shared/workbench/templateValidation'
import type { VideoToolDataStore } from '../../videoToolDataStore'
import type { WorkbenchLibraryService } from '../library/WorkbenchLibraryService'
import type { WorkbenchProjectRuntime } from '../projects/WorkbenchProjectRuntime'
import type { WorkbenchOperation, WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { LegacyTemplateMigration } from './LegacyTemplateMigration'
import { TemplateOperationQueue, templateChildOperationId } from './TemplateOperationQueue'
import { CanvasTemplateService } from './CanvasTemplateService'
import { isSequenceWorkflowInstanceRecipe } from '../../workflows/CanvasSequenceWorkflowInstance'
import { compareSequenceTemplateVersions } from './SequenceTemplateVersionDiff'
import { PromptTemplateTransfers } from './PromptTemplateTransfers'
import { LibraryPromptTemplateCopy } from './LibraryPromptTemplateCopy'

type Api = WorkbenchTemplatesApi
type Argument<K extends keyof Api> = Api[K] extends (...args: infer P) => unknown ? P[0] : never

/** One catalog for pure prompt documents and versioned Canvas blueprints. No provider execution enters this service. */
export class WorkbenchTemplateService implements WorkbenchTemplatesApi {
  private readonly queue: TemplateOperationQueue
  private readonly canvas: CanvasTemplateService
  private readonly prompts: PromptTemplateTransfers
  private readonly copies: LibraryPromptTemplateCopy
  private readonly migration: LegacyTemplateMigration
  private readonly stopProjectProgress: () => void
  private ready: Promise<void> | undefined
  private closing = false
  constructor(private readonly d: {
    dataDirectory: string; store: WorkbenchStorePort; library: WorkbenchLibraryService; projects: WorkbenchProjectRuntime
    readLegacy(): ReturnType<VideoToolDataStore['readPromptTemplateMigrationSnapshot']>
    dialog: Pick<Dialog, 'showOpenDialog' | 'showSaveDialog'>; reportFailure?(code: string): void
  }) {
    this.queue = new TemplateOperationQueue(d.reportFailure)
    this.canvas = new CanvasTemplateService({ ...d, managed: d.library.managed, readData: () => d.library.dependencies.readData(), queue: this.queue })
    this.prompts = new PromptTemplateTransfers({ ...d, queue: this.queue })
    this.copies = new LibraryPromptTemplateCopy({ ...d, queue: this.queue })
    this.migration = new LegacyTemplateMigration({ ...d, readSource: d.readLegacy })
    this.stopProjectProgress = d.projects.transfers.subscribe((progress) => {
      const parent = this.queue.activeIds().find((id) => id === progress.operationId || templateChildOperationId(id, 'source-import') === progress.operationId)
      if (parent) this.queue.progress({ ...progress, operationId: parent })
    })
  }
  initialize(): Promise<void> {
    if (this.closing) return Promise.reject(new WorkbenchInputError('runtime_closing', 'The template library is closing.'))
    if (!this.ready) { const work = this.initializeOnce(); this.ready = work; void work.catch(() => { if (this.ready === work) this.ready = undefined }) }
    return this.ready
  }
  async queryWorkbenchTemplates(query: WorkbenchTemplateQuery) { await this.initialize(); return this.d.store.workbench({ type: 'templateList', input: parseTemplateQuery(query) }) }
  async getWorkbenchTemplate(id: string, version?: number): Promise<WorkbenchTemplateDetail> {
    await this.initialize(); libraryIdentity(id)
    if (version !== undefined && libraryRevision(version) < 1) throw new WorkbenchInputError('invalid_template_version', 'Choose a saved template version.')
    const stored = await this.d.store.workbench({ type: 'templateGet', input: { id } })
    if (!stored) throw new WorkbenchInputError('template_missing', 'The selected template no longer exists.')
    if (stored.template.kind === 'prompt') return { template: stored.template, prompt: stored.prompt!, versions: [] }
    const [canvas, versions] = await Promise.all([this.d.store.workbench({ type: 'templateVersion', input: { id, version: version ?? stored.template.version } }), this.d.store.workbench({ type: 'templateVersions', input: { id, limit: 100 } })])
    if (!canvas) throw new WorkbenchInputError('template_version_missing', 'The selected template version is unavailable.')
    const sequenceVersionDiff = canvas.summary.version > 1 && isSequenceWorkflowInstanceRecipe(canvas.summary.requiredSlots)
      ? compareSequenceTemplateVersions(canvas, await this.d.store.workbench({ type: 'templateVersion', input: { id, version: canvas.summary.version - 1 } }))
      : undefined
    // Private bundles, source paths and legacy compatibility never cross the bridge.
    return { template: stored.template, canvas: canvas.summary, versions: versions.items, ...(sequenceVersionDiff ? { sequenceVersionDiff } : {}) }
  }
  async mutateWorkbenchTemplates(value: WorkbenchTemplateMutation) {
    await this.initialize()
    const request = parseTemplateMutation(value)
    return this.queue.run(request.operationId, request, async (signal) => withContentPublication(this.d.dataDirectory, async () => {
      signal.throwIfAborted()
      try { const receipt = await this.d.store.workbench({ type: 'templateMutate', input: request }); this.queue.changed(); return receipt }
      catch (error) {
        // Bounded diagnostics only, never paths, SQL, bundle contents or raw errors.
        try { this.d.reportFailure?.(error instanceof WorkbenchInputError ? error.code : 'template_mutation_storage_failed') } catch { /* Diagnostics never replace the operation result. */ }
        throw error
      }
    }))
  }
  async getWorkbenchTemplateFolderImpact(folderId: string) { await this.initialize(); return this.d.store.workbench({ type: 'templateFolderImpact', input: { id: libraryIdentity(folderId) } }) }
  async createPromptTemplateFromLibrary(request: Argument<'createPromptTemplateFromLibrary'>) { await this.initialize(); return this.copies.copy(request) }
  async inspectPromptTemplateImport(operationId: string) { await this.initialize(); return this.prompts.inspect(operationId) }
  async getPromptTemplateImport(operationId: string) { await this.initialize(); return this.prompts.get(operationId) }
  async publishPromptTemplateImport(operationId: string) { await this.initialize(); return this.prompts.publish(operationId) }
  async exportPromptTemplates(request: Argument<'exportPromptTemplates'>) { await this.initialize(); return this.prompts.export(request) }
  async createCanvasTemplateDraft(request: Argument<'createCanvasTemplateDraft'>) { await this.initialize(); return this.canvas.draft(request) }
  async openCanvasTemplateEditor(request: Argument<'openCanvasTemplateEditor'>) { await this.initialize(); return this.canvas.editor(request) }
  async getCanvasTemplateEditContext(workspaceItemId: string) { await this.initialize(); return this.canvas.editContext(workspaceItemId) }
  async createBlankCanvasTemplate(request: Argument<'createBlankCanvasTemplate'>) { await this.initialize(); return this.canvas.blank(request) }
  async prepareCanvasTemplate(request: Argument<'prepareCanvasTemplate'>) { await this.initialize(); return this.canvas.prepare(request) }
  async inspectCanvasTemplateImport(request: Argument<'inspectCanvasTemplateImport'>) { await this.initialize(); return this.canvas.inspectImport(request) }
  async getCanvasTemplateSave(operationId: string) { await this.initialize(); return this.canvas.get(operationId) }
  async getCanvasTemplateSaveStatus(operationId: string) { await this.initialize(); return this.canvas.status(operationId) }
  async commitCanvasTemplateSave(operationId: string) { await this.initialize(); return this.canvas.commit(operationId) }
  /** Main-only original-byte check; this is intentionally absent from the
   * Renderer/Preload template API and does not create a native operation. */
  async verifyCanvasTemplateOriginals(id: string, version: number): Promise<void> { await this.initialize(); await this.canvas.verifyCanvasTemplateOriginals(id, version) }
  async prepareCanvasTemplateInstance(request: Argument<'prepareCanvasTemplateInstance'>) { await this.initialize(); return this.canvas.instance(request) }
  async prepareCanvasTemplateExport(request: Argument<'prepareCanvasTemplateExport'>) { await this.initialize(); return this.canvas.prepareExport(request) }
  onWorkbenchTemplatesChanged(listener: () => void) { return this.queue.subscribe(listener) }
  onWorkbenchTemplateProgress(listener: (progress: ProjectTransferProgress) => void) { return this.queue.subscribeProgress(listener) }

  async listWorkbenchTemplateOperations(): Promise<readonly WorkbenchTemplateOperation[]> {
    await this.initialize()
    const operations = await this.d.store.workbench({ type: 'listOperations', input: { kinds: ['template_save', 'template_import', 'template_export', 'canvas_template', 'project_export'], limit: 100 } })
    return operations.flatMap((operation) => {
      if (operation.state === 'purged') return []
      const data = operation.privateData
      if (!libraryRecord(data)) throw new WorkbenchInputError('template_operation_record_invalid', 'A saved operation could not be inspected safely.')
      let resume: TemplateOperationResume, title: string
      if (operation.kind === 'template_save' && data.action === 'library_copy') {
        const intent = this.copies.intent(operation); resume = { kind: 'library_copy', request: intent.request }; title = intent.request.metadata.title
      } else if (operation.kind === 'template_save' || operation.kind === 'template_import' && data.action === 'canvas_import') {
        const intent = this.canvas.intent(operation)
        resume = intent.action === 'canvas_save' ? { kind: 'canvas_save', request: this.canvas.saveRequest(intent.request as Argument<'prepareCanvasTemplate'>) } : intent.action === 'canvas_import' ? { kind: 'canvas_import', request: this.canvas.importRequest(intent.request as Argument<'inspectCanvasTemplateImport'>) } : { kind: 'blank', request: { operationId: operation.id, metadata: parseTemplateMetadata((intent.request as { metadata: unknown }).metadata) } }
        title = intent.metadata?.title ?? (resume.kind === 'canvas_import' ? 'Canvas template import' : resume.request.metadata.title)
      } else if (operation.kind === 'template_import') { const intent = this.prompts.importIntent(operation); resume = { kind: 'prompt_import' }; title = intent.document.title }
      else if (operation.kind === 'template_export') { const intent = this.prompts.exportIntent(operation); resume = { kind: 'prompt_export', request: intent.request }; title = intent.request.name }
      else {
        if (!libraryRecord(data.templateSource)) return []
        const source = data.templateSource
        title = libraryName(source.title)
        if (operation.kind === 'canvas_template') resume = { kind: 'canvas_instance', request: this.canvas.instanceRequest({
          operationId: operation.id, templateId: libraryIdentity(source.templateId), version: libraryRevision(source.version), title,
          ...(data.destination === undefined ? {} : { destination: data.destination as NonNullable<CanvasTemplateInstanceRequest['destination']> }),
          ...(source.slotBindings === undefined ? {} : { slotBindings: source.slotBindings as NonNullable<CanvasTemplateInstanceRequest['slotBindings']> }),
        }) }
        else {
          if (!libraryRecord(data.request)) throw new WorkbenchInputError('template_operation_record_invalid', 'The saved template export request is invalid.')
          resume = { kind: 'canvas_export', request: this.canvas.exportRequest({ operationId: operation.id, templateId: libraryIdentity(source.templateId), version: libraryRevision(source.version), format: data.request.format as 'folder' | 'zip' }) }
        }
      }
      const state: WorkbenchTemplateOperation['state'] = ['completed', 'indexed', 'published'].includes(operation.state) ? 'completed' : operation.state === 'cancelled' ? 'cancelled' : ['captured', 'inspected', 'writing'].includes(operation.state) ? operation.state as 'captured' | 'inspected' | 'writing' : operation.state === 'failed' ? 'failed' : 'preparing'
      return [{ operationId: operation.id, title, updatedAt: operation.updatedAt, running: this.queue.isRunning(operation.id), state, resume }]
    })
  }
  async cancelTemplateOperation(operationId: string): Promise<TemplateOperationCancelResult> {
    await this.initialize(); libraryIdentity(operationId)
    return this.queue.cancel(operationId, async () => {
      const before = await this.d.store.workbench({ type: 'getOperation', input: { id: operationId } })
      if (before && libraryRecord(before.privateData)) {
        if (before.privateData.action === 'canvas_import') await this.d.projects.transfers.cancel(templateChildOperationId(operationId, 'source-import'))
        else if (['canvas_template', 'project_export'].includes(before.kind) && libraryRecord(before.privateData.templateSource)) await this.d.projects.transfers.cancel(operationId)
      }
      const operation = await this.d.store.workbench({ type: 'getOperation', input: { id: operationId } })
      if (!operation) return { operationId, state: 'not_found' }
      if (!libraryRecord(operation.privateData)) throw new WorkbenchInputError('template_operation_record_invalid', 'The accepted template operation is invalid.')
      if (['canvas_template', 'project_export'].includes(operation.kind)) {
        if (!libraryRecord(operation.privateData.templateSource)) throw new WorkbenchInputError('template_operation_scope_mismatch', 'This is not a template-owned project transfer.')
        await this.d.projects.transfers.cancel(operationId)
      } else if (operation.kind === 'template_save' && operation.privateData.action === 'library_copy') await this.copies.cancel(operation)
      else if (operation.kind === 'template_save' || operation.kind === 'template_import' && operation.privateData.action === 'canvas_import') await this.canvas.cancel(operation)
      else if (operation.kind === 'template_import' || operation.kind === 'template_export') await this.prompts.cancel(operation)
      else throw new WorkbenchInputError('template_operation_scope_mismatch', 'This operation does not belong to the template library.')
      this.queue.changed()
      const final = await this.d.store.workbench({ type: 'getOperation', input: { id: operationId } })
      if (!final) return { operationId, state: 'not_found' }
      if (final.state === 'cancelled') return { operationId, state: 'cancelled' }
      if (['completed', 'published', 'indexed'].includes(final.state)) return { operationId, state: 'completed' }
      throw new WorkbenchInputError('template_cancel_unconfirmed', 'The final operation state could not be confirmed. Query the same operation before leaving.')
    })
  }
  async dispose(): Promise<void> {
    this.closing = true
    for (const id of this.queue.activeIds()) this.queue.abort(id)
    this.stopProjectProgress()
    await this.ready?.catch(() => {})
    // Project runtime shutdown aborts its own transfer windows and file jobs; the
    // composition disposes both services together before closing the SQLite worker.
    await this.queue.dispose()
  }
  private async initializeOnce(): Promise<void> {
    await this.migration.run()
    await this.d.projects.transfers.initialize()
    for (const state of ['committing', 'writing']) {
      for (;;) {
        const operations = await this.d.store.workbench({ type: 'listOperations', input: { kinds: ['template_save', 'template_import', 'template_export'], state, limit: 500 } })
        if (!operations.length) break
        for (const operation of operations) {
          if (!libraryRecord(operation.privateData)) throw new WorkbenchInputError('template_operation_record_invalid', 'An interrupted template operation is invalid. Its source was preserved.')
          if (operation.privateData.action === 'library_copy') await this.copies.recover(operation)
          else if (['canvas_save', 'canvas_import', 'blank'].includes(String(operation.privateData.action))) await this.canvas.recover(operation)
          else await this.prompts.recover(operation)
        }
      }
    }
    await this.d.store.workbench({ type: 'templateReleaseTerminalRoots', input: {} })
  }
}
