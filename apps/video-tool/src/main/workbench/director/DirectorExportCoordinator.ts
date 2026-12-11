import { randomUUID } from 'node:crypto'
import type { DirectorExport, DirectorExportRequest, DirectorRenderSnapshot, DirectorExportState } from '../../../shared/workbench/director'
import { DirectorInputError, directorIdentity, directorOperationId, directorRecord, parseDirectorExportRequest } from '../../../shared/workbench/directorValidation'
import type { WorkbenchOperation, WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { ManagedContentStore } from '../library/ManagedContentStore'
import { managedContentUrl } from '../library/ManagedContentStore'
import { DirectorExportFiles } from './DirectorExportFiles'
import { freezeDirectorRender, parseDirectorRenderSnapshot } from './DirectorSnapshots'
import type { DirectorRenderExecution } from './DirectorRenderPipeline'
import { nativeDomainPreflight } from '../../persistence/NativeDomainPreflight'

export type DirectorExportIntent = Readonly<{
  version: 1; request: DirectorExportRequest; snapshot: DirectorRenderSnapshot
  retryOf?: string; stageId?: string; originals?: Readonly<{ contentId: string; thumbnailId: string }>
}>
export type DirectorExportDependencies = Readonly<{
  dataDirectory: string; store: WorkbenchStorePort; managed: ManagedContentStore
  render: DirectorRenderExecution
  verifyTextures(snapshot: DirectorRenderSnapshot): Promise<void>
  changed(sceneId: string): void
  libraryChanged(): void
  reportFailure?(code: string): void
}>
type Active = { id: string; abort: AbortController; done: Promise<void>; finish(): void; publishing: boolean }
const RUNNING: readonly DirectorExportState[] = ['queued', 'rendering', 'encoding', 'verifying', 'publishing']
export const directorExportOperationId = (operationId: string): string => `director-render:${workbenchFingerprint(directorOperationId(operationId))}`

/** One GPU/encoder job at a time, with a durable bounded queue. IPC retries observe
 * the accepted record; only an explicit retry creates a new attempt of that frozen scene. */
export class DirectorExportCoordinator {
  private readonly files: DirectorExportFiles
  private readonly queued = new Set<string>()
  private active: Active | undefined
  private work: Promise<void> | undefined
  private gate: Promise<unknown> = Promise.resolve()
  private initialization: Promise<void> | undefined
  private stopped = false
  constructor(readonly dependencies: DirectorExportDependencies) { this.files = new DirectorExportFiles(dependencies.dataDirectory) }

  initialize(): Promise<void> {
    if (this.stopped) return Promise.reject(new DirectorInputError('director_runtime_closing', 'The director export service is closing.'))
    this.initialization ??= this.recover()
    return this.initialization
  }
  async start(input: DirectorExportRequest): Promise<DirectorExport> {
    const request = nativeDomainPreflight('director', () => parseDirectorExportRequest(input))
    await this.initialize()
    const result = await this.exclusive(async () => {
      this.assertOpen()
      const id = directorExportOperationId(request.operationId), previous = await this.dependencies.store.workbench({ type: 'getOperation', input: { id } })
      if (previous) {
        const intent = this.intent(previous)
        if (workbenchFingerprint(intent.request) !== workbenchFingerprint(request) || intent.retryOf) throw new DirectorInputError('director_operation_conflict', 'This export operation was accepted for different input.')
        return this.public(previous)
      }
      const scene = await this.dependencies.store.workbench({ type: 'getDirectorScene', input: { sceneId: request.sceneId } })
      if (!scene) throw new DirectorInputError('director_scene_unavailable', 'The requested scene no longer exists.')
      const snapshot = freezeDirectorRender(scene, request)
      await this.dependencies.verifyTextures(snapshot)
      return this.admit({ version: 1, request, snapshot })
    })
    this.kick(); return result
  }
  async retry(input: { operationId: string; exportId: string }): Promise<DirectorExport> {
    directorRecord(input, ['operationId', 'exportId']); directorOperationId(input.operationId); directorOperationId(input.exportId)
    await this.initialize()
    const result = await this.exclusive(async () => {
      this.assertOpen()
      const original = await this.require(input.exportId), previousIntent = this.intent(original)
      if (!['failed', 'cancelled', 'interrupted'].includes(original.state)) throw new DirectorInputError('director_retry_unavailable', 'Only a failed, cancelled or interrupted export can be retried.')
      const request = { ...previousIntent.request, operationId: input.operationId }
      const previous = await this.dependencies.store.workbench({ type: 'getOperation', input: { id: directorExportOperationId(input.operationId) } })
      if (previous) {
        const intent = this.intent(previous)
        if (intent.retryOf !== input.exportId || workbenchFingerprint(intent.request) !== workbenchFingerprint(request)) throw new DirectorInputError('director_operation_conflict', 'This retry identity belongs to another export.')
        return this.public(previous)
      }
      await this.dependencies.verifyTextures(previousIntent.snapshot)
      return this.admit({ version: 1, request, snapshot: previousIntent.snapshot, retryOf: original.id, ...(previousIntent.originals ? { originals: previousIntent.originals } : {}) })
    })
    this.kick(); return result
  }
  async get(exportId: string): Promise<DirectorExport> { await this.initialize(); return this.public(await this.require(exportId)) }
  async snapshot(exportId: string): Promise<DirectorRenderSnapshot> { await this.initialize(); return this.intent(await this.require(exportId)).snapshot }
  async list(sceneId?: string): Promise<readonly DirectorExport[]> {
    await this.initialize(); if (sceneId !== undefined) directorIdentity(sceneId)
    const jobs = await this.dependencies.store.workbench({ type: 'listOperations', input: { kinds: ['director_render'], limit: 500 } })
    return jobs.map((job) => this.public(job)).filter((job) => sceneId === undefined || job.sceneId === sceneId)
  }
  async cancel(exportId: string): Promise<DirectorExport> {
    await this.initialize(); directorOperationId(exportId)
    const result = await this.exclusive(async () => {
      const operation = await this.require(exportId)
      if (!RUNNING.includes(operation.state as DirectorExportState)) return {}
      if (this.active?.id === exportId) {
        // Once publication starts, only its durable acknowledgement may finish the
        // job. Cancellation cannot undo an already committed original or source.
        if (!this.active.publishing) this.active.abort.abort()
        return { done: this.active.done }
      }
      this.queued.delete(exportId)
      await this.update(operation, 'cancelled', this.intent(operation), { errorCode: 'director_export_cancelled' })
      return {}
    })
    await result.done
    return this.public(await this.require(exportId))
  }
  async dispose(): Promise<void> {
    this.stopped = true
    if (this.active && !this.active.publishing) this.active.abort.abort()
    await this.initialization?.catch(() => {})
    await this.gate.catch(() => {})
    if (this.active && !this.active.publishing) this.active.abort.abort()
    await this.work
    for (const id of [...this.queued]) {
      const operation = await this.require(id)
      if (operation.state === 'queued') await this.update(operation, 'interrupted', this.intent(operation), { errorCode: 'director_export_interrupted' })
      this.queued.delete(id)
    }
  }

  private async admit(intent: DirectorExportIntent): Promise<DirectorExport> {
    if (this.queued.size >= 20) throw new DirectorInputError('director_queue_full', 'Finish or cancel queued exports before adding another.')
    const now = new Date().toISOString(), snapshot = intent.snapshot, id = directorExportOperationId(intent.request.operationId)
    const value: DirectorExport = { id, sceneId: snapshot.sceneId, sceneRevision: snapshot.sceneRevision, sceneHash: snapshot.sceneHash, title: snapshot.scene.title, shotId: snapshot.shotId, cameraId: snapshot.cameraId,
      kind: snapshot.kind, state: 'queued', revision: 1, createdAt: now, updatedAt: now, width: snapshot.width, height: snapshot.height, fps: snapshot.spec.fps,
      frameCount: snapshot.frameCount, completedFrames: 0, firstFrame: snapshot.firstFrame, lastFrame: snapshot.lastFrame, durationSeconds: snapshot.kind === 'video' ? snapshot.frameCount / snapshot.spec.fps : 0,
    }
    const operation = await this.dependencies.store.workbench({ type: 'beginOperation', input: { id, kind: 'director_render', fingerprint: this.fingerprint(intent), state: 'queued', privateData: intent, publicResult: value } })
    // A scene version already retains its textures. Retain the frozen attempt as
    // well so future version pruning cannot remove a queued job's input originals.
    await this.dependencies.store.workbench({ type: 'replaceRoots', input: { ownerKind: 'operation', ownerId: id, roots: [
      ...snapshot.scene.assetReferences.map((asset) => ({ referenceId: `texture:${asset.id}`, contentId: asset.contentId })),
      ...(intent.originals ? [{ referenceId: 'output', contentId: intent.originals.contentId }, { referenceId: 'thumbnail', contentId: intent.originals.thumbnailId }] : []),
    ] } })
    this.queued.add(operation.id); this.changed(snapshot.sceneId)
    return this.public(operation)
  }
  private kick(): void {
    if (this.work || this.stopped || !this.queued.size) return
    this.work = this.loop().catch(() => this.dependencies.reportFailure?.('director_queue_stopped_before_acknowledgement')).finally(() => { this.work = undefined; if (!this.stopped && this.queued.size) this.kick() })
  }
  private async loop(): Promise<void> {
    while (!this.stopped) {
      const active = await this.exclusive(async () => {
        const id = this.queued.values().next().value as string | undefined
        if (!id || this.stopped) return undefined
        this.queued.delete(id)
        const operation = await this.require(id)
        if (operation.state !== 'queued') return undefined
        let finish!: () => void
        const done = new Promise<void>((resolve) => { finish = resolve })
        const active: Active = { id, abort: new AbortController(), done, finish, publishing: false }
        this.active = active; return active
      })
      if (!active) return
      try { await this.execute(active) }
      finally { if (this.active === active) this.active = undefined; active.finish() }
    }
  }
  private async execute(active: Active): Promise<void> {
    const d = this.dependencies
    let operation = await this.require(active.id), intent = this.intent(operation), mayClean = true
    try {
      const existing = await d.store.workbench({ type: 'getDirectorOutput', input: { exportId: active.id } })
      if (existing) { operation = await this.publish(operation, intent); return }
      active.abort.signal.throwIfAborted()
      await d.verifyTextures(intent.snapshot)
      if (!intent.originals) {
        intent = { ...intent, stageId: `stage-${randomUUID()}` }
        operation = await this.update(operation, 'rendering', intent, { completedFrames: 0 })
        const directory = await this.files.create(intent.stageId!)
        const rendered = await d.render(intent.snapshot, directory, active.abort.signal, async (progress) => {
          operation = await this.update(operation, progress.state, intent, { completedFrames: progress.completedFrames })
        })
        // Render adapters cannot substitute another task's file or a renderer path.
        if (rendered.originalPath !== this.files.path(intent.stageId!, intent.snapshot.kind === 'video' ? 'original.mp4' : 'original.png') || rendered.thumbnailPath !== this.files.path(intent.stageId!, 'thumbnail.png')) throw new DirectorInputError('director_stage_invalid', 'The rendered output did not belong to this export stage.')
        active.abort.signal.throwIfAborted()
        const original = await d.managed.importFile(rendered.originalPath, { ownerOperationId: active.id, originalName: `${intent.snapshot.scene.title.slice(0, 200)}.${intent.snapshot.kind === 'video' ? 'mp4' : 'png'}`, signal: active.abort.signal })
        const thumbnail = await d.managed.importFile(rendered.thumbnailPath, { ownerOperationId: active.id, originalName: 'Director-thumbnail.png', signal: active.abort.signal })
        intent = { ...intent, originals: { contentId: original.content.id, thumbnailId: thumbnail.content.id } }
        operation = await this.update(operation, 'verifying', intent, { completedFrames: intent.snapshot.frameCount })
      }
      active.abort.signal.throwIfAborted()
      active.publishing = true
      operation = await this.publish(operation, intent)
    } catch (error) {
      const code = error instanceof DirectorInputError ? error.code : active.abort.signal.aborted ? this.stopped ? 'director_export_interrupted' : 'director_export_cancelled' : 'director_export_failed'
      mayClean = code !== 'director_render_cleanup_failed'
      // A lost reply from the atomic library/source transaction is recoverable.
      // Keep the publishing record, never claim that a committed output was cancelled.
      if (active.publishing) {
        try { const existing = await d.store.workbench({ type: 'getDirectorOutput', input: { exportId: active.id } }); if (existing) { operation = await this.publish(await this.require(active.id), intent); return } } catch { d.reportFailure?.('director_publication_acknowledgement_pending'); return }
      }
      const state = this.stopped ? 'interrupted' : active.abort.signal.aborted ? 'cancelled' : 'failed'
      operation = await this.update(await this.require(active.id), state, intent, { errorCode: code })
    } finally {
      if (intent.stageId && mayClean) await this.files.clean(intent.stageId).catch(() => d.reportFailure?.('director_stage_cleanup_pending'))
    }
  }
  private async publish(operation: WorkbenchOperation, intent: DirectorExportIntent): Promise<WorkbenchOperation> {
    if (!intent.originals) throw new DirectorInputError('director_output_invalid', 'The verified original receipt is missing.')
    const d = this.dependencies, original = await d.managed.resolve(intent.originals.contentId), thumbnail = await d.managed.resolve(intent.originals.thumbnailId)
    if (original.content.contentKind !== intent.snapshot.kind || thumbnail.content.contentKind !== 'image') throw new DirectorInputError('director_output_invalid', 'The output original or preview kind does not match the frozen export.')
    operation = await this.update(operation, 'publishing', intent)
    const entry = await d.store.workbench({ type: 'publishDirectorOutput', input: { exportId: operation.id, contentId: original.content.id, snapshot: intent.snapshot } })
    await d.store.workbench({ type: 'retainContentRoot', input: { ownerKind: 'scene', ownerId: `director-preview:${workbenchFingerprint(operation.id)}`, referenceId: 'thumbnail', contentId: thumbnail.content.id } })
    operation = await this.update(operation, 'completed', intent, { completedFrames: intent.snapshot.frameCount, entryId: entry.id, contentId: original.content.id, previewUrl: managedContentUrl(original.content.id), thumbnailUrl: managedContentUrl(thumbnail.content.id), videoSha256: original.content.sha256 })
    try { d.libraryChanged() } catch { d.reportFailure?.('director_library_listener_failed') }
    await d.store.workbench({ type: 'replaceRoots', input: { ownerKind: 'operation', ownerId: operation.id, roots: [] } }).catch(() => d.reportFailure?.('director_export_retention_cleanup_pending'))
    return operation
  }
  private async recover(): Promise<void> {
    // No renderer/encoder is started during recovery. Only an already committed
    // publication is acknowledged; all other active attempts become explicit interruptions.
    for (const state of RUNNING) {
      const seen = new Set<string>()
      for (;;) {
        const operations = await this.dependencies.store.workbench({ type: 'listOperations', input: { kinds: ['director_render'], state, limit: 500 } })
        const pending = operations.filter((operation) => !seen.has(operation.id))
        if (!pending.length) break
        for (const operation of pending) {
          seen.add(operation.id)
          const intent = this.intent(operation), output = await this.dependencies.store.workbench({ type: 'getDirectorOutput', input: { exportId: operation.id } })
          if (output && intent.originals) { try { await this.publish(operation, intent) } catch { this.dependencies.reportFailure?.('director_publication_recovery_pending') } }
          else await this.update(operation, 'interrupted', intent, { errorCode: 'director_export_interrupted' })
          if (intent.stageId) await this.files.clean(intent.stageId).catch(() => this.dependencies.reportFailure?.('director_stage_cleanup_pending'))
        }
      }
    }
  }
  private async require(exportId: string): Promise<WorkbenchOperation> {
    directorOperationId(exportId)
    const operation = await this.dependencies.store.workbench({ type: 'getOperation', input: { id: exportId } })
    if (!operation || operation.kind !== 'director_render') throw new DirectorInputError('director_export_unavailable', 'The requested export record is unavailable.')
    return operation
  }
  private fingerprint(intent: DirectorExportIntent): string { return workbenchFingerprint({ request: intent.request, snapshot: intent.snapshot, retryOf: intent.retryOf ?? null }) }
  private intent(operation: WorkbenchOperation): DirectorExportIntent {
    const value = directorRecord(operation.privateData, ['version', 'request', 'snapshot', 'retryOf', 'stageId', 'originals'])
    if (value.version !== 1) throw new DirectorInputError('director_export_record_invalid', 'The export record is unsupported.')
    const request = parseDirectorExportRequest(value.request), snapshot = parseDirectorRenderSnapshot(value.snapshot)
    if (directorExportOperationId(request.operationId) !== operation.id || snapshot.sceneId !== request.sceneId || snapshot.sceneRevision !== request.expectedRevision) throw new DirectorInputError('director_export_record_invalid', 'The export record has inconsistent source identities.')
    const intent: DirectorExportIntent = { version: 1, request, snapshot,
      ...(value.retryOf === undefined ? {} : { retryOf: directorOperationId(value.retryOf) }),
      ...(value.stageId === undefined ? {} : { stageId: directorIdentity(value.stageId) }),
      ...(value.originals === undefined ? {} : { originals: (() => { const originals = directorRecord(value.originals, ['contentId', 'thumbnailId']); if (typeof originals.contentId !== 'string' || !/^[a-f0-9]{64}\.(png|mp4)$/u.test(originals.contentId) || typeof originals.thumbnailId !== 'string' || !/^[a-f0-9]{64}\.png$/u.test(originals.thumbnailId)) throw new DirectorInputError('director_output_invalid', 'The retained original identity is invalid.'); return { contentId: originals.contentId, thumbnailId: originals.thumbnailId } })() }),
    }
    if (intent.stageId) this.files.path(intent.stageId, 'original.mp4')
    if (operation.fingerprint !== this.fingerprint(intent)) throw new DirectorInputError('director_export_record_invalid', 'The frozen export record failed its fingerprint check.')
    return intent
  }
  private public(operation: WorkbenchOperation): DirectorExport {
    const value = operation.publicResult
    if (!value || typeof value !== 'object' || Array.isArray(value) || (value as DirectorExport).id !== operation.id || ![...RUNNING, 'completed', 'failed', 'cancelled', 'interrupted'].includes(operation.state)) throw new DirectorInputError('director_export_record_invalid', 'The export status record is invalid.')
    return { ...(value as DirectorExport), state: operation.state as DirectorExportState, revision: operation.revision, createdAt: operation.createdAt, updatedAt: operation.updatedAt }
  }
  private async update(operation: WorkbenchOperation, state: DirectorExportState, intent: DirectorExportIntent, patch: Partial<DirectorExport> = {}): Promise<WorkbenchOperation> {
    const { errorCode: _previousError, ...value } = this.public(operation)
    const saved = await this.dependencies.store.workbench({ type: 'updateOperation', input: { id: operation.id, expectedRevision: operation.revision, state, privateData: intent, publicResult: { ...value, ...patch, state, revision: operation.revision + 1, updatedAt: new Date().toISOString() } } })
    this.changed(intent.snapshot.sceneId); return saved
  }
  private changed(sceneId: string): void { try { this.dependencies.changed(sceneId) } catch { this.dependencies.reportFailure?.('director_listener_failed') } }
  private exclusive<T>(action: () => Promise<T>): Promise<T> { const task = this.gate.catch(() => {}).then(action); this.gate = task; return task }
  private assertOpen(): void { if (this.stopped) throw new DirectorInputError('director_runtime_closing', 'The director export service is closing.') }
}
