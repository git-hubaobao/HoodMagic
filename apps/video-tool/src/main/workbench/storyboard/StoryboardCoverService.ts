import { createHash } from 'node:crypto'
import type { StartGenerationCommand } from '@hoodmagic/generation-core'
import type { StoryboardApi, StoryboardCellAddress, StoryboardCoverRequest, StoryboardCoverResult } from '../../../shared/workbench/storyboardContracts'
import { parseStoryboardAddress, StoryboardInputError, storyboardIdentity, storyboardInteger, storyboardRecord } from '../../../shared/workbench/storyboardValidation'
import type { AudioSharedExecutionServices } from '../../features/generation/audio/audioGenerationComposition'
import { audioAdapterModelFromRuntimeBinding } from '../../features/generation/audio/AudioProviderAdapter'
import { MiniMaxCoverPreprocessService } from '../../features/generation/audio/MiniMaxCoverPreprocessService'
import { MiniMaxCoverSession } from '../../features/generation/audio/MiniMaxCoverSession'
import type { WorkbenchOperation, WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { StoryboardCellInvocationFactory } from './StoryboardCellInvocationFactory'

type Invocation = Pick<StartGenerationCommand, 'owner' | 'workflowId' | 'nodeId' | 'mediaKind' | 'inputSnapshot' | 'configurationSnapshot' | 'expectedNodeRevision'>
type Ready = { target: StoryboardCellAddress; modelConfigId: string; providerConnectionId: string; reference: string; featureId: string; expiresAt: number }
const journalId = (operationId: string) => 'storyboard-cover:' + createHash('sha256').update(operationId).digest('hex')
const sameOwner = (a: StoryboardCellAddress, b: StoryboardCellAddress) => a.bookId === b.bookId && a.rowId === b.rowId && a.columnId === b.columnId && a.cellId === b.cellId
const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

/** Native cell authoring. Temporary supplier features never enter IPC, draft JSON or portable projects. */
export class StoryboardCoverService {
  private readonly active = new Map<string, { fingerprint: string; controller: AbortController; task: Promise<StoryboardCoverResult> }>()
  private readonly ready = new Map<string, Ready>()
  private readonly cover: MiniMaxCoverPreprocessService
  private initialization: Promise<void> | undefined
  private stopped = false
  constructor(private readonly d: Readonly<{ store: WorkbenchStorePort; factory: StoryboardCellInvocationFactory; shared: AudioSharedExecutionServices; now?: () => number; reportFailure?(code: string): void }>) {
    this.cover = new MiniMaxCoverPreprocessService({ httpClient: d.shared.httpClient, resolveReferences: d.shared.resolveReferences })
  }
  initialize(): Promise<void> {
    if (!this.initialization) {
      const task = this.recover()
      this.initialization = task
      void task.catch(() => { if (this.initialization === task) this.initialization = undefined })
    }
    return this.initialization
  }
  readonly prepare: StoryboardApi['prepareStoryboardCover'] = value => {
    if (this.stopped) return Promise.reject(new StoryboardInputError('storyboard_cover_unavailable', 'The cover helper is closing.'))
    const raw = storyboardRecord(value, ['operationId', 'target', 'expectedDraftRevision'])
    const request: StoryboardCoverRequest = { operationId: storyboardIdentity(raw.operationId), target: parseStoryboardAddress(raw.target), expectedDraftRevision: storyboardInteger(raw.expectedDraftRevision) }
    const fingerprint = workbenchFingerprint(request), pending = this.active.get(request.operationId)
    if (pending) {
      if (pending.fingerprint !== fingerprint) return Promise.reject(new StoryboardInputError('storyboard_command_conflict', 'The helper operation belongs to a different cell or draft.'))
      return pending.task
    }
    const controller = new AbortController()
    const task = this.initialize().then(() => this.run(request, controller.signal)).finally(() => this.active.delete(request.operationId))
    this.active.set(request.operationId, { fingerprint, controller, task })
    return task
  }
  async bindForSubmission(invocation: Invocation, canvas?: { binding: import('./StoryboardStoreContracts').StoryboardCanvasBinding; assetId?: string }): Promise<void> {
    const selected = invocation.inputSnapshot.coverPreparationOperationId
    if (selected === undefined) return
    await this.initialize()
    const id = storyboardIdentity(selected), owner = invocation.owner
    if (!owner || owner.kind !== 'storyboard' || invocation.mediaKind !== 'audio') throw new StoryboardInputError('generation_owner_invalid', 'Cover preparation belongs to its originating cell.')
    const feature = this.ready.get(id)
    if (!feature || feature.expiresAt <= this.now()) {
      this.ready.delete(id)
      await this.release(journalId(id))
      throw new StoryboardInputError('storyboard_cover_expired', 'The cover preparation expired or the app restarted. Preprocess the song again before generating.')
    }
    const receipt = await this.d.store.workbench({ type: 'getOperation', input: { id: journalId(id) } })
    if (!receipt || receipt.state !== 'completed') throw new StoryboardInputError('storyboard_cover_receipt_unavailable', 'The selected cover preparation has no confirmed receipt.')
    const references = invocation.inputSnapshot.references
    const reference = Array.isArray(references) ? MiniMaxCoverSession.reference(references as readonly Record<string, unknown>[]) : undefined
    if (!sameOwner(feature.target, owner) || invocation.nodeId !== owner.cellId || feature.modelConfigId !== invocation.configurationSnapshot.modelConfigId || feature.providerConnectionId !== invocation.configurationSnapshot.providerConnectionId || feature.reference !== reference || invocation.configurationSnapshot.adapterId !== 'minimax.music' || invocation.configurationSnapshot.upstreamModel !== 'music-cover') throw new StoryboardInputError('storyboard_cover_changed', 'The cover cell, model, connection or reference changed. Preprocess the song again.')
    const creation = invocation.inputSnapshot.creation
    if (!record(creation) || creation.intent !== 'music' || creation.instrumental !== false || creation.musicInputMode !== 'lyrics' || typeof creation.lyrics !== 'string' || creation.lyrics.trim().length < 10 || creation.lyrics.length > 1000) throw new StoryboardInputError('storyboard_cover_lyrics_required', 'Review the extracted lyrics (10–1000 characters) before generating the prepared cover.')
    const identity = { workflowId: invocation.workflowId, nodeId: invocation.nodeId, modelConfigId: feature.modelConfigId, providerConnectionId: feature.providerConnectionId, reference: feature.reference }
    if (canvas) {
      if (!canvas.assetId) throw new StoryboardInputError('storyboard_cover_changed', 'The original cover asset is unavailable.')
      identity.workflowId = canvas.binding.workflowId
      identity.nodeId = canvas.binding.nodeId
      identity.reference = `asset:${canvas.assetId}:${feature.reference.split(':').at(-1)}`
    }
    this.d.shared.coverSessions.save(identity, feature.featureId, feature.expiresAt)
    if (this.d.shared.coverSessions.confirm(identity, canvas?.binding.workflowRevision ?? invocation.expectedNodeRevision) !== 'confirmed') throw new StoryboardInputError('storyboard_cover_expired', 'The cover preparation expired before submission.')
  }
  async dispose(): Promise<void> {
    this.stopped = true
    for (const item of this.active.values()) item.controller.abort()
    await Promise.allSettled([...this.active.values()].map(item => item.task))
    await this.initialization?.catch(() => {})
    await Promise.all([...this.ready.keys()].map(id => this.release(journalId(id))))
    this.ready.clear()
  }
  private async run(request: StoryboardCoverRequest, signal: AbortSignal): Promise<StoryboardCoverResult> {
    const id = journalId(request.operationId), fingerprint = workbenchFingerprint(request)
    let operation = await this.d.store.workbench({ type: 'getOperation', input: { id } })
    if (operation) {
      if (operation.kind !== 'storyboard_cover' || operation.fingerprint !== fingerprint) throw new StoryboardInputError('storyboard_command_conflict', 'The helper identity is already bound to a different request.')
      if (operation.state !== 'completed') throw new StoryboardInputError(operation.state === 'expired' ? 'storyboard_cover_expired' : 'storyboard_cover_outcome_unknown', 'The original helper outcome is preserved. A new operation requires an explicit action.')
      const result = operation.publicResult
      if (!record(result) || result.operationId !== request.operationId || !record(result.target) || !sameOwner(result.target as StoryboardCellAddress, request.target) || result.draftRevision !== request.expectedDraftRevision || result.state !== 'ready') throw new StoryboardInputError('storyboard_cover_receipt_invalid', 'The cover receipt is damaged and has been preserved.')
      if (!this.ready.has(request.operationId) || this.ready.get(request.operationId)!.expiresAt <= this.now()) throw new StoryboardInputError('storyboard_cover_expired', 'Preprocess the song again to obtain a current cover preparation.')
      return result as unknown as StoryboardCoverResult
    }
    try {
      signal.throwIfAborted()
      const prepared = await this.d.factory.prepareCover(request.target)
      const cell = prepared.dependencyGuard.cells?.find(item => item.cellId === request.target.cellId)
      if (cell?.expectedDraftRevision !== request.expectedDraftRevision) throw new StoryboardInputError('storyboard_draft_conflict', 'The audio cell changed before preprocessing.')
      const modelId = storyboardIdentity(prepared.configurationSnapshot.modelConfigId)
      const binding = await this.d.shared.resolveRuntimeBinding(modelId), model = audioAdapterModelFromRuntimeBinding(binding)
      if (model.adapterId !== 'minimax.music' || model.upstreamModel !== 'music-cover' || prepared.configurationSnapshot.providerConnectionId !== model.providerConnectionId || prepared.configurationSnapshot.contractVersion !== model.contractVersion) throw new StoryboardInputError('storyboard_cover_unavailable', 'The exact cover model binding changed.')
      const references = prepared.inputSnapshot.references
      const reference = Array.isArray(references) ? MiniMaxCoverSession.reference(references as readonly Record<string, unknown>[]) : undefined
      if (!reference) throw new StoryboardInputError('storyboard_cover_reference_required', 'Cover preprocessing requires one available audio original.')
      await this.prune()
      operation = await this.d.store.workbench({ type: 'beginOperation', input: { id, kind: 'storyboard_cover', fingerprint, state: 'prepared', privateData: { request, contextToken: prepared.contextToken }, publicResult: {} } })
      await this.d.store.workbench({ type: 'replaceRoots', input: { ownerKind: 'operation', ownerId: id, roots: prepared.contentIds.map((contentId, index) => ({ contentId, referenceId: 'cover-reference:' + index })) } })
      const latest = await this.d.factory.prepareCover(request.target)
      if (latest.contextToken !== prepared.contextToken) throw new StoryboardInputError('storyboard_draft_conflict', 'The audio cell or reference changed before preprocessing.')
      signal.throwIfAborted()
      // The journal crosses submitting before the single external call. Unknown/lost acknowledgements never re-POST.
      operation = await this.update(operation, 'submitting', {})
      const response = await this.cover.preprocess({ binding, model, requestId: request.operationId, workflowId: request.target.bookId, nodeId: request.target.cellId, workflowRevision: request.expectedDraftRevision, input: { references }, signal,
        recordUsage: async metrics => { if (metrics.length && operation) operation = await this.d.store.workbench({ type: 'updateOperation', input: { id, expectedRevision: operation.revision, state: operation.state, publicResult: operation.publicResult, privateData: { ...(record(operation.privateData) ? operation.privateData : {}), usageMetrics: metrics } } }) },
      })
      signal.throwIfAborted()
      const result: StoryboardCoverResult = { operationId: request.operationId, target: request.target, draftRevision: request.expectedDraftRevision, state: 'ready', ...(response.formattedLyrics ? { lyrics: response.formattedLyrics } : {}) }
      this.ready.set(request.operationId, { target: request.target, modelConfigId: model.id, providerConnectionId: model.providerConnectionId, reference, featureId: response.coverFeatureId, expiresAt: this.now() + 24 * 60 * 60 * 1000 })
      await this.update(operation, 'completed', result)
      return result
    } catch (error) {
      if (operation) {
        const saved = await this.d.store.workbench({ type: 'getOperation', input: { id } }).catch(() => undefined)
        if (saved?.state === 'completed' && this.ready.has(request.operationId)) return saved.publicResult as StoryboardCoverResult
        // Aborting the local wait cannot confirm cancellation of an already submitted POST.
        const state = operation.state === 'submitting' ? 'submission_unknown' : signal.aborted ? 'cancelled' : 'failed'
        await this.update(operation, state, { code: error instanceof StoryboardInputError ? error.code : 'storyboard_cover_outcome_unknown' }).catch(() => this.d.reportFailure?.('storyboard_cover_receipt_pending'))
      }
      this.ready.delete(request.operationId)
      await this.release(id)
      if (error instanceof StoryboardInputError) throw error
      throw new StoryboardInputError('storyboard_cover_outcome_unknown', 'The cover preprocessing outcome is unconfirmed. The original operation will not be submitted again automatically.')
    }
  }
  private update(operation: WorkbenchOperation, state: string, publicResult: unknown) {
    return this.d.store.workbench({ type: 'updateOperation', input: { id: operation.id, expectedRevision: operation.revision, privateData: operation.privateData, state, publicResult } })
  }
  private now() { return this.d.now?.() ?? Date.now() }
  private release(id: string) { return this.d.store.workbench({ type: 'replaceRoots', input: { ownerKind: 'operation', ownerId: id, roots: [] } }).catch(() => this.d.reportFailure?.('storyboard_cover_retention_pending')) }
  private async prune() {
    for (const [id, feature] of this.ready) if (feature.expiresAt <= this.now()) { this.ready.delete(id); await this.release(journalId(id)) }
    if (this.ready.size >= 100) throw new StoryboardInputError('storyboard_cover_limit', 'Too many temporary cover preparations are open. Restart or wait for existing preparations to expire.')
  }
  private async recover() {
    for (const state of ['prepared', 'submitting', 'completed']) for (;;) {
      const operations = await this.d.store.workbench({ type: 'listOperations', input: { kinds: ['storyboard_cover'], state, limit: 500 } })
      if (!operations.length) break
      for (const operation of operations) {
        if (!/^storyboard-cover:[a-f0-9]{64}$/u.test(operation.id)) throw new StoryboardInputError('storyboard_cover_receipt_invalid', 'The cover journal retention identity is invalid.')
        await this.update(operation, state === 'completed' ? 'expired' : state === 'submitting' ? 'submission_unknown' : 'cancelled', operation.publicResult)
        await this.release(operation.id)
      }
    }
  }
}
