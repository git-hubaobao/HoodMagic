import type { CanvasTemplateEditContext, CanvasTemplateExportRequest, CanvasTemplateImportRequest, CanvasTemplateInstanceRequest, CanvasTemplateSaveInspection, CanvasTemplateSaveStatus, CanvasTemplateSaveRequest, TemplateMetadataInput, TemplateRequiredSlot, WorkbenchTemplateSummary } from '../../../shared/workbench/templates'
import type { PortableProjectBundle, PortableProjectInspection, CanvasProjectExportInspection, ProjectImportDestination } from '../../../shared/workbench/portableProject'
import { libraryIdentity, libraryName, libraryRecord, libraryRevision, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { parseTemplateMetadata, parseTemplateSlots, templateNullableId } from '../../../shared/workbench/templateValidation'
import { withContentPublication } from '../../persistence/ContentPublicationGate'
import type { WorkbenchOperation, WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { ManagedContentStore } from '../library/ManagedContentStore'
import type { WorkbenchProjectRuntime } from '../projects/WorkbenchProjectRuntime'
import { createBlankCanvasBlueprint, createCanvasTemplateBlueprint } from './CanvasTemplateBlueprint'
import { assembleTemplateSnapshot, resolveTemplateOriginals } from './TemplateSnapshotAssembly'
import { validateCanvasTemplateBundle } from './validateCanvasTemplateBundle'
import { TemplateOperationQueue, templateChildOperationId } from './TemplateOperationQueue'
import type { SaveCanvasTemplateVersion, StoredCanvasTemplateVersion } from './TemplateStoreContracts'
import { assertSequenceWorkflowInstanceRemaps, bindSequenceWorkflowInstance, captureSequenceWorkflowInstanceRecipe, isSequenceWorkflowInstanceRecipe, parseSequenceSelection, parseSequenceSlotBindings, validateSequenceWorkflowInstanceRecipe } from '../../workflows/CanvasSequenceWorkflowInstance'
import { avTemplatePreview } from '../../workflows/SequenceAvTemplate'
import type { VideoToolData } from '@hoodmagic/storage'

type BlankRequest = Readonly<{ operationId: string; metadata: TemplateMetadataInput }>
export type CanvasTemplateIntent = Readonly<{
  archiveContext?: true
  version: 1; action: 'canvas_save' | 'canvas_import' | 'blank'
  request: CanvasTemplateSaveRequest | CanvasTemplateImportRequest | BlankRequest
  metadata?: TemplateMetadataInput; bundle?: PortableProjectBundle; requiredSlots?: readonly TemplateRequiredSlot[]
  includesExamples: boolean; graphRevision: number | null; templateId?: string; expectedTemplateRevision?: number
}>

/** Frozen blueprint versions reuse the portable project transaction rather than a parallel graph persistence model. */
export class CanvasTemplateService {
  constructor(private readonly d: { dataDirectory: string; store: WorkbenchStorePort; managed: ManagedContentStore; projects: WorkbenchProjectRuntime; queue: TemplateOperationQueue; readData(): Promise<VideoToolData>; reportFailure?(code: string): void }) {}

  async draft(value: { operationId: string; folderId: string | null; title: string }): Promise<CanvasTemplateEditContext> {
    if (!libraryRecord(value)) throw new WorkbenchInputError('invalid_template_request', 'Choose a title for the Canvas.')
    const request = { operationId: libraryIdentity(value.operationId), folderId: templateNullableId(value.folderId), title: libraryName(value.title) }
    return this.d.queue.run(request.operationId, { action: 'canvas-template-draft', request }, async () => {
      const existingOperation = await this.d.store.workbench({ type: 'getOperation', input: { id: request.operationId } })
      if (existingOperation) {
        if (!libraryRecord(existingOperation.privateData) || existingOperation.privateData.sourcePath !== `template:${workbenchFingerprint(request)}`) throw new WorkbenchInputError('operation_conflict', 'This draft operation was accepted for another Canvas.')
      } else {
        if (request.folderId) await this.d.store.workbench({ type: 'templateFolderImpact', input: { id: request.folderId } })
        await this.d.projects.transfers.prepareInternal(request.operationId, createBlankCanvasBlueprint(request.title), workbenchFingerprint(request))
      }
      const published = await this.d.projects.transfers.publish({ operationId: request.operationId, title: request.title })
      const existing = await this.d.store.workbench({ type: 'templateEditContext', input: { workspaceItemId: published.workspaceItemId } })
      if (existing) return existing
      return this.d.store.workbench({ type: 'templatePutEditContext', input: { workspaceItemId: published.workspaceItemId, title: request.title, folderId: request.folderId } })
    })
  }
  async editContext(workspaceItemId: string): Promise<CanvasTemplateEditContext | undefined> {
    libraryIdentity(workspaceItemId)
    if (!await this.d.projects.hasWorkspaceItem(workspaceItemId)) return undefined
    return this.d.store.workbench({ type: 'templateEditContext', input: { workspaceItemId } })
  }
  async editor(value: CanvasTemplateInstanceRequest): Promise<CanvasTemplateEditContext> {
    const request = this.instanceRequest(value)
    if (request.destination?.kind === 'current_canvas') throw new WorkbenchInputError('invalid_template_target', 'Open the template editor in an independent Canvas. Merge a template through its instance operation.')
    if (request.slotBindings) throw new WorkbenchInputError('sequence_recipe_instance_only', 'Create an independent recipe instance to bind replacement videos.')
    // Concurrent opens share a template-scoped promise. A second click cannot create a second editor.
    return this.d.queue.run(`template-editor-${request.templateId}`, { action: 'open-template-editor', templateId: request.templateId, version: request.version }, async () => {
      const template = await this.d.store.workbench({ type: 'templateGet', input: { id: request.templateId } })
      if (!template || template.template.kind !== 'canvas' || template.template.deletedAt) throw new WorkbenchInputError('template_unavailable', 'Restore the Canvas template before opening its editor.')
      if (template.template.version !== request.version) throw new WorkbenchInputError('template_revision_conflict', 'Open the latest saved template version for editing, or create an independent Canvas from this historical version.')
      const contexts = await this.d.store.workbench({ type: 'templateEditorContexts', input: { templateId: request.templateId } })
      for (const context of contexts) if (await this.d.projects.hasWorkspaceItem(context.workspaceItemId)) return context
      await this.instance(request)
      const published = await this.d.projects.transfers.publish({ operationId: request.operationId, title: request.title })
      return this.d.store.workbench({ type: 'templatePutEditContext', input: { workspaceItemId: published.workspaceItemId, title: template.template.title, folderId: template.template.folderId, templateId: request.templateId, baseTemplateVersion: template.template.version, templateRevision: template.template.revision, savedGraphRevision: published.workflow.revision } })
    })
  }

  async prepare(value: CanvasTemplateSaveRequest): Promise<CanvasTemplateSaveInspection> {
    const request = this.saveRequest(value)
    return this.d.queue.run(request.operationId, { action: 'prepare-canvas-template', request }, async (signal) => {
      let operation = await this.begin(request.operationId, { ...(request.sequenceSelection ? {} : { archiveContext: true }), version: 1, action: 'canvas_save', request, includesExamples: request.includeExamples !== false, graphRevision: request.expectedGraphRevision, ...(request.templateId ? { templateId: request.templateId, expectedTemplateRevision: request.expectedTemplateRevision! } : {}) })
      const intent = this.intent(operation)
      this.assertNotCancelled(operation)
      if (intent.bundle) return this.inspection(operation)
      if (request.templateId) {
        const existing = await this.d.store.workbench({ type: 'templateGet', input: { id: request.templateId } })
        if (!existing || existing.template.kind !== 'canvas' || existing.template.deletedAt || existing.template.revision !== request.expectedTemplateRevision) throw new WorkbenchInputError('template_revision_conflict', 'The target Canvas template changed. Review its current version before capturing this update.')
      }
      this.d.queue.progress({ operationId: operation.id, phase: 'capturing', completed: 0, total: 0, bytes: 0 })
      if (request.sequenceSelection) {
        const empty = createBlankCanvasBlueprint(request.metadata.title).bundle
        const recipe = await captureSequenceWorkflowInstanceRecipe({ ...this.d, verifyOutput: this.d.projects.verifySequenceOriginal, snapshotEditProjects: this.d.projects.snapshotEditProjects }, { ...request, sequenceSelection: request.sequenceSelection }, empty, signal)
        const bundle = assembleTemplateSnapshot(recipe.bundle, recipe.originals).bundle
        validateSequenceWorkflowInstanceRecipe(bundle, recipe.requiredSlots)
        operation = await this.update(operation, 'captured', { ...intent, metadata: request.metadata, bundle, requiredSlots: recipe.requiredSlots }, {})
        return this.inspection(operation)
      }
      const captured = await this.d.projects.capture.collect({ operationId: operation.id, workspaceItemId: request.workspaceItemId, expectedRevision: request.expectedGraphRevision, signal, snapshotScope: 'template' })
      const originals = await resolveTemplateOriginals(captured.bundle, this.d.managed, signal)
      const blueprint = createCanvasTemplateBlueprint(captured.bundle, originals, { title: request.metadata.title, includeExamples: request.includeExamples !== false, now: operation.createdAt })
      const assembled = assembleTemplateSnapshot(blueprint.assembled.bundle, originals)
      signal.throwIfAborted()
      operation = await this.update(operation, 'captured', { ...intent, metadata: request.metadata, bundle: assembled.bundle, requiredSlots: blueprint.requiredSlots }, {})
      return this.inspection(operation)
    })
  }
  async blank(value: BlankRequest): Promise<WorkbenchTemplateSummary> {
    if (!libraryRecord(value)) throw new WorkbenchInputError('invalid_template_request', 'Enter a template name.')
    const request = { operationId: libraryIdentity(value.operationId), metadata: parseTemplateMetadata(value.metadata) }
    await this.d.queue.run(request.operationId, { action: 'blank-template', request }, async (signal) => {
      let operation = await this.begin(request.operationId, { version: 1, action: 'blank', request, includesExamples: false, graphRevision: null })
      this.assertNotCancelled(operation)
      const intent = this.intent(operation)
      if (!intent.bundle) {
        const blank = createBlankCanvasBlueprint(request.metadata.title)
        const bundle = assembleTemplateSnapshot({ ...blank.bundle, manifest: { ...blank.bundle.manifest, createdAt: operation.createdAt } }, []).bundle
        signal.throwIfAborted()
        operation = await this.update(operation, 'captured', { ...intent, metadata: request.metadata, bundle, requiredSlots: [] }, {})
      }
      return operation
    })
    return this.commit(request.operationId)
  }
  async inspectImport(value: CanvasTemplateImportRequest): Promise<CanvasTemplateSaveInspection | undefined> {
    const request = this.importRequest(value)
    return this.d.queue.run(request.operationId, { action: 'inspect-canvas-template', request }, async (signal) => {
      let operation = await this.begin(request.operationId, { version: 1, action: 'canvas_import', request, includesExamples: request.includeExamples !== false, graphRevision: null })
      this.assertNotCancelled(operation)
      const intent = this.intent(operation)
      if (intent.bundle) return this.inspection(operation)
      const sourceId = templateChildOperationId(operation.id, 'source-import')
      const inspected = await this.d.projects.transfers.inspect({ operationId: sourceId, format: request.format }, 'template_import')
      if (!inspected) return undefined
      signal.throwIfAborted()
      const source = await this.d.projects.transfers.freezeInspectedOriginals(sourceId, operation.id, this.d.managed, signal)
      const exported = source.bundle.manifest.blueprint
      const metadata = parseTemplateMetadata({ title: source.bundle.manifest.title, description: exported?.description ?? '', tags: exported?.tags ?? [], favorite: exported?.favorite ?? false, folderId: request.folderId })
      const originals = await resolveTemplateOriginals(source.bundle, this.d.managed, signal)
      const exportedSlots = exported?.requiredSlots ?? []
      const recipe = isSequenceWorkflowInstanceRecipe(exportedSlots)
      if (source.bundle.manifest.sequenceAv && !recipe) throw new WorkbenchInputError('sequence_recipe_invalid', 'The template package is missing its required video slot.')
      if (recipe) validateSequenceWorkflowInstanceRecipe(source.bundle, exportedSlots)
      const blueprint = recipe ? undefined : createCanvasTemplateBlueprint(source.bundle, originals, { title: metadata.title, includeExamples: request.includeExamples !== false, now: operation.createdAt })
      const snapshot = blueprint?.assembled.bundle ?? source.bundle
      const slots = [...(blueprint?.requiredSlots ?? exportedSlots)]
      if (!recipe) for (const slot of exportedSlots) if (!slots.some((existing) => existing.nodeId === slot.nodeId && existing.field === slot.field && existing.reason === slot.reason)) slots.push({ ...slot, id: 'imported-slot-' + (slots.length + 1) })
      const { blueprint: _oldMetadata, ...manifest } = snapshot.manifest
      const bundle = assembleTemplateSnapshot({ ...snapshot, manifest }, originals).bundle
      signal.throwIfAborted()
      operation = await this.update(operation, 'captured', { ...intent, ...(recipe ? { includesExamples: false } : {}), metadata, bundle, requiredSlots: slots }, {})
      // Only after the accepted snapshot and its managed roots exist can the exact
      // inspection stage be reclaimed. No visible workspace was created by inspection.
      try { await this.d.projects.transfers.cancel(sourceId) } catch { this.d.reportFailure?.('template_import_stage_cleanup_failed') }
      return this.inspection(operation)
    })
  }
  async get(operationId: string): Promise<CanvasTemplateSaveInspection | undefined> {
    const operation = await this.d.store.workbench({ type: 'getOperation', input: { id: libraryIdentity(operationId) } })
    if (operation?.state === 'purged') throw new WorkbenchInputError('template_purged', 'This template was permanently deleted.')
    return operation ? this.inspection(operation) : undefined
  }
  async status(operationId: string): Promise<CanvasTemplateSaveStatus> {
    const id = libraryIdentity(operationId), operation = await this.d.store.workbench({ type: 'getOperation', input: { id } })
    const running = this.d.queue.isRunning(id)
    if (!operation) return { operationId: id, state: running ? 'preparing' : 'not_found', running, canResume: false, canCancel: running }
    if (operation.state === 'purged') throw new WorkbenchInputError('template_purged', 'This template was permanently deleted.')
    const intent = this.intent(operation)
    // The version receipt is authoritative even when updating the parent operation lost its acknowledgement.
    const savedTemplate = intent.bundle ? await this.receipt(operation) : undefined
    const state: CanvasTemplateSaveStatus['state'] = savedTemplate ? 'completed' : operation.state === 'cancelled' ? 'cancelled' : operation.state === 'completed' ? 'completed' : operation.state === 'committing' ? 'committing' : operation.state === 'failed' ? 'failed' : intent.bundle ? 'captured' : running ? 'preparing' : 'accepted'
    if (state === 'completed' && !savedTemplate) throw new WorkbenchInputError('template_receipt_missing', 'The saved template receipt is unavailable. No new version was created.')
    return { operationId: id, state, running, canResume: !running && !['completed', 'cancelled'].includes(state), canCancel: !['completed', 'cancelled'].includes(state), ...(intent.bundle ? { inspection: this.inspection(savedTemplate ? { ...operation, state: 'completed', publicResult: savedTemplate } : operation) } : {}), ...(savedTemplate ? { savedTemplate } : {}) }
  }
  async commit(operationId: string): Promise<WorkbenchTemplateSummary> {
    return this.d.queue.run(libraryIdentity(operationId), { action: 'commit-canvas-template' }, async (signal) => withContentPublication(this.d.dataDirectory, async () => {
      let operation = await this.require(operationId), intent = this.intent(operation)
      this.assertNotCancelled(operation)
      const accepted = await this.receipt(operation)
      if (accepted) { if (operation.state !== 'completed') operation = await this.update(operation, 'completed', intent, accepted); await this.release(operation.id); return accepted }
      if (operation.state === 'completed') throw new WorkbenchInputError('template_receipt_missing', 'The committed version receipt is missing. No new template version was created.')
      const input = this.saveInput(operation)
      await resolveTemplateOriginals(input.bundle, this.d.managed, signal)
      signal.throwIfAborted()
      operation = await this.update(operation, 'committing', intent, {})
      const result = await this.d.store.workbench({ type: 'templateSaveCanvas', input })
      operation = await this.update(operation, 'completed', intent, result)
      await this.release(operation.id)
      return result
    }))
  }

  /** Main-only read: validate the immutable published snapshot against the
   * managed files that still exist. Never prepare an instance or replay a save
   * merely to establish that its original bytes remain available. */
  async verifyCanvasTemplateOriginals(id: string, version: number): Promise<void> {
    libraryIdentity(id)
    if (libraryRevision(version) < 1) throw new WorkbenchInputError('invalid_template_version', 'Choose a saved template version.')
    await withContentPublication(this.d.dataDirectory, async () => {
      const snapshot = await this.version(id, version, true)
      await resolveTemplateOriginals(snapshot.bundle, this.d.managed, new AbortController().signal)
    })
  }

  async instance(value: CanvasTemplateInstanceRequest): Promise<PortableProjectInspection> {
    const request = this.instanceRequest(value)
    return this.d.queue.run(request.operationId, { action: 'instantiate-template', request }, async (signal) => withContentPublication(this.d.dataDirectory, async () => {
      const existing = await this.d.store.workbench({ type: 'getOperation', input: { id: request.operationId } })
      if (existing) {
        this.assertTransferSource(existing, request)
        const inspection = await this.d.projects.transfers.get(request.operationId)
        if (inspection) return inspection
      }
      const version = await this.version(request.templateId, request.version, !existing)
      const recipe = isSequenceWorkflowInstanceRecipe(version.summary.requiredSlots)
      if (request.slotBindings && !recipe) throw new WorkbenchInputError('sequence_recipe_invalid', 'This saved version does not accept sequence media bindings.')
      if (recipe && request.destination?.kind === 'current_canvas') throw new WorkbenchInputError('invalid_template_target', 'Create an independent Canvas for the sequence recipe instance.')
      const bound = recipe ? await bindSequenceWorkflowInstance(this.d, version.bundle, version.summary.requiredSlots, request.slotBindings, signal) : undefined
      const bundle = bound?.bundle ?? version.bundle
      const originals = bound?.originals ?? await resolveTemplateOriginals(bundle, this.d.managed, signal)
      const assembled = assembleTemplateSnapshot({ ...bundle, canvas: { ...bundle.canvas, name: request.title }, manifest: { ...bundle.manifest, title: request.title } }, originals)
      if (recipe) assertSequenceWorkflowInstanceRemaps(assembled.bundle)
      signal.throwIfAborted()
      const source = { templateId: request.templateId, version: request.version, title: request.title, ...(request.slotBindings ? { slotBindings: request.slotBindings } : {}), ...(bound && 'plan' in bound && bound.plan ? { sequenceAv: bound.plan } : {}) }
      return this.d.projects.transfers.prepareInternal(request.operationId, assembled, workbenchFingerprint(request), source, request.destination)
    }))
  }
  async prepareExport(value: CanvasTemplateExportRequest): Promise<CanvasProjectExportInspection> {
    const request = this.exportRequest(value)
    return this.d.queue.run(request.operationId, { action: 'export-canvas-template', request }, async (signal) => withContentPublication(this.d.dataDirectory, async () => {
      const existing = await this.d.store.workbench({ type: 'getOperation', input: { id: request.operationId } })
      if (existing) {
        this.assertTransferSource(existing, request)
        if (!libraryRecord(existing.privateData) || !libraryRecord(existing.privateData.request) || existing.privateData.request.format !== request.format) throw new WorkbenchInputError('operation_conflict', 'This template export was accepted for another file format.')
        const exported = await this.d.projects.transfers.getExport(request.operationId)
        if (exported) return exported
      }
      const version = await this.version(request.templateId, request.version, !existing)
      const template = await this.d.store.workbench({ type: 'templateGet', input: { id: request.templateId } })
      if (!template) throw new WorkbenchInputError('template_missing', 'The Canvas template is unavailable.')
      const originals = await resolveTemplateOriginals(version.bundle, this.d.managed, signal)
      const title = existing && libraryRecord(existing.privateData) && libraryRecord(existing.privateData.templateSource) ? libraryName(existing.privateData.templateSource.title) : template.template.title
      const bundle: PortableProjectBundle = { ...version.bundle, manifest: { ...version.bundle.manifest, title, blueprint: { format: 'hoodmagic-canvas-template/1', version: request.version, description: template.template.description, tags: template.template.tags, favorite: template.template.favorite, includesExamples: version.summary.includesExamples, requiredSlots: version.summary.requiredSlots } } }
      const assembled = assembleTemplateSnapshot(bundle, originals)
      signal.throwIfAborted()
      return this.d.projects.transfers.prepareInternalExport({ operationId: request.operationId, workspaceItemId: `template-${request.templateId}`, expectedRevision: request.version, format: request.format }, assembled, workbenchFingerprint(request), { templateId: request.templateId, version: request.version, title })
    }))
  }
  async cancel(operation: WorkbenchOperation): Promise<void> {
    const intent = this.intent(operation), receipt = intent.bundle ? await this.receipt(operation) : undefined
    if (operation.state === 'completed' && !receipt) throw new WorkbenchInputError('template_receipt_missing', 'The completed template receipt is unavailable. Original data was preserved.')
    await this.update(operation, receipt ? 'completed' : 'cancelled', intent, receipt ?? {})
    await this.release(operation.id)
  }
  async recover(operation: WorkbenchOperation): Promise<void> {
    const intent = this.intent(operation)
    if (operation.state === 'committing') {
      const receipt = await this.receipt(operation)
      await this.update(operation, receipt ? 'completed' : 'captured', intent, receipt ?? {})
      if (receipt) await this.release(operation.id)
    } else if (operation.state === 'completed' || operation.state === 'cancelled') await this.release(operation.id)
  }
  intent(operation: WorkbenchOperation): CanvasTemplateIntent {
    const value = operation.privateData
    if (!libraryRecord(value) || value.version !== 1 || !['canvas_save', 'canvas_import', 'blank'].includes(String(value.action)) || !libraryRecord(value.request) || !['template_save', 'template_import'].includes(operation.kind) || typeof value.includesExamples !== 'boolean') throw new WorkbenchInputError('template_save_record_invalid', 'The accepted Canvas template operation is invalid. Its originals have been preserved.')
    const request = value.action === 'canvas_save' ? this.saveRequest(value.request as CanvasTemplateSaveRequest) : value.action === 'canvas_import' ? this.importRequest(value.request as CanvasTemplateImportRequest) : { operationId: libraryIdentity(value.request.operationId), metadata: parseTemplateMetadata(value.request.metadata) }
    if (request.operationId !== operation.id || operation.fingerprint !== workbenchFingerprint({ action: value.action, request })) throw new WorkbenchInputError('template_save_record_invalid', 'The frozen template request identity changed.')
    if (value.bundle !== undefined) {
      validateCanvasTemplateBundle(value.bundle); parseTemplateMetadata(value.metadata)
      const slots = parseTemplateSlots(value.requiredSlots)
      if (isSequenceWorkflowInstanceRecipe(slots)) validateSequenceWorkflowInstanceRecipe(value.bundle, slots)
    }
    return value as unknown as CanvasTemplateIntent
  }
  saveRequest(value: CanvasTemplateSaveRequest): CanvasTemplateSaveRequest {
    if (!libraryRecord(value) || (value.includeExamples !== undefined && typeof value.includeExamples !== 'boolean') || (value.templateId === undefined) !== (value.expectedTemplateRevision === undefined)) throw new WorkbenchInputError('invalid_template_request', 'Choose a Canvas revision and the template metadata.')
    const sequenceSelection = value.sequenceSelection === undefined ? undefined : parseSequenceSelection(value.sequenceSelection)
    return { operationId: libraryIdentity(value.operationId), workspaceItemId: libraryIdentity(value.workspaceItemId), expectedGraphRevision: libraryRevision(value.expectedGraphRevision), metadata: parseTemplateMetadata(value.metadata), includeExamples: !sequenceSelection && value.includeExamples !== false, ...(sequenceSelection ? { sequenceSelection } : {}), ...(value.templateId === undefined ? {} : { templateId: libraryIdentity(value.templateId), expectedTemplateRevision: libraryRevision(value.expectedTemplateRevision) }) }
  }
  importRequest(value: CanvasTemplateImportRequest): CanvasTemplateImportRequest {
    if (!libraryRecord(value) || !['folder', 'zip'].includes(String(value.format)) || (value.includeExamples !== undefined && typeof value.includeExamples !== 'boolean')) throw new WorkbenchInputError('invalid_template_request', 'Choose a template package format and example preference.')
    return { operationId: libraryIdentity(value.operationId), format: value.format, folderId: templateNullableId(value.folderId), includeExamples: value.includeExamples !== false }
  }
  instanceRequest(value: CanvasTemplateInstanceRequest): CanvasTemplateInstanceRequest {
    if (!libraryRecord(value) || libraryRevision(value.version) < 1) throw new WorkbenchInputError('invalid_template_version', 'Choose a saved Canvas template version.')
    const destination = value.destination
    if (destination !== undefined && (!libraryRecord(destination) || !['new_canvas', 'current_canvas'].includes(destination.kind))) throw new WorkbenchInputError('invalid_project_target', 'Choose a Canvas destination.')
    // Omitted and explicit new_canvas retain the original instance identity, including old persisted requests.
    const target: ProjectImportDestination | undefined = destination?.kind === 'current_canvas' ? { kind: 'current_canvas', workspaceItemId: libraryIdentity(destination.workspaceItemId), workflowId: libraryIdentity(destination.workflowId), expectedRevision: libraryRevision(destination.expectedRevision) } : undefined
    const slotBindings = value.slotBindings === undefined ? undefined : parseSequenceSlotBindings(value.slotBindings)
    return { operationId: libraryIdentity(value.operationId), templateId: libraryIdentity(value.templateId), version: libraryRevision(value.version), title: libraryName(value.title), ...(target ? { destination: target } : {}), ...(slotBindings ? { slotBindings } : {}) }
  }
  exportRequest(value: CanvasTemplateExportRequest): CanvasTemplateExportRequest {
    if (!libraryRecord(value) || !['folder', 'zip'].includes(String(value.format)) || libraryRevision(value.version) < 1) throw new WorkbenchInputError('invalid_template_version', 'Choose a saved template version and export format.')
    return { operationId: libraryIdentity(value.operationId), templateId: libraryIdentity(value.templateId), version: libraryRevision(value.version), format: value.format }
  }
  private inspection(operation: WorkbenchOperation): CanvasTemplateSaveInspection {
    const intent = this.intent(operation), bundle = intent.bundle
    if (!bundle || !intent.metadata || !intent.requiredSlots) throw new WorkbenchInputError('template_capture_incomplete', 'The template has not finished freezing its required originals.')
    return { operationId: operation.id, metadata: intent.metadata, graphRevision: intent.graphRevision, sourceKind: intent.action === 'canvas_save' ? 'canvas' : intent.action === 'canvas_import' ? 'package' : 'blank', state: operation.state === 'completed' || operation.state === 'cancelled' ? operation.state : 'captured', nodeCount: bundle.canvas.nodes.length, edgeCount: bundle.canvas.edges.length, outputCount: bundle.results.reduce((sum, snapshot) => sum + snapshot.outputs.length, 0), originalBytes: bundle.manifest.files.filter((file) => file.path.startsWith('blobs/')).reduce((sum, file) => sum + file.sizeBytes, 0), includesExamples: intent.includesExamples, ...(bundle.manifest.sequenceAv ? { avRecipe: avTemplatePreview(bundle, intent.requiredSlots)! } : {}), requiredSlots: intent.requiredSlots, externalDependencies: bundle.manifest.externalDependencies, runtimeBindingHints: bundle.manifest.runtimeBindingHints, ...(intent.templateId ? { templateId: intent.templateId, expectedTemplateRevision: intent.expectedTemplateRevision! } : {}), ...(operation.state === 'completed' && libraryRecord(operation.publicResult) ? { savedTemplate: operation.publicResult as unknown as WorkbenchTemplateSummary } : {}) }
  }
  private saveInput(operation: WorkbenchOperation): SaveCanvasTemplateVersion {
    const intent = this.intent(operation)
    if (!intent.bundle || !intent.metadata || !intent.requiredSlots) throw new WorkbenchInputError('template_capture_incomplete', 'Capture the template before committing a version.')
    return { operationId: templateChildOperationId(operation.id, 'version'), metadata: parseTemplateMetadata(intent.metadata), ...(intent.archiveContext && intent.action === 'canvas_save' ? { workspaceItemId: (intent.request as CanvasTemplateSaveRequest).workspaceItemId, savedGraphRevision: intent.graphRevision! } : {}), bundle: intent.bundle, requiredSlots: parseTemplateSlots(intent.requiredSlots), includesExamples: intent.includesExamples, ...(intent.templateId ? { id: intent.templateId, expectedRevision: intent.expectedTemplateRevision! } : {}) }
  }
  private async receipt(operation: WorkbenchOperation): Promise<WorkbenchTemplateSummary | undefined> {
    const input = this.saveInput(operation), receipt = await this.d.store.workbench({ type: 'templateReceipt', input: { operationId: input.operationId } })
    if (!receipt) return undefined
    if (receipt.fingerprint !== workbenchFingerprint({ action: 'save_canvas_template_version', input }) || !libraryRecord(receipt.result) || receipt.result.kind !== 'canvas' || typeof receipt.result.id !== 'string' || !Number.isSafeInteger(receipt.result.version)) throw new WorkbenchInputError('template_receipt_conflict', 'The saved template version receipt does not match the frozen blueprint.')
    if (!await this.d.store.workbench({ type: 'templateGet', input: { id: receipt.result.id } })) throw new WorkbenchInputError('template_purged', 'The saved template was permanently deleted. Save the current Canvas as a new template.')
    return receipt.result as unknown as WorkbenchTemplateSummary
  }
  private async version(id: string, version: number, requireActive: boolean): Promise<StoredCanvasTemplateVersion> {
    if (requireActive) { const template = await this.d.store.workbench({ type: 'templateGet', input: { id } }); if (!template || template.template.kind !== 'canvas' || template.template.deletedAt) throw new WorkbenchInputError('template_unavailable', 'Restore the Canvas template before starting a new instance or export.') }
    const snapshot = await this.d.store.workbench({ type: 'templateVersion', input: { id, version } })
    if (!snapshot) throw new WorkbenchInputError('template_version_missing', 'This saved template version is unavailable.')
    return snapshot
  }
  private assertTransferSource(operation: WorkbenchOperation, request: CanvasTemplateInstanceRequest | CanvasTemplateExportRequest): void {
    const data = operation.privateData
    if (!['canvas_template', 'project_export'].includes(operation.kind) || !libraryRecord(data) || !libraryRecord(data.templateSource) || data.templateSource.templateId !== request.templateId || data.templateSource.version !== request.version || ('title' in request && data.templateSource.title !== request.title)) throw new WorkbenchInputError('operation_conflict', 'This operation was accepted for a different template instance or version.')
    if ('title' in request && workbenchFingerprint(data.destination ?? { kind: 'new_canvas' }) !== workbenchFingerprint(request.destination ?? { kind: 'new_canvas' })) throw new WorkbenchInputError('operation_conflict', 'This template instance was accepted for a different Canvas destination or graph revision.')
    if ('title' in request && data.sourcePath !== 'template:' + workbenchFingerprint(request)) throw new WorkbenchInputError('operation_conflict', 'This template instance was accepted with a different request or video binding.')
  }
  private assertNotCancelled(operation: WorkbenchOperation): void { if (operation.state === 'cancelled') throw new WorkbenchInputError('template_operation_cancelled', 'This template operation was cancelled. Start a new operation.') }
  private begin(id: string, intent: CanvasTemplateIntent): Promise<WorkbenchOperation> { return this.d.store.workbench({ type: 'beginOperation', input: { id, kind: intent.action === 'canvas_import' ? 'template_import' : 'template_save', fingerprint: workbenchFingerprint({ action: intent.action, request: intent.request }), state: 'capturing', privateData: intent, publicResult: {} } }) }
  private async require(id: string): Promise<WorkbenchOperation> { const operation = await this.d.store.workbench({ type: 'getOperation', input: { id } }); if (!operation) throw new WorkbenchInputError('template_operation_missing', 'The captured template operation is unavailable.'); if (operation.state === 'purged') throw new WorkbenchInputError('template_purged', 'This template was permanently deleted.'); return operation }
  private async release(id: string): Promise<void> { try { await this.d.store.workbench({ type: 'replaceRoots', input: { ownerKind: 'operation', ownerId: id, roots: [] } }) } catch { this.d.reportFailure?.('template_operation_root_cleanup_failed') } }
  private async update(operation: WorkbenchOperation, state: string, privateData: CanvasTemplateIntent, publicResult: unknown): Promise<WorkbenchOperation> { const saved = await this.d.store.workbench({ type: 'updateOperation', input: { id: operation.id, expectedRevision: operation.revision, state, privateData, publicResult } }); this.d.queue.changed(); return saved }
}
