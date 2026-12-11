import { createHash } from 'node:crypto'
import { lstat, realpath } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { generationOwnerForExecution, sameGenerationOwner } from '@hoodmagic/generation-core'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { Dialog } from 'electron'
import type { AssociatedAudioVideoLibraryRequest, AssociatedAudioVideoTarget } from '../../../../shared/ipc/associatedAudioVideo'
import { libraryIdentity, libraryName, libraryRecord, WorkbenchInputError } from '../../../../shared/workbench/libraryValidation'
import { inspectMp4Video } from '../../../assets/VideoInputMediaFacts'
import { readBoundedRegularFile } from '../../../images/readBoundedRegularFile'
import type { ChatAudioService } from '../../../workbench/chatAudio/ChatAudioService'
import { managedContentUrl } from '../../../workbench/library/ManagedContentStore'
import { exportWorkbenchOriginal } from '../../../workbench/library/WorkbenchOriginalExport'
import type { WorkbenchLibraryService } from '../../../workbench/library/WorkbenchLibraryService'
import { workbenchFingerprint } from '../../../workbench/SqliteWorkbenchRecords'
import type { WorkbenchOperation, WorkbenchStorePort } from '../../../workbench/WorkbenchStoreContracts'
import type { CanvasGenerationOwnerResolver } from '../canvas/CanvasGenerationOwnerResolver'
import type { GenerationRuntimeHost } from '../GenerationRuntimeHost'
import type { AudioAssociatedVideoStore } from './AudioAssociatedVideoStore'
import { associatedVideoBelongsToParent, associatedVideoIdIsValid } from './AudioAssociatedVideoProjection'

export type AudioAssociatedVideoOutputDependencies = Readonly<{
  dataDirectory: string
  host: Pick<GenerationRuntimeHost, 'queries'>
  associatedVideos: Pick<AudioAssociatedVideoStore, 'resolve' | 'rootDirectory'>
  chat(): Pick<ChatAudioService, 'output'>
  getWorkflow(workflowId: string): Promise<WorkflowDocument>
  resolveCanvasOwner: CanvasGenerationOwnerResolver
  library(): WorkbenchLibraryService
  store: WorkbenchStorePort
  dialog: Pick<Dialog, 'showSaveDialog'>
  showItemInFolder(filePath: string): void
}>
const keys = ['workflowId', 'nodeId', 'runId', 'parentArtifactId', 'associatedArtifactId'] as const
const invalid = () => new WorkbenchInputError('associated_audio_video_invalid', 'Select an associated video from an available audio result.')
const unavailable = () => new WorkbenchInputError('associated_audio_video_unavailable', 'The selected associated video is unavailable.')
const targetFrom = (value: Record<string, unknown>): AssociatedAudioVideoTarget => {
  const target = Object.fromEntries(keys.map((key) => [key, libraryIdentity(value[key])])) as AssociatedAudioVideoTarget
  if (!associatedVideoIdIsValid(target.associatedArtifactId)) throw invalid()
  return target
}
const exact = (value: unknown, allowed: readonly string[]): Record<string, unknown> => {
  if (!libraryRecord(value) || Object.keys(value).some((key) => !allowed.includes(key))) throw invalid()
  return value
}
const noNetwork: typeof fetch = async () => { throw unavailable() }
const operationKind = 'associated_audio_video_library'
const operationId = (id: string) => 'audio-associated-video:' + createHash('sha256').update(id).digest('hex')

/** A separate result service: a companion can never become the primary audio selection. */
export class AudioAssociatedVideoOutputService {
  private readonly gates = new Map<string, Promise<unknown>>()
  private readonly exports = new Map<AbortController, Promise<unknown>>()
  private stopped = false
  constructor(readonly dependencies: AudioAssociatedVideoOutputDependencies) {}

  async export(input: AssociatedAudioVideoTarget): Promise<{ cancelled: boolean }> {
    this.assertOpen()
    const target = targetFrom(exact(input, keys))
    await this.original(target)
    this.assertOpen()
    const selected = await this.dependencies.dialog.showSaveDialog({
      title: '导出关联视频 / Export associated video',
      defaultPath: target.associatedArtifactId + '.mp4',
      filters: [{ name: 'MP4 video', extensions: ['mp4'] }],
      properties: ['showOverwriteConfirmation', 'createDirectory'],
    })
    if (selected.canceled || !selected.filePath) return { cancelled: true }
    this.assertOpen()
    // The picker may outlive a deleted message/node. Resolve the same owner and bytes again.
    const original = await this.original(target)
    this.assertOpen()
    const controller = new AbortController()
    const task = exportWorkbenchOriginal({
      source: { filePath: original.filePath, expectedBytes: original.sizeBytes, expectedHash: original.sha256 },
      targetPath: selected.filePath, dataDirectory: this.dependencies.dataDirectory, fetchImpl: noNetwork, signal: controller.signal,
    })
    this.exports.set(controller, task)
    try { await task; return { cancelled: false } } finally { this.exports.delete(controller) }
  }

  async reveal(input: AssociatedAudioVideoTarget): Promise<void> {
    this.assertOpen()
    const original = await this.original(targetFrom(exact(input, keys)))
    this.assertOpen()
    this.dependencies.showItemInFolder(original.filePath)
  }

  async saveToLibrary(input: AssociatedAudioVideoLibraryRequest): Promise<{ entryId: string }> {
    const value = exact(input, [...keys, 'operationId', 'title', 'folderId'])
    const request: AssociatedAudioVideoLibraryRequest = {
      ...targetFrom(value), operationId: libraryIdentity(value.operationId), title: libraryName(value.title),
      ...(value.folderId === undefined ? {} : { folderId: value.folderId === null ? null : libraryIdentity(value.folderId) }),
    }
    const id = operationId(request.operationId)
    return this.exclusive(id, async () => {
      const d = this.dependencies
      const fingerprint = workbenchFingerprint({ kind: operationKind, request })
      let operation = await d.store.workbench({ type: 'getOperation', input: { id } })
      if (operation && (operation.kind !== 'library_item' || operation.fingerprint !== fingerprint))
        throw new WorkbenchInputError('operation_conflict', 'This operation belongs to another selected result or destination.')
      if (operation?.state === 'published') return this.receipt(operation)
      const original = await this.original(request)
      const library = d.library()
      await library.initialize()
      const folderId = request.folderId ?? null
      // Validate a local placement before copying. This path never uploads or picks a cloud connection.
      await d.store.workbench({ type: 'list', input: { scope: { kind: 'local' }, folderId, limit: 1 } })
      operation ??= await d.store.workbench({ type: 'beginOperation', input: {
        id, kind: 'library_item', fingerprint, state: 'preparing',
        privateData: { kind: operationKind, version: 1, request }, publicResult: {},
      } })
      const copied = await library.managed.importFile(original.filePath, { ownerOperationId: id, originalName: request.title.slice(0, 220) + '.mp4' })
      const content = copied.content
      if (content.contentKind !== 'video' || content.mimeType !== 'video/mp4' || content.sha256 !== original.sha256 || content.sizeBytes !== original.sizeBytes)
        throw new WorkbenchInputError('associated_audio_video_integrity_failed', 'The copied associated video did not match its persisted original.')
      // Recheck the parent after asynchronous materialization; do not publish a detached/retargeted source.
      await this.original(request)
      operation = await d.store.workbench({ type: 'updateOperation', input: {
        id, expectedRevision: operation.revision, state: 'publishing', privateData: operation.privateData, publicResult: {},
      } })
      const [saved] = await d.store.workbench({ type: 'syncSources', input: { sources: [{
        source: { kind: 'managed_file', fileId: content.id },
        // The companion's own ID is the alias, never its audio parent's ID.
        aliases: [{ kind: 'generation_artifact', artifactId: request.associatedArtifactId }],
        contentKind: 'video', title: request.title, createdAt: operation.createdAt,
        metadata: { availability: 'available', mimeType: 'video/mp4', sizeBytes: content.sizeBytes,
          previewUrl: managedContentUrl(content.id), durationMs: original.durationMs },
        placements: [{ scope: { kind: 'local' }, folderId }],
      }] } })
      if (!saved) throw new WorkbenchInputError('associated_audio_video_publication_failed', 'The verified video could not be saved.')
      await d.store.workbench({ type: 'retainContentRoot', input: { ownerKind: 'library', ownerId: saved.entry.id, referenceId: 'retained-original', contentId: content.id } })
      operation = await d.store.workbench({ type: 'updateOperation', input: {
        id, expectedRevision: operation.revision, state: 'published', privateData: operation.privateData, publicResult: { entryId: saved.entry.id },
      } })
      await d.store.workbench({ type: 'replaceRoots', input: { ownerKind: 'operation', ownerId: id, roots: [] } })
      library.notifyContentPublished()
      return this.receipt(operation)
    })
  }

  async dispose(): Promise<void> {
    this.stopped = true
    for (const controller of this.exports.keys()) controller.abort()
    await Promise.allSettled([...this.gates.values(), ...this.exports.values()])
  }

  private async original(target: AssociatedAudioVideoTarget) {
    const d = this.dependencies
    const run = await d.host.queries.requireRun(target.runId)
    if (run.id !== target.runId || run.workflowId !== target.workflowId || run.nodeId !== target.nodeId ||
      run.mediaKind !== 'audio' || run.status !== 'succeeded' || !run.artifactIds.includes(target.parentArtifactId)) throw unavailable()
    // Historical runs without a verifiable owner remain unavailable; never infer a Canvas fallback.
    let owner
    try { owner = generationOwnerForExecution(run.owner, run) } catch { throw unavailable() }
    let parent
    if (owner.kind === 'chat') {
      // This validates the durable real Chat, message, partition, attempt and output together.
      parent = (await d.chat().output({ workspaceItemId: owner.workspaceItemId, messageId: owner.messageId,
        runId: run.id, artifactId: target.parentArtifactId })).artifact
    } else if (owner.kind === 'canvas') {
      const workflow = await d.getWorkflow(owner.workflowId)
      let currentOwner
      try { currentOwner = await d.resolveCanvasOwner(workflow, owner.nodeId) } catch { throw unavailable() }
      if (workflow.id !== target.workflowId || !sameGenerationOwner(currentOwner, owner) ||
        !workflow.nodes.some((node) => node.id === owner.nodeId && node.type === 'audio_generation')) throw unavailable()
      parent = (await d.host.queries.getArtifacts(run.id)).find((artifact) => artifact.id === target.parentArtifactId)
    }
    // Storyboard outputs must be resolved through their cell owner boundary, never a Canvas fallback.
    if (!parent || parent.id !== target.parentArtifactId || parent.mediaKind !== 'audio' || parent.availability !== 'available' ||
      parent.runId !== run.id || parent.workflowId !== run.workflowId || parent.nodeId !== run.nodeId) throw unavailable()
    const companions = parent.associatedArtifacts?.filter((item) => item.id === target.associatedArtifactId) ?? []
    const companion = companions[0]
    if (companions.length !== 1 || !companion || !associatedVideoBelongsToParent(companion, parent) || companion.availability !== 'available') throw unavailable()
    let filePath: string
    if (typeof companion.metadata.contentId === 'string') {
      // Portable imports keep a managed companion, never pretend it is a native primary artifact.
      const library = d.library()
      await library.initialize()
      const managed = await library.managed.resolve(companion.metadata.contentId)
      if (managed.content.id !== companion.metadata.contentId || managed.content.contentKind !== 'video' ||
        managed.content.mimeType !== 'video/mp4' || managed.content.sha256 !== companion.metadata.sha256 ||
        managed.content.sizeBytes !== companion.metadata.sizeBytes) throw unavailable()
      filePath = managed.filePath
    } else {
      const stored = await d.associatedVideos.resolve(companion.id)
      if (!stored || stored.mimeType !== 'video/mp4') throw unavailable()
      const rootInfo = await lstat(d.associatedVideos.rootDirectory)
      const root = await realpath(d.associatedVideos.rootDirectory)
      const canonical = await realpath(stored.filePath)
      if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink() || dirname(canonical) !== root || resolve(stored.filePath) !== canonical) throw unavailable()
      filePath = stored.filePath
    }
    const bytes = await readBoundedRegularFile(filePath, 200 * 1024 * 1024)
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    if (companion.contentIdentity !== 'sha256:' + sha256 || companion.metadata.sha256 !== sha256 || companion.metadata.sizeBytes !== bytes.length)
      throw new WorkbenchInputError('associated_audio_video_integrity_failed', 'The selected video no longer matches its saved identity.')
    const facts = inspectMp4Video(bytes)
    if (!Number.isFinite(facts.durationSeconds) || !facts.durationSeconds || facts.durationSeconds <= 0 || facts.durationSeconds > 120) throw unavailable()
    return { filePath, sha256, sizeBytes: bytes.length, durationMs: Math.round(facts.durationSeconds * 1000) }
  }

  private receipt(operation: WorkbenchOperation): { entryId: string } {
    if (!libraryRecord(operation.publicResult) || typeof operation.publicResult.entryId !== 'string')
      throw new WorkbenchInputError('associated_audio_video_receipt_invalid', 'The saved result receipt is invalid.')
    return { entryId: libraryIdentity(operation.publicResult.entryId) }
  }
  private exclusive<T>(key: string, action: () => Promise<T>): Promise<T> {
    const task = (this.gates.get(key) ?? Promise.resolve()).catch(() => {}).then(() => { this.assertOpen(); return action() })
    this.gates.set(key, task)
    void task.finally(() => { if (this.gates.get(key) === task) this.gates.delete(key) }).catch(() => {})
    return task
  }
  private assertOpen(): void { if (this.stopped) throw new WorkbenchInputError('runtime_closing', 'The result service is closing.') }
}
