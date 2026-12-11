import { mkdir } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { basename, join } from 'node:path'
import type { Dialog } from 'electron'
import type { PortableProjectInspection, ProjectImportDestination, ProjectTransferProgress } from '../../../shared/workbench/portableProject'
import { libraryIdentity, libraryName, libraryRecord, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { WorkbenchOperation, WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { CanvasProjectExport } from './CanvasProjectExport'
import { ProjectImportPublication, projectTransferRoot, type ProjectImportIntent } from './ProjectImportPublication'
import { stageProjectContainer, type StagedProjectContainer } from './ProjectContainerReader'
import { adoptedSequenceSources } from './PortableSequenceOriginals'
import { validateStagedPortableProject } from './PortableProjectValidation'
import { assemblePortableProject, type AssembledPortableProject } from './PortableProjectAssembly'
import type { ManagedContentStore } from '../library/ManagedContentStore'
import { publishPreparedProjectFile } from './PreparedProjectFiles'

/** User-facing operations retain captured identities across native dialogs, reloads and lost replies. */
export class ProjectTransferService {
  private readonly active = new Map<string, { abort: AbortController; work: Promise<unknown>; fingerprint: string }>()
  private readonly listeners = new Set<(progress: ProjectTransferProgress) => void>()
  private readonly progressTimes = new Map<string, { phase: string; time: number }>()
  private disposed = false
  private ready: Promise<void> | undefined
  constructor(private readonly d: {
    dataDirectory: string; store: WorkbenchStorePort; publication: ProjectImportPublication; exporter: CanvasProjectExport
    dialog: Pick<Dialog, 'showOpenDialog'>; reportFailure?(code: string): void
  }) {}

  initialize(): Promise<void> {
    if (this.disposed) return Promise.reject(new WorkbenchInputError('runtime_closing', 'Project transfers are closing.'))
    if (!this.ready) { const work = this.recover(); this.ready = work; void work.catch(() => { if (this.ready === work) this.ready = undefined }) }
    return this.ready
  }
  subscribe(listener: (progress: ProjectTransferProgress) => void): () => void { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  readonly progress = (progress: ProjectTransferProgress): void => {
    const previous = this.progressTimes.get(progress.operationId), now = Date.now()
    if (previous?.phase === progress.phase && now - previous.time < 100 && progress.completed !== progress.total) return
    this.progressTimes.set(progress.operationId, { phase: progress.phase, time: now })
    if (this.progressTimes.size > 1000) this.progressTimes.delete(this.progressTimes.keys().next().value!)
    for (const listener of this.listeners) { try { listener(progress) } catch { this.d.reportFailure?.('project_transfer_listener_failed') } }
  }

  async inspect(input: { operationId: string; format: 'folder' | 'zip'; destination?: import('../../../shared/workbench/portableProject').ProjectImportDestination }, purpose?: 'template_import'): Promise<PortableProjectInspection | undefined> {
    if (!libraryRecord(input) || !['folder', 'zip'].includes(String(input.format))) throw new WorkbenchInputError('invalid_project_import', 'Choose an archive or folder project.')
    const operationId = libraryIdentity(input.operationId), format = input.format
    const destination = input.destination ?? { kind: 'new_canvas' as const }
    if (!libraryRecord(destination) || !['new_canvas', 'current_canvas'].includes(destination.kind)) throw new WorkbenchInputError('invalid_project_target', 'Choose a Canvas destination.')
    if (destination.kind === 'current_canvas') {
      libraryIdentity(destination.workspaceItemId); libraryIdentity(destination.workflowId)
      if (!Number.isSafeInteger(destination.expectedRevision) || destination.expectedRevision < 0) throw new WorkbenchInputError('invalid_project_target', 'Save the destination Canvas first.')
    }
    await this.initialize()
    return this.run(operationId, workbenchFingerprint({ action: 'inspect', format, destination, ...(purpose ? { purpose } : {}) }), async (signal) => {
      let operation = await this.d.store.workbench({ type: 'getOperation', input: { id: operationId } })
      let sourcePath: string
      if (operation) {
        if (operation.kind !== 'project_import') throw new WorkbenchInputError('operation_conflict', 'This operation identity is already in use.')
        const intent = this.d.publication.intent(operation)
        if (intent.format !== format || intent.purpose !== purpose || workbenchFingerprint(intent.destination ?? { kind: 'new_canvas' }) !== workbenchFingerprint(destination)) throw new WorkbenchInputError('operation_conflict', 'This import was accepted for a different format.')
        if (intent.bundle) return this.inspection(operation)
        if (operation.state === 'cancelled') return undefined
        sourcePath = intent.sourcePath
      } else {
        const selected = await this.d.dialog.showOpenDialog({ title: '导入画板工程 / Import Canvas project', properties: format === 'folder' ? ['openDirectory'] : ['openFile'], ...(format === 'zip' ? { filters: [{ name: 'HoodMagic project', extensions: ['hoodproject', 'zip'] }] } : {}) })
        if (selected.canceled || !selected.filePaths[0]) return undefined
        sourcePath = selected.filePaths[0]
        signal.throwIfAborted()
        operation = await this.d.store.workbench({ type: 'beginOperation', input: { id: operationId, kind: 'project_import', fingerprint: workbenchFingerprint({ sourcePath, format }), state: 'inspecting', privateData: { version: 1, sourcePath, format, destination, ...(purpose ? { purpose } : {}) }, publicResult: {} } })
      }
      let staged: StagedProjectContainer | undefined, retained = false
      try {
        staged = await stageProjectContainer(sourcePath, projectTransferRoot(this.d.dataDirectory, operationId), { signal, onProgress: (value) => this.progress({ operationId, phase: value.phase, completed: value.entries, total: 0, bytes: value.bytes }) })
        const bundle = await validateStagedPortableProject(staged)
        if (bundle.manifest.sequenceAv && purpose !== 'template_import')
          throw new WorkbenchInputError('invalid_project_template_recipe', 'Import a recomputed recipe in the template library, then bind its video slot.')
        if ((destination.kind === 'current_canvas' || purpose === 'template_import') && adoptedSequenceSources(bundle.canvas.nodes).length)
          throw new WorkbenchInputError('project_adopted_outputs_open_separately', 'Open this project as a separate Canvas to keep access to its adopted originals.')
        signal.throwIfAborted()
        const intent: ProjectImportIntent = { version: 1, sourcePath, format, destination, ...(purpose ? { purpose } : {}), stagingName: basename(staged.directory), files: [...staged.files.values()].map(({ filePath: _private, ...file }) => file), bundle }
        operation = await this.update(operation, 'inspected', intent)
        retained = true
        this.progress({ operationId, phase: 'inspected', completed: staged.files.size, total: staged.files.size, bytes: staged.totalBytes })
        return this.inspection(operation)
      } finally {
        // A lost update reply can still have committed the intent. Retain the exact
        // staged folder in that case instead of deleting a now-authoritative source.
        if (staged && !retained) {
          const current = await this.d.store.workbench({ type: 'getOperation', input: { id: operationId } })
          if (current && this.d.publication.intent(current).stagingName === basename(staged.directory)) retained = true
          if (!retained) await staged.dispose()
        }
      }
    })
  }
  async get(operationId: string): Promise<PortableProjectInspection | undefined> {
    await this.initialize()
    const operation = await this.d.store.workbench({ type: 'getOperation', input: { id: libraryIdentity(operationId) } })
    return operation && ['project_import', 'canvas_template'].includes(operation.kind) && libraryRecord(operation.privateData) && operation.privateData.bundle ? this.inspection(operation) : undefined
  }
  async list(): Promise<readonly PortableProjectInspection[]> {
    await this.initialize()
    return (await this.d.store.workbench({ type: 'listOperations', input: { kinds: ['project_import', 'canvas_template'], limit: 100 } })).flatMap((operation) => libraryRecord(operation.privateData) && operation.privateData.bundle && operation.privateData.purpose !== 'template_import' ? [this.inspection(operation)] : [])
  }
  async publish(input: { operationId: string; title?: string; confirmedExternalDependencyIds?: readonly string[] }) {
    if (!libraryRecord(input)) throw new WorkbenchInputError('invalid_project_import', 'Choose an inspected project.')
    const operationId = libraryIdentity(input.operationId), title = input.title === undefined ? undefined : libraryName(input.title)
    await this.initialize()
    return this.run(operationId, workbenchFingerprint({ action: 'publish', title: title ?? '' }), async (signal) => {
      const operation = await this.d.store.workbench({ type: 'getOperation', input: { id: operationId } })
      if (!operation) throw new WorkbenchInputError('project_import_missing', 'This project import is no longer available.')
      return this.d.publication.publish(operation, title, signal)
    })
  }
  async prepareExport(input: Parameters<CanvasProjectExport['prepare']>[0]) {
    await this.initialize()
    return this.run(libraryIdentity(input.operationId), workbenchFingerprint({ action: 'prepare-export', input }), (signal) => this.d.exporter.prepare(input, signal))
  }
  async getExport(operationId: string) { await this.initialize(); return this.d.exporter.get(libraryIdentity(operationId)) }
  async exports() { await this.initialize(); return this.d.exporter.list() }
  async pendingExports() { await this.initialize(); return this.d.exporter.pendingCaptures() }
  async export(input: Parameters<CanvasProjectExport['run']>[0]) {
    await this.initialize()
    return this.run(libraryIdentity(input.operationId), workbenchFingerprint({ action: 'export', input }), (signal) => this.d.exporter.run(input, signal))
  }
  async cancel(operationId: string): Promise<void> {
    const id = libraryIdentity(operationId)
    const active = this.active.get(id)
    active?.abort.abort(new WorkbenchInputError('project_transfer_cancelled', 'The project transfer was cancelled.'))
    await active?.work.catch(() => {})
    const operation = await this.d.store.workbench({ type: 'getOperation', input: { id } })
    if (!operation) return
    if (['project_import', 'canvas_template'].includes(operation.kind)) {
      if (operation.state === 'published' || operation.state === 'indexed') {
        await this.d.publication.publish(operation)
        this.progress({ operationId: id, phase: 'published', completed: 1, total: 1, bytes: 0 })
        return
      }
      await this.d.publication.cancel(operation)
    }
    else if (operation.kind === 'project_export') {
      await this.d.exporter.cancel(id)
      const exported = await this.d.exporter.get(id)
      if (exported?.state === 'completed') { this.progress({ operationId: id, phase: 'completed', completed: exported.fileCount, total: exported.fileCount, bytes: exported.totalBytes }); return }
    }
    this.progress({ operationId: id, phase: 'cancelled', completed: 0, total: 0, bytes: 0 })
  }

  /** Main-only template inspection freezes originals without publishing a workspace or generation run. */
  async freezeInspectedOriginals(operationId: string, ownerOperationId: string, managed: ManagedContentStore, signal: AbortSignal): Promise<AssembledPortableProject> {
    await this.initialize()
    libraryIdentity(ownerOperationId)
    return this.run(libraryIdentity(operationId), workbenchFingerprint({ action: 'freeze-template-originals', ownerOperationId }), async (ownedSignal) => {
      const combined = AbortSignal.any([signal, ownedSignal])
      const operation = await this.d.store.workbench({ type: 'getOperation', input: { id: operationId } })
      if (!operation || operation.kind !== 'project_import' || operation.state !== 'inspected' || this.d.publication.intent(operation).purpose !== 'template_import') throw new WorkbenchInputError('template_import_not_inspected', 'Inspect the template package before adopting its originals.')
      const staged = await this.d.publication.restoreStaged(operation)
      const bundle = await validateStagedPortableProject(staged)
      if (workbenchFingerprint(bundle) !== workbenchFingerprint(this.d.publication.intent(operation).bundle)) throw new WorkbenchInputError('project_inspection_changed', 'The template source changed after inspection.')
      const originals = []
      for (const file of bundle.manifest.files.filter((item) => item.path.startsWith('blobs/'))) {
        combined.throwIfAborted()
        const source = staged.files.get(file.path)
        if (!source) throw new WorkbenchInputError('template_original_missing', 'An inspected template original is missing.')
        const imported = await managed.importFile(source.filePath, { ownerOperationId, originalName: file.path.slice(6), signal: combined })
        if (imported.content.id !== file.path.slice(6) || imported.content.sha256 !== file.sha256 || imported.content.sizeBytes !== file.sizeBytes || imported.content.mimeType !== file.mimeType) throw new WorkbenchInputError('project_original_type_mismatch', 'A template original does not match its immutable content declaration.')
        originals.push(await managed.resolve(imported.content.id))
        this.progress({ operationId: ownerOperationId, phase: 'preparing-originals', completed: originals.length, total: bundle.manifest.files.filter((item) => item.path.startsWith('blobs/')).length, bytes: originals.reduce((sum, item) => sum + item.content.sizeBytes, 0) })
      }
      return assemblePortableProject(bundle, originals)
    })
  }

  async prepareInternalExport(input: Parameters<CanvasProjectExport['prepareFrozen']>[0], assembled: AssembledPortableProject, sourceIdentity: string, templateSource?: { templateId: string; version: number; title: string }): Promise<Awaited<ReturnType<CanvasProjectExport['prepareFrozen']>>> {
    await this.initialize()
    return this.run(libraryIdentity(input.operationId), workbenchFingerprint({ action: 'template-export', input, sourceIdentity }), (signal) => this.d.exporter.prepareFrozen(input, assembled, sourceIdentity, signal, templateSource))
  }

  /** Main-only template instantiation reuses the same inspected originals and publication boundary. */
  async prepareInternal(operationId: string, assembled: AssembledPortableProject, sourceIdentity: string, templateSource?: ProjectImportIntent['templateSource'], destination?: ProjectImportDestination): Promise<PortableProjectInspection> {
    if (destination !== undefined && (!libraryRecord(destination) || !['new_canvas', 'current_canvas'].includes(destination.kind))) throw new WorkbenchInputError('invalid_project_target', 'Choose a Canvas destination.')
    const target: ProjectImportDestination = destination?.kind === 'current_canvas' ? { kind: 'current_canvas', workspaceItemId: libraryIdentity(destination.workspaceItemId), workflowId: libraryIdentity(destination.workflowId), expectedRevision: destination.expectedRevision } : { kind: 'new_canvas' }
    if (target.kind === 'current_canvas' && (!Number.isSafeInteger(target.expectedRevision) || target.expectedRevision < 0)) throw new WorkbenchInputError('invalid_project_target', 'Save the destination Canvas first.')
    // Preserve the fingerprint of existing new-Canvas instances while binding merges to their exact destination.
    const destinationIdentity = target.kind === 'current_canvas' ? { destination: target } : {}
    await this.initialize()
    return this.run(libraryIdentity(operationId), workbenchFingerprint({ action: 'internal', sourceIdentity, manifest: assembled.bundle.manifest, ...destinationIdentity }), async (signal) => {
      const root = projectTransferRoot(this.d.dataDirectory, operationId), fingerprint = workbenchFingerprint({ sourceIdentity, manifest: assembled.bundle.manifest, ...destinationIdentity })
      let operation = await this.d.store.workbench({ type: 'beginOperation', input: { id: operationId, kind: 'canvas_template', fingerprint, state: 'inspecting', privateData: { version: 1, sourcePath: `template:${sourceIdentity}`, format: 'folder', purpose: 'template_instance', destination: target, ...(templateSource ? { templateSource } : {}) }, publicResult: {} } })
      if (this.d.publication.intent(operation).bundle) return this.inspection(operation)
      if (operation.state === 'cancelled') throw new WorkbenchInputError('project_import_cancelled', 'This template instance was cancelled. Start a new instance.')
      await this.d.publication.discardStaging(operation)
      const stagingName = `project-import-${randomUUID()}`, directory = join(root, stagingName)
      operation = await this.update(operation, 'inspecting', { version: 1, sourcePath: `template:${sourceIdentity}`, format: 'folder', purpose: 'template_instance', destination: target, stagingName, ...(templateSource ? { templateSource } : {}) })
      await mkdir(root, { recursive: true, mode: 0o700 })
      await mkdir(directory, { mode: 0o700 })
      const files = []
      for (const entry of assembled.entries) {
        signal.throwIfAborted()
        const filePath = join(directory, entry.path)
        await publishPreparedProjectFile(directory, filePath, entry.source.kind === 'bytes' ? { bytes: entry.source.bytes } : { filePath: entry.source.filePath, sha256: entry.sha256, sizeBytes: entry.sizeBytes })
        files.push({ path: entry.path, sha256: entry.sha256, sizeBytes: entry.sizeBytes })
      }
      const intent: ProjectImportIntent = { version: 1, sourcePath: `template:${sourceIdentity}`, format: 'folder', purpose: 'template_instance', destination: target, stagingName: basename(directory), files, bundle: assembled.bundle, ...(templateSource ? { templateSource } : {}) }
      operation = await this.update(operation, 'inspected', intent)
      return this.inspection(operation)
    })
  }
  async dispose(): Promise<void> {
    this.disposed = true
    for (const entry of this.active.values()) entry.abort.abort()
    await this.ready?.catch(() => {})
    await Promise.allSettled([...this.active.values()].map((entry) => entry.work))
    this.listeners.clear(); this.progressTimes.clear()
  }
  private async recover(): Promise<void> {
    await this.d.exporter.recoverInterrupted()
    for (const state of ['publishing', 'published']) {
      // Completing the already accepted publication does not execute generation.
      for (;;) {
        const pending = await this.d.store.workbench({ type: 'listOperations', input: { kinds: ['project_import', 'canvas_template'], state, limit: 500 } })
        if (!pending.length) break
        for (const operation of pending) {
          try { await this.d.publication.publish(operation) }
          catch (error) {
            if (error instanceof WorkbenchInputError && ['imported_project_deleted', 'project_target_changed'].includes(error.code)) {
              const current = await this.d.store.workbench({ type: 'getOperation', input: { id: operation.id } })
              if (current && ['publishing', 'published'].includes(current.state)) await this.update(current, 'failed', this.d.publication.intent(current))
              continue
            }
            this.d.reportFailure?.('project_import_recovery_incomplete')
            throw error
          }
        }
      }
    }
  }
  private inspection(operation: WorkbenchOperation): PortableProjectInspection {
    const intent = this.d.publication.intent(operation), bundle = intent.bundle
    if (!bundle) throw new WorkbenchInputError('project_inspection_incomplete', 'The project has not finished inspection.')
    const state = operation.state === 'indexed' ? 'published' : operation.state === 'published' ? 'publishing' : ['inspected', 'allocating', 'prepared', 'publishing', 'cancelled'].includes(operation.state) ? operation.state as PortableProjectInspection['state'] : 'failed'
    return { ...(intent.destination ? { destination: intent.destination } : {}), operationId: operation.id, packageId: bundle.manifest.packageId, title: intent.title ?? bundle.manifest.title, format: intent.format, nodeCount: bundle.canvas.nodes.length, unsupportedNodeCount: bundle.canvas.nodes.filter(node => node.type === 'compatibility').length, edgeCount: bundle.canvas.edges.length + (bundle.canvas.archivedEdges?.length ?? 0), materialCount: bundle.materials.length, outputCount: bundle.results.reduce((total, item) => total + item.outputs.length, 0), originalBytes: bundle.manifest.files.filter((file) => file.path.startsWith('blobs/')).reduce((sum, file) => sum + file.sizeBytes, 0), externalDependencies: bundle.manifest.externalDependencies, runtimeBindingHints: bundle.manifest.runtimeBindingHints, state, ...(state === 'published' && intent.ids ? { published: { workspaceItemId: intent.ids.workspaceItemId, workflowId: intent.ids.workflowId } } : {}) }
  }
  private update(operation: WorkbenchOperation, state: string, privateData: ProjectImportIntent): Promise<WorkbenchOperation> { return this.d.store.workbench({ type: 'updateOperation', input: { id: operation.id, expectedRevision: operation.revision, state, privateData, publicResult: operation.publicResult } }) }
  private run<T>(id: string, fingerprint: string, action: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.disposed) return Promise.reject(new WorkbenchInputError('runtime_closing', 'Project transfers are closing.'))
    const previous = this.active.get(id)
    if (previous) return previous.fingerprint === fingerprint ? previous.work as Promise<T> : Promise.reject(new WorkbenchInputError('project_transfer_in_progress', 'This project transfer is already performing another operation.'))
    if (this.active.size >= 8) return Promise.reject(new WorkbenchInputError('project_transfer_limit', 'Finish or cancel an active project transfer before starting another one.'))
    const abort = new AbortController()
    const work = Promise.resolve().then(() => action(abort.signal)).finally(() => { if (this.active.get(id)?.work === work) this.active.delete(id) })
    this.active.set(id, { abort, work, fingerprint })
    return work
  }
}
