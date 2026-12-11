import { createHash } from 'node:crypto'
import { lstat, realpath } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { Dialog } from 'electron'
import type { PromptTemplateExportRequest, PromptTemplateImportInspection, WorkbenchTemplateReceipt } from '../../../shared/workbench/templates'
import { parsePurePromptTemplatePack, type PurePromptTemplatePack } from '../../../shared/workbench/promptTemplatePack'
import { libraryIdentity, libraryName, libraryRecord, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { readBoundedRegularFile } from '../../images/readBoundedRegularFile'
import { canonicalWorkbenchJson, workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { WorkbenchOperation, WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { allocateProjectExportStage, beginProjectExportStage, discardProjectExportStage, parseProjectExportStage, projectExportStagePayload, projectExportStageExists, publishProjectExportStage, type ProjectExportStage } from '../projects/ProjectExportStage'
import { publishPreparedProjectFile } from '../projects/PreparedProjectFiles'
import { parsePromptTemplateDocument } from './PromptTemplateDocumentImport'
import { TemplateOperationQueue, templateChildOperationId } from './TemplateOperationQueue'

const PACK_BYTES = 16 * 1024 * 1024
const sha = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex')
const fileName = (title: string) => title.replace(/[\\/:*?"<>|\u0000-\u001f]/gu, '-').replace(/[ .]+$/u, '').slice(0, 100) || 'Templates'
type ImportIntent = Readonly<{ version: 1; action: 'prompt_import'; sourceDigest: string; document: PurePromptTemplatePack; compatibility: Readonly<Record<string, unknown>>; compatibilityCount: number }>
type ExportIntent = Readonly<{ version: 1; action: 'prompt_export'; request: PromptTemplateExportRequest; document: PurePromptTemplatePack; digest: string; destination?: string; destinationSignature?: string; staging?: ProjectExportStage }>
const signature = async (path: string): Promise<string> => {
  try { const info = await lstat(path); if (!info.isFile() || info.isSymbolicLink()) throw new WorkbenchInputError('unsafe_template_file', 'Choose a regular template file, not a directory or symbolic link.'); return `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}` }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'absent'; throw error }
}

/** Pure prompt packs never dereference imported model, credential, URL or preview identities. */
export class PromptTemplateTransfers {
  constructor(private readonly d: { dataDirectory: string; store: WorkbenchStorePort; queue: TemplateOperationQueue; dialog: Pick<Dialog, 'showOpenDialog' | 'showSaveDialog'>; reportFailure?(code: string): void }) {}

  async inspect(operationId: string): Promise<PromptTemplateImportInspection | undefined> {
    libraryIdentity(operationId)
    return this.d.queue.run(operationId, { action: 'inspect-prompt-pack' }, async (signal) => {
      const existing = await this.d.store.workbench({ type: 'getOperation', input: { id: operationId } })
      if (existing) return this.inspection(existing)
      const selected = await this.d.dialog.showOpenDialog({ title: '导入文本模板 / Import prompt templates', properties: ['openFile'], filters: [{ name: 'HoodMagic prompt templates', extensions: ['json'] }] })
      if (selected.canceled || !selected.filePaths[0]) return undefined
      signal.throwIfAborted()
      const path = selected.filePaths[0], before = await signature(path)
      const bytes = await readBoundedRegularFile(path, PACK_BYTES)
      if (before === 'absent' || await signature(path) !== before) throw new WorkbenchInputError('template_source_changed', 'The selected template file changed while it was read. Nothing was imported.')
      const parsed = parsePromptTemplateDocument(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)))
      const intent: ImportIntent = { version: 1, action: 'prompt_import', sourceDigest: sha(bytes), document: parsed.document, compatibility: parsed.compatibility, compatibilityCount: parsed.compatibilityCount }
      signal.throwIfAborted()
      const operation = await this.d.store.workbench({ type: 'beginOperation', input: { id: operationId, kind: 'template_import', fingerprint: workbenchFingerprint({ action: intent.action, sourceDigest: intent.sourceDigest, document: intent.document, compatibility: intent.compatibility }), state: 'inspected', privateData: intent, publicResult: {} } })
      this.d.queue.changed(); return this.inspection(operation)
    })
  }
  async get(operationId: string): Promise<PromptTemplateImportInspection | undefined> {
    const operation = await this.d.store.workbench({ type: 'getOperation', input: { id: libraryIdentity(operationId) } })
    return operation ? this.inspection(operation) : undefined
  }
  async publish(operationId: string): Promise<PromptTemplateImportInspection> {
    return this.d.queue.run(libraryIdentity(operationId), { action: 'publish-prompt-pack' }, async (signal) => {
      let operation = await this.require(operationId), intent = this.importIntent(operation)
      if (operation.state === 'cancelled') throw new WorkbenchInputError('template_operation_cancelled', 'This import was cancelled. Inspect the file again as a new operation.')
      const accepted = await this.importReceipt(operation, intent)
      if (accepted) {
        if (operation.state !== 'completed') operation = await this.update(operation, 'completed', intent, accepted)
        return this.inspection(operation)
      }
      if (operation.state === 'completed') throw new WorkbenchInputError('template_receipt_missing', 'The committed import receipt is missing. Existing templates were not recreated.')
      signal.throwIfAborted()
      operation = await this.update(operation, 'committing', intent, {})
      // No cancellation after this local transaction: it either commits all templates and
      // its receipt, or none. A lost acknowledgement is resolved from that same receipt.
      const receipt = await this.d.store.workbench({ type: 'templateImportPrompts', input: { operationId: templateChildOperationId(operation.id, 'prompt-import'), document: intent.document, compatibility: intent.compatibility } })
      operation = await this.update(operation, 'completed', intent, receipt)
      return this.inspection(operation)
    })
  }

  async export(input: PromptTemplateExportRequest): Promise<{ cancelled: boolean; count?: number }> {
    const request = this.exportRequest(input)
    return this.d.queue.run(request.operationId, { action: 'export-prompt-pack', request }, async (signal) => {
      let operation = await this.d.store.workbench({ type: 'getOperation', input: { id: request.operationId } })
      if (!operation) {
        const document = await this.d.store.workbench({ type: 'templateCapturePrompts', input: { ids: request.templateIds, title: request.name } })
        const intent: ExportIntent = { version: 1, action: 'prompt_export', request, document, digest: sha(`${canonicalWorkbenchJson(document)}\n`) }
        signal.throwIfAborted()
        operation = await this.d.store.workbench({ type: 'beginOperation', input: { id: request.operationId, kind: 'template_export', fingerprint: workbenchFingerprint(request), state: 'captured', privateData: intent, publicResult: {} } })
      }
      let intent = this.exportIntent(operation)
      if (operation.fingerprint !== workbenchFingerprint(request)) throw new WorkbenchInputError('operation_conflict', 'This export was accepted with a different template selection or name.')
      if (operation.state === 'completed' || operation.state === 'cancelled') { await this.cleanupExport(intent); return operation.state === 'completed' ? { cancelled: false, count: intent.document.templates.length } : { cancelled: true } }
      if (!intent.destination) {
        const selected = await this.d.dialog.showSaveDialog({ title: '导出文本模板 / Export prompt templates', defaultPath: `${fileName(request.name)}.json`, filters: [{ name: 'HoodMagic prompt templates', extensions: ['json'] }], properties: ['showOverwriteConfirmation', 'createDirectory'] })
        if (selected.canceled || !selected.filePath) return { cancelled: true }
        signal.throwIfAborted()
        const destination = join(await realpath(dirname(selected.filePath)), basename(selected.filePath))
        intent = { ...intent, destination, destinationSignature: await signature(destination) }
        operation = await this.update(operation, 'captured', intent, {})
      }
      if (await this.outputMatches(intent)) {
        operation = await this.update(operation, 'completed', intent, { cancelled: false, count: intent.document.templates.length })
        await this.cleanupExport(intent); return { cancelled: false, count: intent.document.templates.length }
      }
      if (await signature(intent.destination!) !== intent.destinationSignature) throw new WorkbenchInputError('template_export_destination_changed', 'The selected destination changed. Start a new export; the existing file was not overwritten.')
      if (intent.staging) await this.cleanupExport(intent, true)
      const staging = await allocateProjectExportStage(operation.id, intent.destination!, this.d.dataDirectory)
      intent = { ...intent, staging }
      operation = await this.update(operation, 'writing', intent, {})
      await beginProjectExportStage(staging)
      const bytes = Buffer.from(`${canonicalWorkbenchJson(intent.document)}\n`, 'utf8')
      if (bytes.length > PACK_BYTES) throw new WorkbenchInputError('template_pack_size_limit', 'The selected template pack exceeds 16 MiB.')
      signal.throwIfAborted()
      await publishPreparedProjectFile(staging.directory, projectExportStagePayload(staging, 'zip'), { bytes })
      this.d.queue.progress({ operationId: operation.id, phase: 'writing', completed: bytes.length, total: bytes.length, bytes: bytes.length })
      signal.throwIfAborted()
      if (await signature(intent.destination!) !== intent.destinationSignature) throw new WorkbenchInputError('template_export_destination_changed', 'The destination changed during export and was not overwritten.')
      await publishProjectExportStage(staging, 'zip', intent.destination!)
      await this.update(operation, 'completed', intent, { cancelled: false, count: intent.document.templates.length })
      await this.cleanupExport(intent)
      return { cancelled: false, count: intent.document.templates.length }
    })
  }

  async cancel(operation: WorkbenchOperation): Promise<void> {
    if (operation.kind === 'template_import') {
      const intent = this.importIntent(operation), receipt = await this.importReceipt(operation, intent)
      await this.update(operation, receipt ? 'completed' : 'cancelled', intent, receipt ?? {})
    } else if (operation.kind === 'template_export') {
      const intent = this.exportIntent(operation), completed = operation.state === 'completed' || await this.outputMatches(intent)
      await this.update(operation, completed ? 'completed' : 'cancelled', intent, completed ? { cancelled: false, count: intent.document.templates.length } : { cancelled: true })
      await this.cleanupExport(intent)
    }
  }
  async recover(operation: WorkbenchOperation): Promise<void> {
    if (operation.kind === 'template_import' && operation.state === 'committing') {
      const intent = this.importIntent(operation), receipt = await this.importReceipt(operation, intent)
      await this.update(operation, receipt ? 'completed' : 'inspected', intent, receipt ?? {})
    }
    if (operation.kind === 'template_export' && operation.state === 'writing') {
      const intent = this.exportIntent(operation), completed = await this.outputMatches(intent)
      await this.cleanupExport(intent, true)
      const { staging: _staging, ...retained } = intent
      await this.update(operation, completed ? 'completed' : 'captured', retained, completed ? { cancelled: false, count: intent.document.templates.length } : {})
    }
  }
  importIntent(operation: WorkbenchOperation): ImportIntent {
    const value = operation.privateData
    if (operation.kind !== 'template_import' || !libraryRecord(value) || value.version !== 1 || value.action !== 'prompt_import' || typeof value.sourceDigest !== 'string' || !/^[a-f0-9]{64}$/u.test(value.sourceDigest) || !libraryRecord(value.compatibility) || !Number.isSafeInteger(value.compatibilityCount)) throw new WorkbenchInputError('template_import_record_invalid', 'The accepted prompt import is invalid. Existing content was preserved.')
    parsePurePromptTemplatePack(value.document)
    if (operation.fingerprint !== workbenchFingerprint({ action: value.action, sourceDigest: value.sourceDigest, document: value.document, compatibility: value.compatibility })) throw new WorkbenchInputError('template_import_record_invalid', 'The prompt import identity changed.')
    return value as unknown as ImportIntent
  }
  exportIntent(operation: WorkbenchOperation): ExportIntent {
    const value = operation.privateData
    if (operation.kind !== 'template_export' || !libraryRecord(value) || value.version !== 1 || value.action !== 'prompt_export' || !libraryRecord(value.request) || typeof value.digest !== 'string') throw new WorkbenchInputError('template_export_record_invalid', 'The accepted prompt export is invalid. No destination was changed.')
    const request = this.exportRequest(value.request as PromptTemplateExportRequest)
    if (operation.fingerprint !== workbenchFingerprint(request)) throw new WorkbenchInputError('template_export_record_invalid', 'The accepted export request changed.')
    parsePurePromptTemplatePack(value.document)
    if (sha(`${canonicalWorkbenchJson(value.document)}\n`) !== value.digest) throw new WorkbenchInputError('template_export_record_invalid', 'The frozen template content changed.')
    if (value.destination !== undefined && typeof value.destination !== 'string') throw new WorkbenchInputError('template_export_record_invalid', 'The accepted destination is invalid.')
    if (value.staging !== undefined) parseProjectExportStage(value.staging, operation.id, value.destination as string)
    return value as unknown as ExportIntent
  }
  private inspection(operation: WorkbenchOperation): PromptTemplateImportInspection {
    const intent = this.importIntent(operation), receipt = operation.publicResult
    return { operationId: operation.id, templateCount: intent.document.templates.length, folderCount: intent.document.folders.length, titles: intent.document.templates.map((template) => template.title), legacyCompatibilityCount: intent.compatibilityCount, state: operation.state === 'completed' || operation.state === 'cancelled' ? operation.state : 'inspected', ...(operation.state === 'completed' && libraryRecord(receipt) && Array.isArray(receipt.templateIds) ? { templateIds: receipt.templateIds.map(libraryIdentity) } : {}) }
  }
  private async importReceipt(operation: WorkbenchOperation, intent: ImportIntent): Promise<WorkbenchTemplateReceipt | undefined> {
    const id = templateChildOperationId(operation.id, 'prompt-import'), receipt = await this.d.store.workbench({ type: 'templateReceipt', input: { operationId: id } })
    if (!receipt) return undefined
    if (receipt.fingerprint !== workbenchFingerprint({ action: 'import_text_templates', document: parsePurePromptTemplatePack(intent.document), compatibility: intent.compatibility }) || !libraryRecord(receipt.result) || receipt.result.operationId !== id || !Array.isArray(receipt.result.templateIds) || receipt.result.templateIds.length !== intent.document.templates.length || !Number.isSafeInteger(receipt.result.revision)) throw new WorkbenchInputError('template_receipt_conflict', 'The committed import receipt does not match this frozen template pack.')
    return { operationId: id, revision: Number(receipt.result.revision), templateIds: receipt.result.templateIds.map(libraryIdentity) }
  }
  private exportRequest(value: PromptTemplateExportRequest): PromptTemplateExportRequest {
    if (!libraryRecord(value) || !Array.isArray(value.templateIds) || value.templateIds.length < 1 || value.templateIds.length > 500) throw new WorkbenchInputError('invalid_template_selection', 'Choose between 1 and 500 prompt templates.')
    const templateIds = value.templateIds.map(libraryIdentity)
    if (new Set(templateIds).size !== templateIds.length) throw new WorkbenchInputError('invalid_template_selection', 'A prompt template was selected twice.')
    return { operationId: libraryIdentity(value.operationId), name: libraryName(value.name), templateIds }
  }
  private async outputMatches(intent: ExportIntent): Promise<boolean> {
    if (!intent.destination) return false
    try {
      if (await signature(intent.destination) === 'absent') return false
      return sha(await readBoundedRegularFile(intent.destination, PACK_BYTES)) === intent.digest
    } catch { return false }
  }
  private async cleanupExport(intent: ExportIntent, strict = false): Promise<void> {
    if (!intent.staging) return
    try { if (await projectExportStageExists(intent.staging)) await discardProjectExportStage(intent.staging) }
    catch (error) { this.d.reportFailure?.('template_export_staging_cleanup_failed'); if (strict) throw error }
  }
  private async require(id: string): Promise<WorkbenchOperation> { const operation = await this.d.store.workbench({ type: 'getOperation', input: { id: libraryIdentity(id) } }); if (!operation) throw new WorkbenchInputError('template_operation_missing', 'The inspected template import is unavailable.'); return operation }
  private async update(operation: WorkbenchOperation, state: string, privateData: ImportIntent | ExportIntent, publicResult: unknown): Promise<WorkbenchOperation> { const saved = await this.d.store.workbench({ type: 'updateOperation', input: { id: operation.id, expectedRevision: operation.revision, state, privateData, publicResult } }); this.d.queue.changed(); return saved }
}
