import type { TemplateMetadataInput, WorkbenchTemplateSummary } from '../../../shared/workbench/templates'
import { libraryIdentity, libraryRecord, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { parseTemplateMetadata, parseTemplateMutation, templateText } from '../../../shared/workbench/templateValidation'
import type { WorkbenchLibraryService } from '../library/WorkbenchLibraryService'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { WorkbenchOperation, WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { TemplateOperationQueue, templateChildOperationId } from './TemplateOperationQueue'

export type LibraryPromptCopyRequest = Readonly<{ operationId: string; entryId: string; placementId: string; metadata: TemplateMetadataInput }>
export type LibraryPromptCopyIntent = Readonly<{ version: 1; action: 'library_copy'; request: LibraryPromptCopyRequest; prompt: string }>
export class LibraryPromptTemplateCopy {
  constructor(private readonly d: { store: WorkbenchStorePort; library: WorkbenchLibraryService; queue: TemplateOperationQueue }) {}
  async copy(input: LibraryPromptCopyRequest): Promise<WorkbenchTemplateSummary> {
    const request = this.request(input)
    return this.d.queue.run(request.operationId, { action: 'library-copy', request }, async (signal) => {
      let operation = await this.d.store.workbench({ type: 'getOperation', input: { id: request.operationId } })
      if (!operation) {
        const preview = await this.d.library.preview(request.entryId, request.placementId)
        if (preview.kind !== 'text' || preview.text === undefined) throw new WorkbenchInputError('template_source_unavailable', 'The selected original text is unavailable. Export or restore it before creating a template.')
        const intent: LibraryPromptCopyIntent = { version: 1, action: 'library_copy', request, prompt: templateText(preview.text) }
        signal.throwIfAborted()
        operation = await this.d.store.workbench({ type: 'beginOperation', input: { id: request.operationId, kind: 'template_save', fingerprint: workbenchFingerprint({ action: 'library_copy', request }), state: 'captured', privateData: intent, publicResult: {} } })
      }
      const intent = this.intent(operation)
      if (workbenchFingerprint(intent.request) !== workbenchFingerprint(request)) throw new WorkbenchInputError('operation_conflict', 'This template copy was accepted for another original or metadata.')
      if (operation.state === 'cancelled') throw new WorkbenchInputError('template_operation_cancelled', 'This template copy was cancelled. Start a new copy.')
      const accepted = await this.receipt(operation)
      if (accepted) { if (operation.state !== 'completed') await this.update(operation, 'completed', accepted); return accepted }
      if (operation.state === 'completed') throw new WorkbenchInputError('template_receipt_missing', 'The completed copy receipt is missing. No template was recreated.')
      signal.throwIfAborted()
      operation = await this.update(operation, 'committing', {})
      const receipt = await this.d.store.workbench({ type: 'templateMutate', input: this.mutation(operation) })
      const result = await this.d.store.workbench({ type: 'templateGet', input: { id: receipt.templateIds[0]! } })
      if (!result) throw new WorkbenchInputError('template_receipt_missing', 'The copied template is unavailable; its creation will not be repeated.')
      await this.update(operation, 'completed', result.template)
      return result.template
    })
  }
  async cancel(operation: WorkbenchOperation): Promise<void> {
    const receipt = await this.receipt(operation)
    if (operation.state === 'completed' && !receipt) throw new WorkbenchInputError('template_receipt_missing', 'The completed template receipt is missing. Existing data was preserved.')
    await this.update(operation, receipt ? 'completed' : 'cancelled', receipt ?? {})
  }
  async recover(operation: WorkbenchOperation): Promise<void> { if (operation.state === 'committing') { const receipt = await this.receipt(operation); await this.update(operation, receipt ? 'completed' : 'captured', receipt ?? {}) } }
  request(value: LibraryPromptCopyRequest): LibraryPromptCopyRequest {
    if (!libraryRecord(value)) throw new WorkbenchInputError('invalid_template_request', 'Choose an original text entry and template metadata.')
    return { operationId: libraryIdentity(value.operationId), entryId: libraryIdentity(value.entryId), placementId: libraryIdentity(value.placementId), metadata: parseTemplateMetadata(value.metadata) }
  }
  intent(operation: WorkbenchOperation): LibraryPromptCopyIntent {
    const data = operation.privateData
    if (operation.kind !== 'template_save' || !libraryRecord(data) || data.version !== 1 || data.action !== 'library_copy' || !libraryRecord(data.request)) throw new WorkbenchInputError('template_copy_record_invalid', 'The accepted template copy record is invalid.')
    const request = this.request(data.request as LibraryPromptCopyRequest), prompt = templateText(data.prompt)
    if (request.operationId !== operation.id || operation.fingerprint !== workbenchFingerprint({ action: 'library_copy', request })) throw new WorkbenchInputError('template_copy_record_invalid', 'The template copy source identity changed.')
    return { version: 1, action: 'library_copy', request, prompt }
  }
  private mutation(operation: WorkbenchOperation) {
    const intent = this.intent(operation)
    return parseTemplateMutation({ operationId: templateChildOperationId(operation.id, 'library-copy'), type: 'save_prompt', metadata: intent.request.metadata, prompt: intent.prompt })
  }
  private async receipt(operation: WorkbenchOperation): Promise<WorkbenchTemplateSummary | undefined> {
    const mutation = this.mutation(operation), receipt = await this.d.store.workbench({ type: 'templateReceipt', input: { operationId: mutation.operationId } })
    if (!receipt) return undefined
    if (receipt.fingerprint !== workbenchFingerprint({ action: 'template_mutation', request: mutation }) || !libraryRecord(receipt.result) || !Array.isArray(receipt.result.templateIds) || receipt.result.templateIds.length !== 1) throw new WorkbenchInputError('template_receipt_conflict', 'The copied template receipt belongs to another request.')
    const stored = await this.d.store.workbench({ type: 'templateGet', input: { id: libraryIdentity(receipt.result.templateIds[0]) } })
    if (!stored) throw new WorkbenchInputError('template_copy_deleted', 'This copy was already created and is unavailable. It will not be recreated automatically.')
    return stored.template
  }
  private async update(operation: WorkbenchOperation, state: string, publicResult: unknown): Promise<WorkbenchOperation> { const saved = await this.d.store.workbench({ type: 'updateOperation', input: { id: operation.id, expectedRevision: operation.revision, state, privateData: operation.privateData, publicResult } }); this.d.queue.changed(); return saved }
}
