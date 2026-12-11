import { adoptedSequenceSources } from './PortableSequenceOriginals'
import { lstat, realpath } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { Dialog } from 'electron'
import type { CanvasProjectExportInspection, CanvasProjectExportRequest, PendingCanvasProjectExport, PortableProjectBundle, ProjectTransferProgress } from '../../../shared/workbench/portableProject'
import { libraryIdentity, libraryRecord, libraryRevision, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { WorkbenchOperation, WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { ManagedContentStore } from '../library/ManagedContentStore'
import { withContentPublication } from '../../persistence/ContentPublicationGate'
import type { CanvasProjectCapture } from './CanvasProjectCapture'
import { assemblePortableProject, type AssembledPortableProject } from './PortableProjectAssembly'
import { stageProjectContainer } from './ProjectContainerReader'
import { writeProjectContainer } from './ProjectContainerWriter'
import { projectTransferRoot } from './ProjectImportPublication'
import { allocateProjectExportStage, beginProjectExportStage, discardProjectExportStage, parseProjectExportStage, projectExportStageExists, projectExportStagePayload, publishProjectExportStage, type ProjectExportStage } from './ProjectExportStage'

type Request = CanvasProjectExportRequest
type ExportIntent = Readonly<{
  version: 1 | 2; request: Request; destination?: string; destinationSignature?: string
  bundle?: PortableProjectBundle; fileCount?: number; totalBytes?: number; externalApproved?: boolean; staging?: ProjectExportStage; sourceIdentity?: string
  templateSource?: Readonly<{ templateId: string; version: number; title: string }>
}>
const destinationSignature = async (path: string): Promise<string> => {
  try { const s = await lstat(path); return `${s.dev}:${s.ino}:${s.size}:${s.mtimeMs}:${s.ctimeMs}:${s.isFile()}:${s.isSymbolicLink()}` }
  catch (error) { if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return 'absent'; throw error }
}
const titleFileName = (value: string) => value.replace(/[\\/:*?"<>|\u0000-\u001f]/gu, '-').replace(/[ .]+$/u, '').slice(0, 100) || 'Canvas'

/** Preflight freezes and retains originals. A later dialog or retry cannot capture a newer graph by accident. */
export class CanvasProjectExport {
  constructor(private readonly d: {
    dataDirectory: string; store: WorkbenchStorePort; managed: ManagedContentStore; capture: Pick<CanvasProjectCapture, 'collect'>
    dialog: Pick<Dialog, 'showSaveDialog' | 'showOpenDialog'>
    title(workspaceItemId: string): Promise<string>
    progress(value: ProjectTransferProgress): void
  }) {}

  async prepare(input: Request, signal: AbortSignal): Promise<CanvasProjectExportInspection> {
    const operation = await this.capture(input, signal)
    return this.inspection(operation)
  }
  /** Main-only: an immutable template is already captured; never manufacture a live Canvas to export it. */
  async prepareFrozen(input: Request, assembled: AssembledPortableProject, sourceIdentity: string, signal: AbortSignal, templateSource?: ExportIntent['templateSource']): Promise<CanvasProjectExportInspection> {
    const request = this.request(input)
    libraryIdentity(sourceIdentity)
    return withContentPublication(this.d.dataDirectory, async () => {
      let operation = await this.d.store.workbench({ type: 'getOperation', input: { id: request.operationId } })
      if (operation) {
        this.assertRequest(operation, request)
        if (this.intent(operation).sourceIdentity !== sourceIdentity) throw new WorkbenchInputError('operation_conflict', 'This export belongs to a different captured template version.')
        if (this.intent(operation).bundle) return this.inspection(operation)
        if (operation.state === 'cancelled') throw new WorkbenchInputError('project_export_cancelled', 'Start a new export for this template.')
      } else operation = await this.d.store.workbench({ type: 'beginOperation', input: { id: request.operationId, kind: 'project_export', fingerprint: workbenchFingerprint(request), state: 'capturing', privateData: { version: 2, request, sourceIdentity, ...(templateSource ? { templateSource } : {}) } satisfies ExportIntent, publicResult: {} } })
      const originals = []
      for (const file of assembled.bundle.manifest.files.filter((item) => item.path.startsWith('blobs/'))) {
        signal.throwIfAborted()
        const original = await this.d.managed.resolve(file.path.slice(6))
        if (original.content.sha256 !== file.sha256 || original.content.sizeBytes !== file.sizeBytes || original.content.mimeType !== file.mimeType) throw new WorkbenchInputError('template_original_missing', 'The template original no longer matches its saved version.')
        await this.d.store.workbench({ type: 'retainContentRoot', input: { ownerKind: 'operation', ownerId: request.operationId, referenceId: original.content.id, contentId: original.content.id } })
        originals.push(original)
      }
      const verified = assemblePortableProject(assembled.bundle, originals), result = this.resultFor(verified)
      signal.throwIfAborted()
      operation = await this.update(operation, 'captured', { version: 2, request, sourceIdentity, bundle: verified.bundle, fileCount: result.files, totalBytes: result.bytes, ...(templateSource ? { templateSource } : {}) }, {})
      return this.inspection(operation)
    })
  }
  async get(operationId: string): Promise<CanvasProjectExportInspection | undefined> {
    const operation = await this.d.store.workbench({ type: 'getOperation', input: { id: libraryIdentity(operationId) } })
    if (!operation || operation.state === 'purged' || operation.kind !== 'project_export' || !this.intent(operation).bundle) return undefined
    return this.inspection(operation)
  }

  async list(): Promise<readonly CanvasProjectExportInspection[]> {
    const operations = await this.d.store.workbench({ type: 'listOperations', input: { kinds: ['project_export'], limit: 100 } })
    return operations.flatMap((operation) => operation.state !== 'purged' && this.intent(operation).bundle ? [this.inspection(operation)] : [])
  }

  async pendingCaptures(): Promise<readonly PendingCanvasProjectExport[]> {
    const operations = await this.d.store.workbench({ type: 'listOperations', input: { kinds: ['project_export'], state: 'capturing', limit: 100 } })
    return Promise.all(operations.map(async (operation) => {
      const intent = this.intent(operation)
      return { request: intent.request, title: intent.templateSource?.title ?? await this.d.title(intent.request.workspaceItemId).catch(() => 'Canvas'), acceptedAt: operation.createdAt }
    }))
  }

  async run(input: Request & { allowExternalDependencies?: boolean; confirmedExternalDependencyIds?: readonly string[] }, signal: AbortSignal): Promise<{ cancelled: boolean; files?: number; bytes?: number }> {
    if (libraryRecord(input) && input.allowExternalDependencies !== undefined && typeof input.allowExternalDependencies !== 'boolean') throw new WorkbenchInputError('invalid_project_export', 'Confirm the external dependency choice explicitly.')
    const request = this.request(input)
    const previous = await this.d.store.workbench({ type: 'getOperation', input: { id: request.operationId } })
    if (previous) {
      this.assertRequest(previous, request)
      if (previous.state === 'completed' || previous.state === 'cancelled') {
        const intent = this.intent(previous)
        if (intent.staging) await discardProjectExportStage(intent.staging)
        await this.release(previous.id)
        return previous.state === 'completed' ? this.result(previous) : { cancelled: true }
      }
    }
    let operation = await this.capture(request, signal), intent = this.intent(operation)
    // Missing originals are archived content state, not a permission gate.
    // Integrity and destination publication checks below remain mandatory.
    try {
      if (!intent.destination) {
        const title = titleFileName(intent.bundle!.manifest.title)
        let destination: string
        if (request.format === 'zip') {
          const selected = await this.d.dialog.showSaveDialog({ title: '导出画板工程 / Export Canvas project', defaultPath: `${title}.hoodproject`, filters: [{ name: 'HoodMagic project', extensions: ['hoodproject', 'zip'] }], properties: ['showOverwriteConfirmation', 'createDirectory'] })
          if (selected.canceled || !selected.filePath) return { cancelled: true }
          destination = selected.filePath
        } else {
          const selected = await this.d.dialog.showOpenDialog({ title: '选择工程文件夹的保存位置 / Choose parent folder', properties: ['openDirectory', 'createDirectory'] })
          if (selected.canceled || !selected.filePaths[0]) return { cancelled: true }
          destination = join(selected.filePaths[0], `${title}.hoodproject`)
        }
        signal.throwIfAborted()
        destination = join(await realpath(dirname(destination)), basename(destination))
        intent = { ...intent, destination, destinationSignature: await destinationSignature(destination) }
        operation = await this.update(operation, 'captured', intent, {})
      }
      const assembled = await this.assemble(intent, signal)
      const result = this.resultFor(assembled)
      const signature = await destinationSignature(intent.destination!)
      if (signature !== intent.destinationSignature) {
        if (signature === 'absent' || !await this.completedArchiveMatches(intent, assembled, signal)) throw new WorkbenchInputError('project_destination_changed', 'The destination changed after selection. No existing export was overwritten; choose a new export operation.')
      } else {
        if (signature !== 'absent') {
          const destinationInfo = await lstat(intent.destination!)
          if (request.format === 'folder' || !destinationInfo.isFile() || destinationInfo.isSymbolicLink()) throw new WorkbenchInputError('project_destination_exists', 'Choose a new folder or a regular archive file; no existing folder was replaced.')
        }
        let staging = intent.staging
        const stageExists = staging && await projectExportStageExists(staging)
        const stagedComplete = Boolean(stageExists && await this.completedArchiveMatches(intent, assembled, signal, projectExportStagePayload(staging!, request.format)))
        if (!stagedComplete) {
          if (stageExists) await discardProjectExportStage(staging!)
          staging = await allocateProjectExportStage(request.operationId, intent.destination!, this.d.dataDirectory)
          intent = { ...intent, staging }
          // The owned directory is journaled before bytes are written. A hard
          // termination leaves a narrowly identified, safely reclaimable stage.
          operation = await this.update(operation, 'writing', intent, {})
          await beginProjectExportStage(staging)
          await writeProjectContainer({ destination: projectExportStagePayload(staging, request.format), format: request.format, entries: assembled.entries, protectedDataDirectory: this.d.dataDirectory, signal,
            onProgress: (progress) => this.d.progress({ operationId: request.operationId, phase: progress.phase, completed: progress.entries, total: assembled.entries.length, bytes: progress.bytes }),
          })
        }
        signal.throwIfAborted()
        if (await destinationSignature(intent.destination!) !== intent.destinationSignature) throw new WorkbenchInputError('project_destination_changed', 'The selected destination changed during export and was not overwritten.')
        await publishProjectExportStage(staging!, request.format, intent.destination!)
      }
      // File publication is already complete. Do not re-check cancellation after
      // this point and turn a successfully published export into a false failure.
      operation = await this.update(operation, 'completed', intent, result)
      if (intent.staging) await discardProjectExportStage(intent.staging)
      await this.release(operation.id)
      this.d.progress({ operationId: request.operationId, phase: 'completed', completed: result.files, total: result.files, bytes: result.bytes })
      return result
    } catch (error) {
      if (signal.aborted) {
        await this.cancel(operation.id)
        const current = await this.d.store.workbench({ type: 'getOperation', input: { id: operation.id } })
        if (current?.state === 'completed') return this.result(current)
      }
      throw error
    }
  }

  /** Called after the owning transfer has stopped. Never invalidate a published archive after a lost acknowledgement. */
  async cancel(operationId: string): Promise<void> {
    const operation = await this.d.store.workbench({ type: 'getOperation', input: { id: libraryIdentity(operationId) } })
    if (!operation || operation.kind !== 'project_export') return
    const intent = this.intent(operation)
    if (operation.state === 'completed' || operation.state === 'cancelled') {
      if (intent.staging) await discardProjectExportStage(intent.staging)
      await this.release(operation.id)
      return
    }
    if (intent.bundle && intent.destination && await destinationSignature(intent.destination) !== intent.destinationSignature) {
      const signal = new AbortController().signal
      const assembled = await this.assemble(intent, signal)
      if (await this.completedArchiveMatches(intent, assembled, signal)) {
        await this.update(operation, 'completed', intent, this.resultFor(assembled))
        if (intent.staging) await discardProjectExportStage(intent.staging)
        await this.release(operation.id)
        return
      }
    }
    if (intent.staging) await discardProjectExportStage(intent.staging)
    await this.update(operation, 'cancelled', intent, { cancelled: true })
    await this.release(operation.id)
  }

  /** Restart never reports a stale writing row as a running transfer or scans user folders. */
  async recoverInterrupted(): Promise<void> {
    for (;;) {
      const pending = await this.d.store.workbench({ type: 'listOperations', input: { kinds: ['project_export'], state: 'writing', limit: 500 } })
      if (!pending.length) break
      for (const operation of pending) {
        const intent = this.intent(operation), signal = new AbortController().signal
        if (intent.bundle && intent.destination && await destinationSignature(intent.destination) !== intent.destinationSignature) {
          const assembled = await this.assemble(intent, signal)
          if (await this.completedArchiveMatches(intent, assembled, signal)) {
            await this.update(operation, 'completed', intent, this.resultFor(assembled))
            if (intent.staging) await discardProjectExportStage(intent.staging)
            await this.release(operation.id)
            continue
          }
        }
        if (intent.staging) await discardProjectExportStage(intent.staging)
        const { staging: _staging, ...retained } = intent
        await this.update(operation, 'captured', retained, {})
      }
    }
    // At most eight exports can be active. A crash immediately after completion
    // is therefore covered by the bounded recent terminal sweep on next startup.
    for (const state of ['completed', 'cancelled']) {
      const terminal = await this.d.store.workbench({ type: 'listOperations', input: { kinds: ['project_export'], state, limit: 500 } })
      for (const operation of terminal) {
        const intent = this.intent(operation)
        if (!intent.staging) continue
        await discardProjectExportStage(intent.staging)
        await this.release(operation.id)
        const { staging: _staging, ...retained } = intent
        await this.update(operation, state, retained, operation.publicResult)
      }
    }
  }

  private async capture(input: Request, signal: AbortSignal): Promise<WorkbenchOperation> {
    const request = this.request(input), fingerprint = workbenchFingerprint(request)
    let operation = await this.d.store.workbench({ type: 'getOperation', input: { id: request.operationId } })
    if (operation) this.assertRequest(operation, request)
    if (operation?.state === 'cancelled') throw new WorkbenchInputError('project_export_cancelled', 'The snapshot was cancelled. Start a new export for the current Canvas.')
    if (!operation) operation = await this.d.store.workbench({ type: 'beginOperation', input: { id: request.operationId, kind: 'project_export', fingerprint, state: 'capturing', privateData: { version: 2, request } satisfies ExportIntent, publicResult: {} } })
    const intent = this.intent(operation)
    if (intent.bundle) return operation
    signal.throwIfAborted()
    this.d.progress({ operationId: request.operationId, phase: 'capturing', completed: 0, total: 0, bytes: 0 })
    const assembled = await this.d.capture.collect({ ...request, signal })
    signal.throwIfAborted()
    const result = this.resultFor(assembled)
    return this.update(operation, 'captured', { ...intent, bundle: assembled.bundle, fileCount: result.files, totalBytes: result.bytes }, {})
  }
  private request(input: unknown): Request {
    if (!libraryRecord(input) || !['folder', 'zip'].includes(String(input.format))) throw new WorkbenchInputError('invalid_project_export', 'Choose a Canvas and export format.')
    return { operationId: libraryIdentity(input.operationId), workspaceItemId: libraryIdentity(input.workspaceItemId), expectedRevision: libraryRevision(input.expectedRevision), format: input.format as Request['format'] }
  }
  private assertRequest(operation: WorkbenchOperation, request: Request): void {
    if (operation.kind !== 'project_export' || operation.fingerprint !== workbenchFingerprint(request)) throw new WorkbenchInputError('operation_conflict', 'This export identity was already accepted for different input.')
  }
  private intent(operation: WorkbenchOperation): ExportIntent {
    const value = operation.privateData
    if (!libraryRecord(value) || ![1, 2].includes(Number(value.version)) || !libraryRecord(value.request) || (value.destination !== undefined && typeof value.destination !== 'string') || (value.destinationSignature !== undefined && typeof value.destinationSignature !== 'string')) throw new WorkbenchInputError('project_export_record_invalid', 'The accepted export record is damaged. Its original files have been preserved.')
    this.assertRequest(operation, this.request(value.request))
    if (value.staging !== undefined) {
      if (typeof value.destination !== 'string') throw new WorkbenchInputError('project_export_stage_invalid', 'A stage must belong to an accepted destination.')
      parseProjectExportStage(value.staging, operation.id, value.destination)
    }
    return value as unknown as ExportIntent
  }
  private inspection(operation: WorkbenchOperation): CanvasProjectExportInspection {
    const intent = this.intent(operation), bundle = intent.bundle
    if (!bundle) throw new WorkbenchInputError('project_export_not_prepared', 'The project snapshot has not finished preparation.')
    const labels = new Map([...bundle.inputs, ...bundle.materials].flatMap(item =>
      item.content.kind === 'managed' ? [[item.content.contentId, item.name] as const] : []))
    const adoptedPorts = new Map<string, Set<import('@hoodmagic/video-core').EditSequenceOutputPort>>()
    for (const source of adoptedSequenceSources(bundle.canvas.nodes)) {
      const ports = adoptedPorts.get(source.assetId) ?? new Set()
      ports.add(source.output!.port)
      adoptedPorts.set(source.assetId, ports)
    }
    const originals = bundle.manifest.files.filter(file => file.path.startsWith('blobs/')).map(file => {
      const contentId = file.path.slice('blobs/'.length)
      return { contentId, label: labels.get(contentId) ?? contentId, sha256: file.sha256, sizeBytes: file.sizeBytes,
        adoptedPorts: [...adoptedPorts.get(contentId) ?? []] }
    })
    const manifestBytes = Buffer.byteLength(`${JSON.stringify(bundle.manifest)}\n`)
    return {
      operationId: operation.id, workspaceItemId: intent.request.workspaceItemId, graphRevision: intent.request.expectedRevision,
      title: bundle.manifest.title, format: intent.request.format, snapshotCreatedAt: bundle.manifest.createdAt,
      state: operation.state === 'completed' || operation.state === 'cancelled' || operation.state === 'writing' ? operation.state : 'captured',
      nodeCount: bundle.canvas.nodes.length, outputCount: bundle.results.reduce((sum, snapshot) => sum + snapshot.outputs.length, 0),
      fileCount: bundle.manifest.files.length + 1, originalBytes: bundle.manifest.files.filter((file) => file.path.startsWith('blobs/')).reduce((sum, file) => sum + file.sizeBytes, 0),
      totalBytes: bundle.manifest.files.reduce((sum, file) => sum + file.sizeBytes, manifestBytes), offlineComplete: bundle.manifest.externalDependencies.length === 0,
      originals, externalDependencies: bundle.manifest.externalDependencies, runtimeBindingHints: bundle.manifest.runtimeBindingHints,
    }
  }
  private async assemble(intent: ExportIntent, signal: AbortSignal): Promise<AssembledPortableProject> {
    if (!intent.bundle) throw new WorkbenchInputError('project_export_not_prepared', 'The export snapshot is not prepared.')
    const originals = []
    for (const id of new Set(intent.bundle.manifest.files.filter((file) => file.path.startsWith('blobs/')).map((file) => file.path.slice(6)))) {
      signal.throwIfAborted(); originals.push(await this.d.managed.resolve(id))
    }
    return assemblePortableProject(intent.bundle, originals)
  }
  private resultFor(assembled: AssembledPortableProject): { cancelled: false; files: number; bytes: number } { return { cancelled: false, files: assembled.entries.length, bytes: assembled.entries.reduce((sum, entry) => sum + entry.sizeBytes, 0) } }
  private async completedArchiveMatches(intent: ExportIntent, assembled: AssembledPortableProject, signal: AbortSignal, sourcePath = intent.destination): Promise<boolean> {
    if (!sourcePath) return false
    let staged
    try {
      staged = await stageProjectContainer(sourcePath, join(projectTransferRoot(this.d.dataDirectory, intent.request.operationId), 'verification'), { signal })
      return staged.files.size === assembled.entries.length && assembled.entries.every((entry) => { const file = staged!.files.get(entry.path); return file?.sha256 === entry.sha256 && file.sizeBytes === entry.sizeBytes })
    } catch { signal.throwIfAborted(); return false }
    finally { await staged?.dispose() }
  }
  private result(operation: WorkbenchOperation): { cancelled: boolean; files?: number; bytes?: number } {
    const value = operation.publicResult
    if (!libraryRecord(value) || value.cancelled !== false || !Number.isSafeInteger(value.files) || !Number.isSafeInteger(value.bytes)) throw new WorkbenchInputError('project_export_receipt_invalid', 'The completed export receipt is unavailable. Existing files were not rewritten.')
    return { cancelled: false, files: Number(value.files), bytes: Number(value.bytes) }
  }
  private release(id: string): Promise<void> { return this.d.store.workbench({ type: 'replaceRoots', input: { ownerKind: 'operation', ownerId: id, roots: [] } }) }
  private update(operation: WorkbenchOperation, state: string, privateData: ExportIntent, publicResult: unknown): Promise<WorkbenchOperation> { return this.d.store.workbench({ type: 'updateOperation', input: { id: operation.id, expectedRevision: operation.revision, state, privateData, publicResult } }) }
}
