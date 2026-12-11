import { createHash } from 'node:crypto'
import { basename, extname, join } from 'node:path'
import type { Dialog } from 'electron'
import type { VideoToolData } from '@hoodmagic/storage'
import type { AssetItem, CanvasCommandEnvelope, CanvasCommandResult, WorkflowDocument, WorkflowImportedResultNode } from '@hoodmagic/video-core'
import type { ChatAudioArtifactTarget } from '../../../shared/workbench/chatAudio'
import { chatAudioIdentity, chatAudioRevision } from '../../../shared/workbench/chatAudioValidation'
import { parseImportedResultSnapshot, type ImportedResultSnapshot } from '../../../shared/workbench/importedResults'
import { libraryName, libraryRecord, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { AudioArtifactStore } from '../../features/generation/audio/AudioArtifactStore'
import { publishPreparedProjectFile } from '../projects/PreparedProjectFiles'
import { exportWorkbenchOriginal } from '../library/WorkbenchOriginalExport'
import { managedContentUrl } from '../library/ManagedContentStore'
import type { WorkbenchLibraryService } from '../library/WorkbenchLibraryService'
import type { ManagedWorkbenchContent, WorkbenchOperation, WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { ChatAudioService } from './ChatAudioService'

type LibraryRequest = ChatAudioArtifactTarget & Readonly<{ operationId: string; title: string; folderId?: string | null }>
type CanvasRequest = ChatAudioArtifactTarget & Readonly<{ operationId: string; targetWorkspaceItemId: string; expectedGraphRevision: number }>
type Request = LibraryRequest | CanvasRequest
type Frozen = Readonly<{ contentId: string; contentHash: string; mimeType: string; sizeBytes: number; title: string; modelLabel: string; durationMs?: number; snapshot?: ImportedResultSnapshot; node?: WorkflowImportedResultNode }>
type Intent = Readonly<{ version: 1; action: 'library' | 'canvas'; request: Request; frozen?: Frozen }>
export type ChatAudioOutputDependencies = Readonly<{
  dataDirectory: string; store: WorkbenchStorePort; audio: ChatAudioService; artifacts: AudioArtifactStore
  library(): WorkbenchLibraryService
  readData(): Promise<VideoToolData>
  transactData(update: (data: VideoToolData) => VideoToolData): Promise<unknown>
  /** Read an existing Canvas; never creates a project, workflow or generation node. */
  getCanvas(workspaceItemId: string): Promise<WorkflowDocument>
  applyCommand(command: CanvasCommandEnvelope): Promise<CanvasCommandResult>
  dialog: Pick<Dialog, 'showSaveDialog'>
  reportFailure?(code: string): void
}>
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
export const chatAudioOutputOperation = (operationId: string) => `chat-audio-output:${hash(operationId)}`
const exact = (value: unknown, keys: readonly string[]): Record<string, unknown> => { if (!libraryRecord(value) || Object.keys(value).some((key) => !keys.includes(key))) throw new WorkbenchInputError('invalid_chat_audio_request', 'The audio output action is invalid.'); return value }
const outputKeys = ['workspaceItemId', 'messageId', 'runId', 'artifactId']
const sourceTarget = (value: Record<string, unknown>): ChatAudioArtifactTarget => ({ workspaceItemId: chatAudioIdentity(value.workspaceItemId), messageId: chatAudioIdentity(value.messageId), runId: chatAudioIdentity(value.runId), artifactId: chatAudioIdentity(value.artifactId) })
const noNetwork: typeof fetch = async () => { throw new WorkbenchInputError('audio_original_missing', 'Export uses only the verified local audio original.') }

/** Explicit cross-surface publication. It never transfers a task or forges a Canvas run. */
export class ChatAudioOutputService {
  private canvasTransfer: ((request: CanvasRequest) => Promise<{ workspaceItemId: string; nodeId: string }>) | undefined
  private readonly gates = new Map<string, Promise<unknown>>()
  private readonly exports = new Map<AbortController, Promise<unknown>>()
  private stopped = false
  constructor(readonly dependencies: ChatAudioOutputDependencies) {}

  setCanvasTransfer(transfer: (request: CanvasRequest) => Promise<{ workspaceItemId: string; nodeId: string }>): void {
    this.canvasTransfer = transfer
  }

  async export(input: ChatAudioArtifactTarget): Promise<{ cancelled: boolean }> {
    this.assertOpen()
    const target = sourceTarget(exact(input, outputKeys))
    const { original } = await this.original(target, true)
    const selected = await this.dependencies.dialog.showSaveDialog({ title: '导出音频原件 / Export audio original', defaultPath: `Audio-${target.artifactId}.${original.metadata.format}`, properties: ['showOverwriteConfirmation', 'createDirectory'] })
    if (selected.canceled || !selected.filePath) return { cancelled: true }
    this.assertOpen()
    // A picker can stay open across Chat changes or deletion. Revalidate the captured
    // source, never substitute the currently active message or its preview URL.
    await this.dependencies.audio.output(target, true)
    const controller = new AbortController()
    const task = exportWorkbenchOriginal({ source: { filePath: original.filePath, expectedBytes: original.sizeBytes, expectedHash: original.contentHash }, targetPath: selected.filePath, dataDirectory: this.dependencies.dataDirectory, fetchImpl: noNetwork, signal: controller.signal })
    this.exports.set(controller, task)
    try { await task; return { cancelled: false } } finally { this.exports.delete(controller) }
  }
  async saveToLibrary(input: LibraryRequest): Promise<{ entryId: string }> {
    const value = exact(input, [...outputKeys, 'operationId', 'title', 'folderId'])
    const request: LibraryRequest = { ...sourceTarget(value), operationId: chatAudioIdentity(value.operationId), title: libraryName(value.title), ...(value.folderId === undefined ? {} : { folderId: value.folderId === null ? null : chatAudioIdentity(value.folderId) }) }
    return this.exclusive(request.operationId, async () => {
      const operation = await this.begin('library', request)
      const saved = await this.publish(operation)
      if (!libraryRecord(saved.publicResult) || typeof saved.publicResult.entryId !== 'string') throw new WorkbenchInputError('audio_output_receipt_invalid', 'The library publication receipt is invalid.')
      return { entryId: saved.publicResult.entryId }
    })
  }
  async addToCanvas(input: CanvasRequest): Promise<{ workspaceItemId: string; nodeId: string }> {
    const value = exact(input, [...outputKeys, 'operationId', 'targetWorkspaceItemId', 'expectedGraphRevision'])
    const request: CanvasRequest = { ...sourceTarget(value), operationId: chatAudioIdentity(value.operationId), targetWorkspaceItemId: chatAudioIdentity(value.targetWorkspaceItemId), expectedGraphRevision: chatAudioRevision(value.expectedGraphRevision) }
    // Accepted historical operations keep their old immutable receipts. Only
    // genuinely new commands delegate to the unified standard-node/V1 service.
    const previous = await this.dependencies.store.workbench({ type: 'getOperation', input: { id: chatAudioOutputOperation(request.operationId) } })
    if (!previous && this.canvasTransfer) return this.canvasTransfer(request)
    return this.exclusive(request.operationId, async () => {
      const operation = await this.begin('canvas', request)
      const saved = await this.publish(operation), intent = this.intent(saved)
      if (!intent.frozen?.node || !intent.frozen.snapshot) throw new WorkbenchInputError('audio_output_receipt_invalid', 'The Canvas result publication receipt is invalid.')
      return { workspaceItemId: intent.frozen.snapshot.workspaceItemId, nodeId: intent.frozen.snapshot.sourceNodeId }
    })
  }

  /** Only operations already crossing their no-cancellation publication point finish on restart. */
  async recover(): Promise<void> {
    this.assertOpen()
    for (;;) {
      const pending = await this.dependencies.store.workbench({ type: 'listOperations', input: { kinds: ['chat_audio_materialize'], state: 'publishing', limit: 100 } })
      if (!pending.length) break
      let advanced = 0
      for (const operation of pending) {
        try {
          await this.exclusive(operation.id, () => this.publish(operation)); advanced += 1
        } catch (error) {
          // Never retry an arbitrary revision conflict by changing the captured target.
          // The exact intent and prepared originals remain available for diagnosis.
          if ((error as { code?: unknown }).code === 'chat_audio_target_missing') {
            await this.dependencies.store.workbench({ type: 'discardPreparedImportedSnapshots', input: { operationId: operation.id } })
            await this.update(operation, 'target_deleted', operation.privateData, operation.publicResult)
            await this.release(operation.id); advanced += 1
          } else this.dependencies.reportFailure?.('chat_audio_output_publication_pending')
        }
      }
      if (!advanced || pending.length < 100) break
    }
  }
  async dispose(): Promise<void> {
    this.stopped = true
    for (const controller of this.exports.keys()) controller.abort()
    await Promise.allSettled([...this.gates.values(), ...this.exports.values()])
  }

  private async begin(action: Intent['action'], request: Request): Promise<WorkbenchOperation> {
    const d = this.dependencies, id = chatAudioOutputOperation(request.operationId)
    const previous = await d.store.workbench({ type: 'getOperation', input: { id } })
    const fingerprint = workbenchFingerprint({ action, request })
    if (previous) {
      if (previous.kind !== 'chat_audio_materialize' || previous.fingerprint !== fingerprint) throw new WorkbenchInputError('operation_conflict', 'This output action was accepted for different content or a different target.')
      return previous
    }
    await d.audio.output(sourceTarget(request as unknown as Record<string, unknown>))
    if (action === 'canvas') {
      const target = request as CanvasRequest
      const workflow = await this.canvas(target.targetWorkspaceItemId)
      if (workflow.revision !== target.expectedGraphRevision) throw new WorkbenchInputError('canvas_revision_conflict', 'The selected Canvas changed. Select the destination again; no graph was overwritten.')
    }
    return d.store.workbench({ type: 'beginOperation', input: { id, kind: 'chat_audio_materialize', fingerprint, state: 'allocating', privateData: { version: 1, action, request } satisfies Intent, publicResult: {} } })
  }
  private async publish(initial: WorkbenchOperation): Promise<WorkbenchOperation> {
    const d = this.dependencies
    let operation = await d.store.workbench({ type: 'getOperation', input: { id: initial.id } })
    if (!operation || operation.kind !== 'chat_audio_materialize') throw new WorkbenchInputError('audio_output_receipt_invalid', 'The accepted output action is missing.')
    let intent = this.intent(operation)
    if (operation.state === 'published') return operation
    if (operation.state === 'target_deleted') throw new WorkbenchInputError('chat_audio_target_missing', 'The destination Canvas was deleted. It was not recreated.')
    const library = d.library(); await library.initialize()
    if (!intent.frozen) {
      const { run, original } = await this.original(sourceTarget(intent.request as unknown as Record<string, unknown>))
      const title = intent.action === 'library' ? (intent.request as LibraryRequest).title : (String(run.inputSnapshot.prompt || 'Audio result').replace(/[\u0000-\u001f\u007f]/gu, ' ').trim().slice(0, 120) || 'Audio result')
      const imported = await library.managed.importFile(original.filePath, { ownerOperationId: operation.id, originalName: `${title.slice(0, 220)}.${original.metadata.format}` })
      const content = imported.content
      if (content.contentKind !== 'audio' || content.sha256 !== original.contentHash || content.mimeType !== original.mimeType || content.sizeBytes !== original.sizeBytes) throw new WorkbenchInputError('audio_original_mismatch', 'The copied original did not match the accepted audio artifact.')
      const duration = original.metadata.durationMs
      let frozen: Frozen = { contentId: content.id, contentHash: content.sha256, mimeType: content.mimeType, sizeBytes: content.sizeBytes, title, modelLabel: String(run.configurationSnapshot.upstreamModel || 'Audio').slice(0, 200), ...(typeof duration === 'number' && Number.isFinite(duration) && duration >= 0 ? { durationMs: Math.round(duration) } : {}) }
      if (intent.action === 'canvas') {
        const request = intent.request as CanvasRequest, workflow = await this.canvas(request.targetWorkspaceItemId)
        if (workflow.revision !== request.expectedGraphRevision) throw new WorkbenchInputError('canvas_revision_conflict', 'The destination Canvas changed while the original was copied. No graph was overwritten.')
        const suffix = hash(operation.id).slice(0, 40), nodeId = `chat-audio-result-${suffix}`, snapshotId = `chat-audio-snapshot-${suffix}`, outputId = `chat-audio-original-${suffix}`, assetId = `chat-audio-asset-${suffix}`
        const node: WorkflowImportedResultNode = { id: nodeId, type: 'imported_result', position: { x: 120 + workflow.nodes.length % 5 * 320, y: 120 + Math.floor(workflow.nodes.length / 5) * 220 }, data: { name: title, mediaKind: 'audio', reference: { snapshotId, outputId } } }
        const snapshot: ImportedResultSnapshot = { id: snapshotId, workflowId: workflow.id, workspaceItemId: request.targetWorkspaceItemId, sourceNodeId: nodeId, mediaKind: 'audio', name: title, selectedOutputId: outputId,
          outputs: [{ id: outputId, index: 0, role: 'original', name: `${title}.${original.metadata.format}`, mediaKind: 'audio', content: { kind: 'managed', contentId: content.id, sha256: content.sha256, mimeType: content.mimeType, sizeBytes: content.sizeBytes, assetId, ...(frozen.durationMs === undefined ? {} : { durationMs: frozen.durationMs }) } }],
          sourceSummary: { label: `Chat audio · ${run.id}`.slice(0, 240), createdAt: run.acceptedAt, modelLabel: frozen.modelLabel }, createdAt: operation.createdAt,
        }
        frozen = { ...frozen, snapshot: parseImportedResultSnapshot(snapshot), node }
      }
      intent = { ...intent, frozen }
      operation = await this.update(operation, 'prepared', intent, {})
    }
    const frozen = intent.frozen!, content = await this.resolveFrozen(frozen)
    if (intent.action === 'library') {
      const folderId = (intent.request as LibraryRequest).folderId ?? null
      await d.store.workbench({ type: 'list', input: { scope: { kind: 'local' }, folderId, limit: 1 } })
      operation = await this.update(operation, 'publishing', intent, {})
      const [saved] = await d.store.workbench({ type: 'syncSources', input: { sources: [{ source: { kind: 'managed_file', fileId: content.content.id }, aliases: [{ kind: 'generation_artifact', artifactId: intent.request.artifactId }], contentKind: 'audio', title: frozen.title, createdAt: operation.createdAt,
        metadata: { availability: 'available', mimeType: frozen.mimeType, sizeBytes: frozen.sizeBytes, previewUrl: managedContentUrl(frozen.contentId), ...(frozen.durationMs === undefined ? {} : { durationMs: frozen.durationMs }) }, placements: [{ scope: { kind: 'local' }, folderId }],
      }] } })
      if (!saved) throw new WorkbenchInputError('audio_output_publication_failed', 'The verified audio original could not be registered.')
      await d.store.workbench({ type: 'retainContentRoot', input: { ownerKind: 'library', ownerId: saved.entry.id, referenceId: 'retained-original', contentId: frozen.contentId } })
      operation = await this.update(operation, 'published', intent, { entryId: saved.entry.id })
      library.notifyContentPublished()
      await this.release(operation.id)
      return operation
    }
    const request = intent.request as CanvasRequest, snapshot = frozen.snapshot!, node = frozen.node!
    const workflow = await this.canvas(request.targetWorkspaceItemId)
    if (workflow.id !== snapshot.workflowId || request.targetWorkspaceItemId !== snapshot.workspaceItemId) throw new WorkbenchInputError('chat_audio_target_missing', 'The target Canvas identity changed.')
    const commandId = `chat-audio-insert:${hash(operation.id)}`
    const applied = workflow.appliedCanvasCommands?.some((record) => record.commandId === commandId)
    if (!applied && workflow.revision !== request.expectedGraphRevision) throw new WorkbenchInputError('canvas_revision_conflict', 'The captured Canvas revision is no longer current. The result was not retargeted.')
    const output = snapshot.outputs[0]!
    if (output.content.kind !== 'managed' || !output.content.assetId) throw new WorkbenchInputError('audio_output_receipt_invalid', 'The output material identity is missing.')
    const assetId = output.content.assetId
    const filePath = join(d.dataDirectory, 'local-assets', 'chat-audio-results', hash(snapshot.workspaceItemId), `${assetId}${extname(content.content.relativePath)}`)
    await publishPreparedProjectFile(d.dataDirectory, filePath, { filePath: content.filePath, sha256: frozen.contentHash, sizeBytes: frozen.sizeBytes })
    const url = `hoodmagic-media://artifact/${encodeURIComponent(assetId)}`
    const asset: AssetItem = { id: assetId, name: frozen.title, assetType: 'Audio', status: 'Active', sourceType: 'local_file', libraryKind: 'local', assetUrl: url, url, localFilePath: filePath, fileName: basename(filePath), mimeType: frozen.mimeType, sizeBytes: frozen.sizeBytes, contentHash: frozen.contentHash, createdAt: operation.createdAt, updatedAt: operation.createdAt }
    await d.transactData((data) => {
      if (!data.workspaceItems.some((item) => item.kind === 'canvas' && item.id === snapshot.workspaceItemId && item.workflowOwnerId === workflow.projectId)) throw new WorkbenchInputError('chat_audio_target_missing', 'The destination Canvas was deleted or its owner changed while its original was prepared.')
      const previous = data.assetCache.items.find((item) => item.id === asset.id)
      if (previous) {
        if (previous.localFilePath !== asset.localFilePath || previous.contentHash !== asset.contentHash || previous.sizeBytes !== asset.sizeBytes || previous.assetType !== 'Audio') throw new WorkbenchInputError('audio_output_material_conflict', 'A different asset already owns this output identity.')
        return data
      }
      return { ...data, assetCache: { ...data.assetCache, items: [...data.assetCache.items, asset] } }
    })
    operation = await this.update(operation, 'publishing', intent, {})
    const command: CanvasCommandEnvelope = { commandId, workflowId: snapshot.workflowId, expectedGraphRevision: request.expectedGraphRevision, operations: [{ type: 'add_nodes', nodes: [node] }] }
    const result = await d.applyCommand(command)
    // Canvas is the authority for permanent node identities. Keep the original draft
    // command unchanged for retries, and bind the immutable snapshot only after its
    // authoritative assignment has been acknowledged (or recovered from the journal).
    const acknowledgement = result.workflow.appliedCanvasCommands?.find((record) => record.commandId === commandId)
    const assigned = acknowledgement?.nodeIdentityAssignments?.find((assignment) => assignment.draftNodeId === node.id)?.permanentNodeId
    const matchingNode = result.workflow.nodes.find((candidate) => candidate.type === 'imported_result' && candidate.data.reference.snapshotId === snapshot.id && candidate.data.reference.outputId === snapshot.selectedOutputId)
    const publishedNodeId = assigned ?? matchingNode?.id
    if (!publishedNodeId || matchingNode && matchingNode.id !== publishedNodeId) throw new WorkbenchInputError('audio_output_identity_unconfirmed', 'The Canvas command did not confirm the permanent result node identity.')
    const publishedSnapshot = parseImportedResultSnapshot({ ...snapshot, sourceNodeId: publishedNodeId })
    intent = { ...intent, frozen: { ...frozen, snapshot: publishedSnapshot } }
    operation = await this.update(operation, 'publishing', intent, {})
    await d.store.workbench({ type: 'putImportedSnapshots', input: { operationId: operation.id, snapshots: [publishedSnapshot] } })
    operation = await d.store.workbench({ type: 'commitImportedPublication', input: { operationId: operation.id, expectedRevision: operation.revision, publicResult: { workspaceItemId: snapshot.workspaceItemId, workflowId: snapshot.workflowId } } })
    await this.release(operation.id)
    return operation
  }
  private async original(target: ChatAudioArtifactTarget, readOnlyLegacy = false) {
    const { run, artifact } = await this.dependencies.audio.output(target, readOnlyLegacy)
    const original = await this.dependencies.artifacts.get(artifact.id)
    if (!original || original.runId !== run.id || original.mimeType !== artifact.metadata.mimeType || original.sizeBytes !== artifact.metadata.sizeBytes || artifact.contentIdentity !== original.contentHash && artifact.contentIdentity !== `sha256:${original.contentHash}`) throw new WorkbenchInputError('audio_original_missing', 'The selected attempt has no matching verified local audio original.')
    return { run, artifact, original }
  }
  private async canvas(workspaceItemId: string): Promise<WorkflowDocument> {
    const data = await this.dependencies.readData()
    const items = data.workspaceItems.filter((item) => item.id === workspaceItemId), item = items[0]
    if (items.length !== 1 || item?.kind !== 'canvas' || data.workspaceItems.filter(candidate => candidate.kind === 'canvas' && candidate.workflowOwnerId === item.workflowOwnerId).length !== 1) throw new WorkbenchInputError('chat_audio_target_missing', 'Choose an existing, unambiguous Canvas. No project will be created automatically.')
    const workflow = await this.dependencies.getCanvas(workspaceItemId)
    if (workflow.projectId !== item.workflowOwnerId) throw new WorkbenchInputError('chat_audio_target_missing', 'The Canvas does not belong to the captured workspace item.')
    return workflow
  }
  private async resolveFrozen(frozen: Frozen) {
    const original = await this.dependencies.library().managed.resolve(frozen.contentId)
    if (original.content.contentKind !== 'audio' || original.content.sha256 !== frozen.contentHash || original.content.mimeType !== frozen.mimeType || original.content.sizeBytes !== frozen.sizeBytes) throw new WorkbenchInputError('audio_original_mismatch', 'The retained output original failed its identity check.')
    return original
  }
  private intent(operation: WorkbenchOperation): Intent {
    const value = operation.privateData
    if (!libraryRecord(value) || value.version !== 1 || !['library', 'canvas'].includes(String(value.action)) || !libraryRecord(value.request) || chatAudioOutputOperation(String(value.request.operationId)) !== operation.id || operation.fingerprint !== workbenchFingerprint({ action: value.action, request: value.request })) throw new WorkbenchInputError('audio_output_receipt_invalid', 'The output operation record is invalid. Original files were not overwritten.')
    sourceTarget(value.request)
    if (value.frozen !== undefined) {
      if (!libraryRecord(value.frozen) || typeof value.frozen.contentId !== 'string' || !/^[a-f0-9]{64}\.[a-z0-9]{1,12}$/u.test(value.frozen.contentId)) throw new WorkbenchInputError('audio_output_receipt_invalid', 'The frozen audio content record is invalid.')
      if (value.action === 'canvas') {
        const snapshot = parseImportedResultSnapshot(value.frozen.snapshot), node = value.frozen.node
        const suffix = hash(operation.id).slice(0, 40)
        if (!libraryRecord(node) || node.id !== `chat-audio-result-${suffix}` || node.type !== 'imported_result' || snapshot.id !== `chat-audio-snapshot-${suffix}` || !(snapshot.sourceNodeId === node.id || /^node-[1-9]\d*$/u.test(snapshot.sourceNodeId)) || snapshot.workspaceItemId !== value.request.targetWorkspaceItemId || !libraryRecord(node.data) || !libraryRecord(node.data.reference) || node.data.reference.snapshotId !== snapshot.id || node.data.reference.outputId !== snapshot.selectedOutputId) throw new WorkbenchInputError('audio_output_receipt_invalid', 'The frozen Canvas publication has inconsistent identities.')
      }
    }
    return value as unknown as Intent
  }
  private update(operation: WorkbenchOperation, state: string, privateData: unknown, publicResult: unknown) { return this.dependencies.store.workbench({ type: 'updateOperation', input: { id: operation.id, expectedRevision: operation.revision, state, privateData, publicResult } }) }
  private async release(ownerId: string): Promise<void> { await this.dependencies.store.workbench({ type: 'replaceRoots', input: { ownerKind: 'operation', ownerId, roots: [] } }).catch(() => this.dependencies.reportFailure?.('chat_audio_output_retention_cleanup_pending')) }
  private exclusive<T>(id: string, action: () => Promise<T>): Promise<T> {
    const key = id.startsWith('chat-audio-output:') ? id : chatAudioOutputOperation(id)
    const task = (this.gates.get(key) ?? Promise.resolve()).catch(() => {}).then(() => { this.assertOpen(); return action() })
    this.gates.set(key, task); void task.finally(() => { if (this.gates.get(key) === task) this.gates.delete(key) }).catch(() => {})
    return task
  }
  private assertOpen(): void { if (this.stopped) throw new WorkbenchInputError('runtime_closing', 'Audio output operations are closing.') }
}
