import { basename, join } from 'node:path'
import { chatVideoDraftRevision, MAX_CHAT_VIDEO_DRAFT_RECEIPTS, setChatVideoDraft, type ChatVideoDraft, type ChatWorkspaceItem, type VideoToolData } from '@hoodmagic/storage'
import type { AssetItem, CanvasCommandEnvelope, CanvasCommandResult, WorkflowDocument, WorkflowImportedResultNode } from '@hoodmagic/video-core'
import type { DirectorReferenceTarget, DirectorRenderSnapshot } from '../../../shared/workbench/director'
import { DirectorInputError, directorOperationId, directorRecord, directorRevision } from '../../../shared/workbench/directorValidation'
import { libraryIdentity } from '../../../shared/workbench/libraryValidation'
import { parseImportedResultSnapshot, type ImportedResultSnapshot } from '../../../shared/workbench/importedResults'
import type { WorkbenchOperation, WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { WorkbenchLibraryService } from '../library/WorkbenchLibraryService'
import { publishPreparedProjectFile } from '../projects/PreparedProjectFiles'
import { parseDirectorRenderSnapshot } from './DirectorSnapshots'

type Receipt = { operationId: string; entryId: string; workspaceItemId: string; nodeId?: string; draftRevision?: number }
type Frozen = Readonly<{ entryId: string; contentId: string; assetId: string; source: DirectorRenderSnapshot; result?: ImportedResultSnapshot; node?: WorkflowImportedResultNode; publishedNodeId?: string }>
type Intent = Readonly<{ version: 1; request: DirectorReferenceTarget; frozen?: Frozen }>
export type DirectorReferenceDependencies = Readonly<{
  dataDirectory: string; store: WorkbenchStorePort; library: WorkbenchLibraryService
  readData(): Promise<VideoToolData>
  transactData(update: (data: VideoToolData) => VideoToolData): Promise<unknown>
  getCanvas(workspaceItemId: string): Promise<WorkflowDocument>
  applyCommand(command: CanvasCommandEnvelope): Promise<CanvasCommandResult>
  reportFailure?(code: string): void
}>
export const directorReferenceOperationId = (operationId: string): string => `director-reference:${workbenchFingerprint(directorOperationId(operationId))}`
export function parseDirectorReferenceTarget(input: unknown): DirectorReferenceTarget {
  const value = directorRecord(input, ['operationId', 'exportId', 'target'])
  const target = directorRecord(value.target, ['kind', 'workspaceItemId', 'expectedDraftRevision', 'expectedGraphRevision'])
  const base = { operationId: directorOperationId(value.operationId), exportId: directorOperationId(value.exportId) }, workspaceItemId = libraryIdentity(target.workspaceItemId)
  if (target.kind === 'chat' && target.expectedGraphRevision === undefined) return { ...base, target: { kind: 'chat', workspaceItemId, expectedDraftRevision: directorRevision(target.expectedDraftRevision) } }
  if (target.kind === 'canvas' && target.expectedDraftRevision === undefined) return { ...base, target: { kind: 'canvas', workspaceItemId, expectedGraphRevision: directorRevision(target.expectedGraphRevision) } }
  throw new DirectorInputError('director_target_invalid', 'Choose the captured Chat draft or Canvas revision as the reference destination.')
}
const blankDraft = (): ChatVideoDraft => ({ videoGenerationMode: 'text_only', modelConfigId: '', resolution: '720p', ratio: '16:9', duration: 5, generateAudio: false, useWebSearch: false, returnLastFrame: false, watermark: false, seed: '' })
const blankImage = (): NonNullable<ChatVideoDraft['composer']>['image'] => ({ modelConfigId: '', providerProfileId: '', size: '1024x1024', aspectRatio: '1:1', resolutionTier: '1k', explicitPixels: false, quality: 'auto', outputFormat: 'png', count: 1, references: [] })

/** A reference is an explicit target transaction, not a generator invocation. The
 * source is a frozen original and never the currently selected preview or scene. */
export class DirectorReferenceService {
  private readonly gates = new Map<string, Promise<unknown>>()
  private stopped = false
  constructor(readonly dependencies: DirectorReferenceDependencies) {}

  attach(input: DirectorReferenceTarget): Promise<Receipt> {
    const request = parseDirectorReferenceTarget(input)
    return this.exclusive(directorReferenceOperationId(request.operationId), async () => {
      const operation = await this.begin(request)
      return this.publish(operation)
    })
  }
  /** Prepare a verified original; the existing Canvas adoption command owns the target mutation. */
  prepareCanvasAsset(value: string): Promise<{ assetId: string }> {
    const exportId = directorOperationId(value)
    return this.exclusive('canvas-body:' + exportId, async () => {
      const d = this.dependencies
      await d.library.initialize()
      const output = await d.store.workbench({ type: 'getDirectorOutput', input: { exportId } })
      const stored = await d.store.workbench({ type: 'findSource', input: { source: { kind: 'director_export', exportId } } })
      if (!output || !stored) throw new DirectorInputError('director_output_unavailable', 'The verified Director original is unavailable.')
      const fingerprint = workbenchFingerprint({ purpose: 'canvas-body', exportId, contentId: output.contentId })
      // Image previews use the same authoritative local-asset identity admitted by
      // the existing image protocol. Keep the earlier video and attach identities.
      const assetId = output.snapshot.kind === 'image' ? `artifact-${fingerprint.slice(0, 32)}` : `director-asset-${fingerprint.slice(0, 40)}`
      // Canvas's existing integrity boundary admits flat Main-managed local assets.
      // Imported-result attachments retain their separately scoped publication layout.
      const asset = await this.materializeAsset({ entryId: stored.entry.id, contentId: output.contentId, assetId, source: output.snapshot }, undefined, output.createdAt, exportId)
      await d.transactData(data => {
        const previous = data.assetCache.items.find(item => item.id === asset.id)
        const oldPreparedPath = join(d.dataDirectory, 'local-assets', 'director', workbenchFingerprint('canvas-body'), asset.fileName)
        if (previous?.localFilePath === oldPreparedPath && previous.contentHash === asset.contentHash && previous.directorExportId === asset.directorExportId && previous.assetType === asset.assetType) {
          // Repair only this adapter's exact earlier publication of the same verified
          // original. Keep its identity and old bytes; do not rewrite bound drafts.
          return { ...data, assetCache: { ...data.assetCache, items: data.assetCache.items.map(item => item.id === asset.id ? { ...item, localFilePath: asset.localFilePath } : item) } }
        }
        return this.addAsset(data, asset)
      })
      d.library.notifyContentPublished()
      return { assetId }
    })
  }
  async recover(): Promise<void> {
    const seen = new Set<string>()
    for (;;) {
      const operations = await this.dependencies.store.workbench({ type: 'listOperations', input: { kinds: ['director_reference'], state: 'publishing', limit: 500 } })
      const pending = operations.filter((operation) => !seen.has(operation.id))
      if (!pending.length) return
      for (const operation of pending) {
        seen.add(operation.id)
        try { await this.exclusive(operation.id, () => this.publish(operation)) }
        catch (error) {
          if ((error as { code?: unknown }).code === 'director_target_missing') {
            await this.dependencies.store.workbench({ type: 'discardPreparedImportedSnapshots', input: { operationId: operation.id } })
            const current = await this.dependencies.store.workbench({ type: 'getOperation', input: { id: operation.id } })
            if (current?.state !== 'published') await this.update(current!, 'target_deleted', this.intent(current!), {})
          } else this.dependencies.reportFailure?.('director_reference_acknowledgement_pending')
        }
      }
    }
  }
  async dispose(): Promise<void> { this.stopped = true; await Promise.allSettled([...this.gates.values()]) }

  private async begin(request: DirectorReferenceTarget): Promise<WorkbenchOperation> {
    const id = directorReferenceOperationId(request.operationId), fingerprint = workbenchFingerprint(request)
    const previous = await this.dependencies.store.workbench({ type: 'getOperation', input: { id } })
    if (previous) {
      if (previous.kind !== 'director_reference' || previous.fingerprint !== fingerprint) throw new DirectorInputError('director_operation_conflict', 'This reference operation belongs to a different original or destination.')
      return previous
    }
    await this.target(request)
    const output = await this.dependencies.store.workbench({ type: 'getDirectorOutput', input: { exportId: request.exportId } })
    if (!output) throw new DirectorInputError('director_output_unavailable', 'The selected export has no verified original.')
    return this.dependencies.store.workbench({ type: 'beginOperation', input: { id, kind: 'director_reference', fingerprint, state: 'allocating', privateData: { version: 1, request } satisfies Intent, publicResult: {} } })
  }
  private async publish(initial: WorkbenchOperation): Promise<Receipt> {
    const d = this.dependencies
    let operation = await d.store.workbench({ type: 'getOperation', input: { id: initial.id } })
    if (!operation || operation.kind !== 'director_reference') throw new DirectorInputError('director_reference_receipt_invalid', 'The accepted reference operation is unavailable.')
    let intent = this.intent(operation)
    if (operation.state === 'published') return this.receipt(operation, intent)
    if (operation.state === 'target_deleted') throw new DirectorInputError('director_target_missing', 'The destination was deleted. No Chat or Canvas was recreated.')
    await d.library.initialize()
    if (!intent.frozen) {
      const output = await d.store.workbench({ type: 'getDirectorOutput', input: { exportId: intent.request.exportId } })
      const stored = await d.store.workbench({ type: 'findSource', input: { source: { kind: 'director_export', exportId: intent.request.exportId } } })
      if (!output || !stored) throw new DirectorInputError('director_output_unavailable', 'The verified export original is unavailable.')
      const original = await d.library.managed.resolve(output.contentId)
      if (original.content.contentKind !== output.snapshot.kind) throw new DirectorInputError('director_output_invalid', 'The export original has a different content kind.')
      const suffix = workbenchFingerprint(operation.id).slice(0, 40), assetId = `director-asset-${suffix}`
      let frozen: Frozen = { entryId: stored.entry.id, contentId: output.contentId, assetId, source: output.snapshot }
      await d.store.workbench({ type: 'retainContentRoot', input: { ownerKind: 'operation', ownerId: operation.id, referenceId: 'original', contentId: output.contentId } })
      if (intent.request.target.kind === 'canvas') {
        const workflow = await this.canvas(intent.request.target.workspaceItemId)
        if (workflow.revision !== intent.request.target.expectedGraphRevision) throw new DirectorInputError('director_target_revision_conflict', 'The captured Canvas changed before reference preparation.')
        const nodeId = `director-node-${suffix}`, snapshotId = `director-result-${suffix}`, outputId = `director-output-${suffix}`, name = stored.entry.title
        const node: WorkflowImportedResultNode = { id: nodeId, type: 'imported_result', position: { x: 120 + workflow.nodes.length % 5 * 320, y: 120 + Math.floor(workflow.nodes.length / 5) * 240 }, data: { name, mediaKind: output.snapshot.kind, reference: { snapshotId, outputId } } }
        const result: ImportedResultSnapshot = { id: snapshotId, workflowId: workflow.id, workspaceItemId: intent.request.target.workspaceItemId, sourceNodeId: nodeId, mediaKind: output.snapshot.kind, name,
          directorExportId: output.exportId, selectedOutputId: outputId, createdAt: operation.createdAt,
          sourceSummary: { label: `Director · ${output.snapshot.scene.title}`.slice(0, 240), createdAt: output.createdAt },
          outputs: [{ id: outputId, index: 0, role: 'original', name: original.content.originalName, mediaKind: output.snapshot.kind, content: { kind: 'managed', contentId: original.content.id, sha256: original.content.sha256, mimeType: original.content.mimeType, sizeBytes: original.content.sizeBytes, assetId, width: output.snapshot.width, height: output.snapshot.height, ...(output.snapshot.kind === 'video' ? { durationMs: Math.round(output.snapshot.frameCount / output.snapshot.spec.fps * 1000) } : {}) } }],
        }
        frozen = { ...frozen, node, result: parseImportedResultSnapshot(result) }
      }
      intent = { ...intent, frozen }; operation = await this.update(operation, 'prepared', intent, {})
    }
    const frozen = intent.frozen!, request = intent.request
    const asset = await this.materializeAsset(frozen, request.target.workspaceItemId, operation.createdAt, request.exportId)
    if (request.target.kind === 'chat') {
      operation = await this.update(operation, 'publishing', intent, {})
      let receipt!: Receipt
      await d.transactData((data) => {
        const item = this.chat(data, request.target.workspaceItemId)
        const previous = item.videoDraftReceipts?.find((receipt) => receipt.operationId === operation!.id)
        if (previous) {
          if (previous.fingerprint !== operation!.fingerprint) throw new DirectorInputError('director_operation_conflict', 'The stored draft receipt belongs to another reference.')
          receipt = { operationId: request.operationId, entryId: frozen.entryId, workspaceItemId: item.id, draftRevision: previous.revision }; return data
        }
        const target = request.target
        if (target.kind !== 'chat' || chatVideoDraftRevision(item.videoDraftRevision) !== target.expectedDraftRevision) throw new DirectorInputError('director_target_revision_conflict', 'The selected Chat video draft changed. Its newer intent was preserved.')
        if ((item.videoDraftReceipts?.length ?? 0) >= MAX_CHAT_VIDEO_DRAFT_RECEIPTS) throw new DirectorInputError('director_reference_recovery_required', 'Pending draft receipts must be recovered before another reference is inserted.')
        const draft = item.videoDraft ?? blankDraft(), composer = draft.composer
        const references = composer?.videoReferences ?? []
        if (references.length >= 100) throw new DirectorInputError('director_reference_limit', 'The destination already contains the maximum number of references.')
        const nextDraft: ChatVideoDraft = { ...draft, videoGenerationMode: 'reference', composer: { videoPrompt: composer?.videoPrompt ?? '', imagePrompt: composer?.imagePrompt ?? '', image: composer?.image ?? blankImage(), videoReferences: [...references, { assetId: asset.id, selectionId: `director-selection-${workbenchFingerprint(operation!.id)}`, role: frozen.source.kind === 'video' ? 'reference_video' : 'reference_image' }] } }
        const withAsset = this.addAsset(data, asset)
        const updated = setChatVideoDraft(withAsset, item.id, nextDraft), nextItem = this.chat(updated, item.id), revision = chatVideoDraftRevision(nextItem.videoDraftRevision)
        receipt = { operationId: request.operationId, entryId: frozen.entryId, workspaceItemId: item.id, draftRevision: revision }
        return { ...updated, workspaceItems: updated.workspaceItems.map((candidate) => candidate.kind === 'chat' && candidate.id === item.id ? { ...candidate, generationMode: 'video', videoDraftReceipts: [...(candidate.videoDraftReceipts ?? []), { operationId: operation!.id, fingerprint: operation!.fingerprint, revision }] } : candidate) }
      })
      operation = await this.update(operation, 'published', intent, receipt)
      // A durable SQLite receipt now answers retries. Removing the JSON write-ahead
      // receipt never edits the draft/revision and never revives a removed reference.
      await d.transactData((data) => ({ ...data, workspaceItems: data.workspaceItems.map((item) => item.kind === 'chat' && item.id === request.target.workspaceItemId && item.videoDraftReceipts?.some((receipt) => receipt.operationId === operation!.id) ? { ...item, videoDraftReceipts: item.videoDraftReceipts.filter((receipt) => receipt.operationId !== operation!.id) } : item) })).catch(() => d.reportFailure?.('director_reference_draft_receipt_cleanup_pending'))
      await this.release(operation.id); d.library.notifyContentPublished(); return receipt
    }
    const workflow = await this.canvas(request.target.workspaceItemId), node = frozen.node!, resultSnapshot = frozen.result!, commandId = `director-insert:${workbenchFingerprint(operation.id)}`
    if (workflow.id !== resultSnapshot.workflowId || request.target.workspaceItemId !== resultSnapshot.workspaceItemId) throw new DirectorInputError('director_target_missing', 'The captured Canvas identity changed.')
    const applied = workflow.appliedCanvasCommands?.some((record) => record.commandId === commandId)
    if (!applied && workflow.revision !== request.target.expectedGraphRevision) throw new DirectorInputError('director_target_revision_conflict', 'The captured Canvas revision is no longer current. No node was retargeted.')
    await d.transactData((data) => { if (!data.workspaceItems.some((item) => item.kind === 'canvas' && item.id === request.target.workspaceItemId && item.workflowOwnerId === workflow.projectId)) throw new DirectorInputError('director_target_missing', 'The destination Canvas was deleted or its owner changed.'); return this.addAsset(data, asset) })
    operation = await this.update(operation, 'publishing', intent, {})
    const result = await d.applyCommand({ commandId, workflowId: workflow.id, expectedGraphRevision: request.target.expectedGraphRevision, operations: [{ type: 'add_nodes', nodes: [node] }] })
    const commandReceipt = result.workflow.appliedCanvasCommands?.find((record) => record.commandId === commandId)
    const assigned = commandReceipt?.nodeIdentityAssignments?.find((assignment) => assignment.draftNodeId === node.id)?.permanentNodeId
    const matching = result.workflow.nodes.find((candidate) => candidate.type === 'imported_result' && candidate.data.reference.snapshotId === resultSnapshot.id && candidate.data.reference.outputId === resultSnapshot.selectedOutputId)
    const nodeId = assigned ?? matching?.id
    if (!nodeId || matching && matching.id !== nodeId) throw new DirectorInputError('director_reference_identity_unconfirmed', 'The Canvas did not confirm the inserted node identity.')
    const publishedSnapshot = parseImportedResultSnapshot({ ...resultSnapshot, sourceNodeId: nodeId })
    intent = { ...intent, frozen: { ...frozen, result: publishedSnapshot, publishedNodeId: nodeId } }
    operation = await this.update(operation, 'publishing', intent, {})
    await d.store.workbench({ type: 'putImportedSnapshots', input: { operationId: operation.id, snapshots: [publishedSnapshot] } })
    operation = await d.store.workbench({ type: 'commitImportedPublication', input: { operationId: operation.id, expectedRevision: operation.revision, publicResult: { workspaceItemId: publishedSnapshot.workspaceItemId, workflowId: publishedSnapshot.workflowId } } })
    await this.release(operation.id); d.library.notifyContentPublished(); return this.receipt(operation, intent)
  }

  private receipt(operation: WorkbenchOperation, intent: Intent): Receipt {
    if (!intent.frozen) throw new DirectorInputError('director_reference_receipt_invalid', 'The accepted reference has no frozen source.')
    if (intent.request.target.kind === 'chat') {
      const result = directorRecord(operation.publicResult, ['operationId', 'entryId', 'workspaceItemId', 'draftRevision'])
      if (result.operationId !== intent.request.operationId || result.entryId !== intent.frozen.entryId || result.workspaceItemId !== intent.request.target.workspaceItemId) throw new DirectorInputError('director_reference_receipt_invalid', 'The Chat reference acknowledgement has inconsistent identities.')
      return { operationId: String(result.operationId), entryId: String(result.entryId), workspaceItemId: String(result.workspaceItemId), draftRevision: directorRevision(result.draftRevision) }
    }
    if (!intent.frozen.publishedNodeId) throw new DirectorInputError('director_reference_receipt_invalid', 'The Canvas reference acknowledgement has no permanent node identity.')
    return { operationId: intent.request.operationId, entryId: intent.frozen.entryId, workspaceItemId: intent.request.target.workspaceItemId, nodeId: intent.frozen.publishedNodeId }
  }
  private async target(request: DirectorReferenceTarget): Promise<void> {
    if (request.target.kind === 'chat') {
      const item = this.chat(await this.dependencies.readData(), request.target.workspaceItemId)
      if (chatVideoDraftRevision(item.videoDraftRevision) !== request.target.expectedDraftRevision) throw new DirectorInputError('director_target_revision_conflict', 'The selected Chat video draft changed.')
    } else {
      const workflow = await this.canvas(request.target.workspaceItemId)
      if (workflow.revision !== request.target.expectedGraphRevision) throw new DirectorInputError('director_target_revision_conflict', 'The selected Canvas changed.')
    }
  }
  private chat(data: VideoToolData, workspaceItemId: string): ChatWorkspaceItem {
    const item = data.workspaceItems.find((item) => item.id === workspaceItemId && item.kind === 'chat')
    if (!item || item.kind !== 'chat') throw new DirectorInputError('director_target_missing', 'The captured Chat no longer exists. It was not recreated.')
    return item
  }
  private async canvas(workspaceItemId: string): Promise<WorkflowDocument> {
    const data = await this.dependencies.readData()
    const items = data.workspaceItems.filter((item) => item.id === workspaceItemId), item = items[0]
    if (items.length !== 1 || item?.kind !== 'canvas' || data.workspaceItems.filter(candidate => candidate.kind === 'canvas' && candidate.workflowOwnerId === item.workflowOwnerId).length !== 1) throw new DirectorInputError('director_target_missing', 'The captured Canvas is unavailable or ambiguous. It was not recreated.')
    const workflow = await this.dependencies.getCanvas(workspaceItemId)
    if (workflow.projectId !== item.workflowOwnerId) throw new DirectorInputError('director_target_missing', 'The workflow does not belong to the captured Canvas.')
    return workflow
  }
  private addAsset(data: VideoToolData, asset: AssetItem): VideoToolData {
    const previous = data.assetCache.items.find((item) => item.id === asset.id)
    if (previous) {
      if (previous.contentHash !== asset.contentHash || previous.localFilePath !== asset.localFilePath || previous.directorExportId !== asset.directorExportId || previous.assetType !== asset.assetType) throw new DirectorInputError('director_reference_asset_conflict', 'A different original already owns the material identity.')
      return data
    }
    return { ...data, assetCache: { ...data.assetCache, items: [...data.assetCache.items, asset] } }
  }
  private async materializeAsset(frozen: Frozen, scope: string | undefined, createdAt: string, exportId: string): Promise<AssetItem & { localFilePath: string; fileName: string }> {
    const d = this.dependencies, original = await d.library.managed.resolve(frozen.contentId)
    if (original.content.contentKind !== frozen.source.kind) throw new DirectorInputError('director_output_invalid', 'The retained reference original has a different media kind.')
    const fileName = `${frozen.assetId}.${frozen.source.kind === 'video' ? 'mp4' : 'png'}`
    const filePath = scope === undefined ? join(d.dataDirectory, 'local-assets', fileName) : join(d.dataDirectory, 'local-assets', 'director', workbenchFingerprint(scope), fileName)
    await publishPreparedProjectFile(d.dataDirectory, filePath, { filePath: original.filePath, sha256: original.content.sha256, sizeBytes: original.content.sizeBytes })
    const url = `${frozen.source.kind === 'video' ? 'hoodmagic-media' : 'hoodmagic-image'}://artifact/${encodeURIComponent(frozen.assetId)}`
    return { id: frozen.assetId, name: frozen.source.scene.title, directorExportId: exportId, assetType: frozen.source.kind === 'video' ? 'Video' : 'Image', status: 'Active', sourceType: 'local_file', libraryKind: 'local', assetUrl: url, url,
      localFilePath: filePath, fileName: basename(filePath), mimeType: original.content.mimeType, sizeBytes: original.content.sizeBytes, contentHash: original.content.sha256, width: frozen.source.width, height: frozen.source.height, createdAt, updatedAt: createdAt,
      videoInputMediaFacts: { mimeType: original.content.mimeType, sizeBytes: original.content.sizeBytes, width: frozen.source.width, height: frozen.source.height, ...(frozen.source.kind === 'video' ? { durationSeconds: frozen.source.frameCount / frozen.source.spec.fps, framesPerSecond: frozen.source.spec.fps, codec: 'avc1' } : {}) },
    }
  }
  private intent(operation: WorkbenchOperation): Intent {
    const value = directorRecord(operation.privateData, ['version', 'request', 'frozen']), request = parseDirectorReferenceTarget(value.request)
    if (value.version !== 1 || directorReferenceOperationId(request.operationId) !== operation.id || operation.fingerprint !== workbenchFingerprint(request)) throw new DirectorInputError('director_reference_receipt_invalid', 'The reference intent failed its identity check.')
    if (value.frozen !== undefined) {
      const frozen = directorRecord(value.frozen, ['entryId', 'contentId', 'assetId', 'source', 'result', 'node', 'publishedNodeId'])
      const snapshot = parseDirectorRenderSnapshot(frozen.source)
      if (typeof frozen.contentId !== 'string' || !/^[a-f0-9]{64}\.(mp4|png)$/u.test(frozen.contentId) || frozen.assetId !== `director-asset-${workbenchFingerprint(operation.id).slice(0, 40)}`) throw new DirectorInputError('director_reference_receipt_invalid', 'The retained original or material identity is invalid.')
      libraryIdentity(frozen.entryId)
      if (request.target.kind === 'canvas') {
        const result = parseImportedResultSnapshot(frozen.result), node = directorRecord(frozen.node, ['id', 'type', 'position', 'data'])
        if (result.workspaceItemId !== request.target.workspaceItemId || result.directorExportId !== request.exportId || result.mediaKind !== snapshot.kind || node.type !== 'imported_result') throw new DirectorInputError('director_reference_receipt_invalid', 'The retained Canvas result belongs to a different destination or source.')
      }
    }
    return { version: 1, request, ...(value.frozen === undefined ? {} : { frozen: value.frozen as Frozen }) }
  }
  private update(operation: WorkbenchOperation, state: string, privateData: Intent, publicResult: unknown) { return this.dependencies.store.workbench({ type: 'updateOperation', input: { id: operation.id, expectedRevision: operation.revision, state, privateData, publicResult } }) }
  private async release(id: string): Promise<void> { await this.dependencies.store.workbench({ type: 'replaceRoots', input: { ownerKind: 'operation', ownerId: id, roots: [] } }).catch(() => this.dependencies.reportFailure?.('director_reference_retention_cleanup_pending')) }
  private exclusive<T>(id: string, action: () => Promise<T>): Promise<T> {
    const task = (this.gates.get(id) ?? Promise.resolve()).catch(() => {}).then(() => { if (this.stopped) throw new DirectorInputError('director_runtime_closing', 'Reference publication is closing.'); return action() })
    this.gates.set(id, task); void task.finally(() => { if (this.gates.get(id) === task) this.gates.delete(id) }).catch(() => {})
    return task
  }
}
