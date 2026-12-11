import { projectAuxiliaryOperation, publishAuxiliaryUsage } from '../../usage/AuxiliaryUsage'
import type { CanonicalUsageMetric } from '../../../shared/usage/canonicalUsageTypes'
import { createHash } from 'node:crypto'
import type { GenerationRun, StartGenerationCommand } from '@hoodmagic/generation-core'
import type { ChatAudioAuxiliaryRequest, ChatAudioCoverResult, ChatAudioLyricsResult } from '../../../shared/workbench/chatAudio'
import { chatAudioIdentity, chatAudioRevision } from '../../../shared/workbench/chatAudioValidation'
import { libraryRecord, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { AudioSharedExecutionServices } from '../../features/generation/audio/audioGenerationComposition'
import { audioAdapterModelFromRuntimeBinding } from '../../features/generation/audio/AudioProviderAdapter'
import { MiniMaxLyricsService } from '../../features/generation/audio/MiniMaxLyricsService'
import { MiniMaxCoverPreprocessService } from '../../features/generation/audio/MiniMaxCoverPreprocessService'
import { MiniMaxCoverSession } from '../../features/generation/audio/MiniMaxCoverSession'
import type { WorkbenchOperation, WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { ChatAudioService } from './ChatAudioService'

type Kind = 'lyrics' | 'cover'
type Result = ChatAudioLyricsResult | ChatAudioCoverResult
type Active = { workspaceItemId: string; controller: AbortController; promise: Promise<Result> }
type ReadyCover = { workspaceItemId: string; executionScopeId: string; modelConfigId: string; providerConnectionId: string; reference: string; featureId: string; expiresAt: number; targets: Set<string> }
type Invocation = Pick<StartGenerationCommand, 'owner' | 'workflowId' | 'nodeId' | 'mediaKind' | 'inputSnapshot' | 'configurationSnapshot' | 'expectedNodeRevision'>
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
export const chatAudioAuxiliaryId = (operationId: string) => `chat-audio-aux:${hash(operationId)}`

/** Explicit paid helper actions. A repeated operation observes a durable receipt, never blindly re-POSTs. */
export class ChatAudioAuxiliaryService {
  private readonly active = new Map<string, Active>()
  private readonly ready = new Map<string, ReadyCover>()
  private readonly lyrics: MiniMaxLyricsService
  private readonly cover: MiniMaxCoverPreprocessService
  private stopped = false
  private initialized: Promise<void> | undefined
  constructor(readonly dependencies: Readonly<{ audio: ChatAudioService; shared: AudioSharedExecutionServices; store: WorkbenchStorePort; now?: () => number; reportFailure?(code: string): void }>) {
    this.lyrics = new MiniMaxLyricsService({ httpClient: dependencies.shared.httpClient })
    this.cover = new MiniMaxCoverPreprocessService({ httpClient: dependencies.shared.httpClient, resolveReferences: dependencies.shared.resolveReferences })
  }
  initialize(): Promise<void> {
    if (!this.initialized) {
      const task = this.recoverInterrupted()
      this.initialized = task
      void task.catch(() => { if (this.initialized === task) this.initialized = undefined })
    }
    return this.initialized
  }

  generateLyrics(input: ChatAudioAuxiliaryRequest): Promise<ChatAudioLyricsResult> { return this.execute('lyrics', input) as Promise<ChatAudioLyricsResult> }
  prepareCover(input: ChatAudioAuxiliaryRequest): Promise<ChatAudioCoverResult> { return this.execute('cover', input) as Promise<ChatAudioCoverResult> }

  async cancel(input: { operationId: string; workspaceItemId: string }): Promise<void> {
    if (!libraryRecord(input) || Object.keys(input).some((key) => !['operationId', 'workspaceItemId'].includes(key))) throw new WorkbenchInputError('invalid_chat_audio_request', 'The auxiliary cancellation target is invalid.')
    const operationId = chatAudioIdentity(input.operationId), workspaceItemId = chatAudioIdentity(input.workspaceItemId)
    const active = this.active.get(operationId)
    if (active) {
      if (active.workspaceItemId !== workspaceItemId) throw new WorkbenchInputError('generation_owner_invalid', 'This helper operation belongs to another Chat.')
      active.controller.abort()
    }
    const operation = await this.dependencies.store.workbench({ type: 'getOperation', input: { id: chatAudioAuxiliaryId(operationId) } })
    if (operation && (!libraryRecord(operation.privateData) || !libraryRecord(operation.privateData.request) || operation.privateData.request.workspaceItemId !== workspaceItemId)) throw new WorkbenchInputError('generation_owner_invalid', 'This helper receipt belongs to another Chat.')
    const feature = this.ready.get(operationId)
    if (feature) {
      if (feature.workspaceItemId !== workspaceItemId) throw new WorkbenchInputError('generation_owner_invalid', 'This preparation belongs to another Chat.')
      for (const nodeId of feature.targets) this.dependencies.shared.coverSessions.remove({ workflowId: feature.executionScopeId, nodeId }, feature.featureId)
      this.ready.delete(operationId)
      await this.releaseRoot(chatAudioAuxiliaryId(operationId))
      if (operation?.state === 'completed') await this.update(operation, 'cancelled', operation.publicResult)
    }
  }

  async bindForSubmission(invocation: Invocation): Promise<void> {
    this.assertOpen()
    const id = invocation.inputSnapshot.coverPreparationOperationId
    if (id === undefined) return // One-step cover is a separate, explicit valid choice.
    const operationId = chatAudioIdentity(id), owner = invocation.owner
    if (!owner || owner.kind !== 'chat' || invocation.mediaKind !== 'audio') throw new WorkbenchInputError('generation_owner_invalid', 'Cover preparation requires its originating Chat owner.')
    await this.dependencies.audio.owners.assertChat(owner.workspaceItemId)
    const feature = this.ready.get(operationId)
    if (!feature || feature.expiresAt <= this.now()) {
      this.ready.delete(operationId)
      await this.releaseRoot(chatAudioAuxiliaryId(operationId))
      throw new WorkbenchInputError('chat_audio_cover_expired', 'The selected cover preparation expired or the app restarted. Prepare the reference again, or explicitly choose one-step generation.')
    }
    const receipt = await this.dependencies.store.workbench({ type: 'getOperation', input: { id: chatAudioAuxiliaryId(operationId) } })
    if (!receipt || receipt.state !== 'completed' || !libraryRecord(receipt.privateData) || !libraryRecord(receipt.privateData.request) || receipt.privateData.request.workspaceItemId !== owner.workspaceItemId) throw new WorkbenchInputError('chat_audio_cover_receipt_unavailable', 'The selected cover preparation has no confirmed receipt.')
    const references = invocation.inputSnapshot.references
    const reference = Array.isArray(references) ? MiniMaxCoverSession.reference(references as readonly Record<string, unknown>[]) : undefined
    if (feature.workspaceItemId !== owner.workspaceItemId || feature.executionScopeId !== invocation.workflowId || feature.modelConfigId !== invocation.configurationSnapshot.modelConfigId || feature.providerConnectionId !== invocation.configurationSnapshot.providerConnectionId || feature.reference !== reference) throw new WorkbenchInputError('chat_audio_cover_changed', 'The selected preparation belongs to different content, model, connection or Chat.')
    const identity = { workflowId: invocation.workflowId, nodeId: invocation.nodeId, modelConfigId: feature.modelConfigId, providerConnectionId: feature.providerConnectionId, reference: feature.reference }
    this.dependencies.shared.coverSessions.save(identity, feature.featureId, feature.expiresAt)
    if (this.dependencies.shared.coverSessions.confirm(identity, invocation.expectedNodeRevision) !== 'confirmed') throw new WorkbenchInputError('chat_audio_cover_expired', 'The cover confirmation expired before submission.')
    feature.targets.add(invocation.nodeId)
  }
  async bindForRetry(run: GenerationRun): Promise<void> { await this.bindForSubmission(run) }

  async dispose(): Promise<void> {
    this.stopped = true
    for (const item of this.active.values()) item.controller.abort()
    await Promise.allSettled([...this.active.values()].map((item) => item.promise))
    // Already accepted audio may still be draining. Leave its exact one-shot session
    // available until the shared executor stops; no new helper can start after this point.
    await this.initialized?.catch(() => {})
    await Promise.all([...this.ready.keys()].map((id) => this.releaseRoot(chatAudioAuxiliaryId(id))))
    this.ready.clear()
  }

  private execute(kind: Kind, value: ChatAudioAuxiliaryRequest): Promise<Result> {
    this.assertOpen()
    const request = this.request(value)
    const pending = this.active.get(request.operationId)
    if (pending) {
      if (pending.workspaceItemId !== request.workspaceItemId) return Promise.reject(new WorkbenchInputError('operation_conflict', 'This helper operation belongs to another Chat.'))
      // A changed draft or helper kind must not attach itself to the same in-flight call.
      return pending.promise.then(async (result) => { await this.requireReceipt(kind, request); return result })
    }
    const controller = new AbortController()
    const task = Promise.resolve().then(() => this.initialize()).then(() => this.run(kind, request, controller.signal)).finally(() => { this.active.delete(request.operationId) })
    this.active.set(request.operationId, { workspaceItemId: request.workspaceItemId, controller, promise: task })
    return task
  }
  private async run(kind: Kind, request: ChatAudioAuxiliaryRequest, signal: AbortSignal): Promise<Result> {
    const d = this.dependencies, id = chatAudioAuxiliaryId(request.operationId)
    let operation = await this.requireReceipt(kind, request)
    if (operation && operation.state !== 'prepared') return this.previousResult(kind, request, operation)
    const state = await d.audio.owners.state(request.workspaceItemId)
    if (state.draft.revision !== request.expectedDraftRevision || state.draft.draft.mode !== 'music') throw new WorkbenchInputError('chat_audio_draft_conflict', 'The music draft changed before the helper action started.')
    const active = state.draft.draft.music
    if (!active.modelConfigId) throw new WorkbenchInputError('chat_audio_model_required', 'Choose a compatible music model first.')
    const binding = await d.audio.dependencies.factory.dependencies.resolveBinding(active.modelConfigId)
    const model = audioAdapterModelFromRuntimeBinding(binding)
    if (model.adapterId !== 'minimax.music' || (kind === 'lyrics' ? !['music-3.0', 'music-2.6'].includes(model.upstreamModel) : model.upstreamModel !== 'music-cover')) throw new WorkbenchInputError('chat_audio_helper_unavailable', 'This model does not support the selected helper action.')
    if (kind === 'lyrics' && (!active.prompt.trim() || active.prompt.length > 2000 || active.lyrics.length > 3500)) throw new WorkbenchInputError('chat_audio_lyrics_input_invalid', 'Lyrics generation requires a description of at most 2,000 characters and existing lyrics of at most 3,500 characters.')
    let retained = false
    try {
      signal.throwIfAborted()
      retained = kind === 'cover'
      const references = kind === 'cover' ? await d.audio.dependencies.factory.freezeReferences(state.draft, active, id, signal) : []
      const reference = kind === 'cover' ? MiniMaxCoverSession.reference(references) : undefined
      if (kind === 'cover' && (!reference || active.instrumental)) throw new WorkbenchInputError('chat_audio_cover_reference_required', 'Cover preparation requires one audio original and non-instrumental mode.')
      if (references.length) await d.shared.resolveReferences({ workflowId: state.scope.id, references, referencePolicy: model.capabilities.referencePolicy, adapterId: model.adapterId, signal })
      const identity = { modelConfigId: model.id, providerConnectionId: model.providerConnectionId, adapterId: model.adapterId, upstreamModel: model.upstreamModel, endpointSchemaId: binding.endpointSchemaId, endpointConfig: binding.endpointConfig }
      const contextFingerprint = workbenchFingerprint({ identity, references, prompt: active.prompt, lyrics: active.lyrics })
      if (operation && (!libraryRecord(operation.privateData) || operation.privateData.contextFingerprint !== contextFingerprint)) throw new WorkbenchInputError('chat_audio_helper_target_changed', 'The original helper target changed. Use a new explicit operation instead.')
      operation ??= await d.store.workbench({ type: 'beginOperation', input: { id, kind: kind === 'cover' ? 'chat_audio_cover' : 'chat_audio_lyrics', fingerprint: workbenchFingerprint({ kind: `chat_audio_${kind}`, request }), state: 'prepared', privateData: { kind: `chat_audio_${kind}`, request, contextFingerprint, identity, references }, publicResult: {} } })
      signal.throwIfAborted()
      const latest = await d.audio.owners.state(request.workspaceItemId)
      if (latest.draft.revision !== request.expectedDraftRevision) throw new WorkbenchInputError('chat_audio_draft_conflict', 'The draft changed before the helper could submit.')
      // Persist before entering the provider service, which owns the actual POST.
      // Unknown outcome retries only observe this record; they never recreate the request.
      operation = await this.update(operation, 'submitting', {})
      const providerRequest = { binding, model, requestId: request.operationId, workflowId: state.scope.id, input: { references }, signal, recordUsage: async (metrics: readonly CanonicalUsageMetric[]) => {
        if (!metrics.length || !operation) return
        operation = await this.update({ ...operation, privateData: { ...(operation.privateData as Record<string, unknown>), usageMetrics: metrics } }, operation.state, operation.publicResult)
      } }
      let result: Result
      if (kind === 'lyrics') {
        const response = await this.lyrics.generate(providerRequest, active.lyrics.trim() ? { mode: 'edit', prompt: active.prompt, lyrics: active.lyrics } : { mode: 'write_full_song', prompt: active.prompt })
        result = { operationId: request.operationId, workspaceItemId: request.workspaceItemId, draftRevision: request.expectedDraftRevision, lyrics: response.lyrics }
      } else {
        const response = await this.cover.preprocess(providerRequest)
        signal.throwIfAborted()
        await this.prune()
        this.ready.set(request.operationId, { workspaceItemId: request.workspaceItemId, executionScopeId: state.scope.id, modelConfigId: model.id, providerConnectionId: model.providerConnectionId, reference: reference!, featureId: response.coverFeatureId, expiresAt: this.now() + 24 * 60 * 60 * 1000, targets: new Set() })
        result = { operationId: request.operationId, workspaceItemId: request.workspaceItemId, draftRevision: request.expectedDraftRevision, state: 'ready', ...(response.formattedLyrics ? { lyrics: response.formattedLyrics } : {}) }
      }
      signal.throwIfAborted()
      await this.update(operation, 'completed', result)
      // Return the originating revision, never update the user's next draft here.
      return result
    } catch (error) {
      if (operation && !signal.aborted) {
        const saved = await this.requireReceipt(kind, request).catch(() => undefined)
        if (saved?.state === 'completed') return this.previousResult(kind, request, saved)
      }
      if (operation) {
        const next = signal.aborted ? 'cancelled' : operation.state === 'submitting' ? 'submission_unknown' : 'failed'
        try { await this.update(operation, next, { code: error instanceof WorkbenchInputError ? error.code : signal.aborted ? 'chat_audio_helper_cancelled' : 'chat_audio_helper_outcome_unknown' }) }
        catch { d.reportFailure?.('chat_audio_helper_acknowledgement_pending') }
      }
      this.ready.delete(request.operationId)
      throw error
    } finally {
      if (retained && !this.ready.has(request.operationId)) {
        await this.releaseRoot(id)
      }
    }
  }
  private async requireReceipt(kind: Kind, request: ChatAudioAuxiliaryRequest): Promise<WorkbenchOperation | undefined> {
    const operation = await this.dependencies.store.workbench({ type: 'getOperation', input: { id: chatAudioAuxiliaryId(request.operationId) } })
    if (operation && (operation.kind !== (kind === 'cover' ? 'chat_audio_cover' : 'chat_audio_lyrics') || operation.fingerprint !== workbenchFingerprint({ kind: `chat_audio_${kind}`, request }))) throw new WorkbenchInputError('operation_conflict', 'This operation ID is already bound to a different helper or draft.')
    return operation
  }
  private previousResult(kind: Kind, request: ChatAudioAuxiliaryRequest, operation: WorkbenchOperation): Result {
    if (kind === 'cover' && operation.state === 'expired') throw new WorkbenchInputError('chat_audio_cover_expired', 'The original temporary cover feature expired or the app restarted. A new preparation requires an explicit action.')
    if (operation.state !== 'completed') throw new WorkbenchInputError(operation.state === 'cancelled' ? 'chat_audio_helper_cancelled' : 'chat_audio_helper_outcome_unknown', 'This helper operation did not return a confirmed result. It will not be submitted again automatically.')
    const result = operation.publicResult
    if (!libraryRecord(result) || result.operationId !== request.operationId || result.workspaceItemId !== request.workspaceItemId || result.draftRevision !== request.expectedDraftRevision) throw new WorkbenchInputError('chat_audio_helper_receipt_invalid', 'The original helper receipt is damaged and has been preserved.')
    if (kind === 'cover') {
      const feature = this.ready.get(request.operationId)
      if (!feature || feature.expiresAt <= this.now()) throw new WorkbenchInputError('chat_audio_cover_expired', 'The original temporary cover feature expired or the app restarted. A new preparation requires a new explicit operation.')
      if (result.state !== 'ready') throw new WorkbenchInputError('chat_audio_helper_receipt_invalid', 'The original cover receipt is invalid.')
    } else if (typeof result.lyrics !== 'string') throw new WorkbenchInputError('chat_audio_helper_receipt_invalid', 'The original lyrics receipt is invalid.')
    return result as unknown as Result
  }
  private request(value: unknown): ChatAudioAuxiliaryRequest {
    if (!libraryRecord(value) || Object.keys(value).some((key) => !['operationId', 'workspaceItemId', 'expectedDraftRevision'].includes(key))) throw new WorkbenchInputError('invalid_chat_audio_request', 'The helper request is invalid.')
    return { operationId: chatAudioIdentity(value.operationId), workspaceItemId: chatAudioIdentity(value.workspaceItemId), expectedDraftRevision: chatAudioRevision(value.expectedDraftRevision) }
  }
  private async update(operation: WorkbenchOperation, state: string, publicResult: unknown) {
    const data = libraryRecord(operation.privateData) ? operation.privateData : {}
    const privateData = { ...data,
      ...(state === 'submitting' && !data.usageAcceptedAt ? { usageAcceptedAt: new Date(this.now()).toISOString() } : {}),
      ...(state === 'completed' && !data.usageCompletedAt ? { usageCompletedAt: new Date(this.now()).toISOString() } : {}),
    }
    const saved = await this.dependencies.store.workbench({ type: 'updateOperation', input: { id: operation.id, expectedRevision: operation.revision, state, privateData, publicResult } })
    const usage = projectAuxiliaryOperation(saved)
    // SQLite operation is authoritative; usage refresh repairs a failed secondary projection.
    if (usage) await publishAuxiliaryUsage(usage).catch(() => this.dependencies.reportFailure?.('auxiliary_usage_projection_pending'))
    return saved
  }
  private now(): number { return this.dependencies.now?.() ?? Date.now() }
  private async prune(): Promise<void> {
    for (const [id, feature] of this.ready) if (feature.expiresAt <= this.now()) { this.ready.delete(id); await this.releaseRoot(chatAudioAuxiliaryId(id)) }
    if (this.ready.size >= 100) throw new WorkbenchInputError('chat_audio_cover_limit', 'Too many temporary cover preparations are open. Cancel an unused preparation first.')
  }
  private async releaseRoot(ownerId: string): Promise<void> {
    await this.dependencies.store.workbench({ type: 'replaceRoots', input: { ownerKind: 'operation', ownerId, roots: [] } }).catch(() => this.dependencies.reportFailure?.('chat_audio_helper_retention_cleanup_pending'))
  }
  private async recoverInterrupted(): Promise<void> {
    for (const state of ['prepared', 'submitting', 'completed'] as const) {
      for (;;) {
        const operations = await this.dependencies.store.workbench({ type: 'listOperations', input: { kinds: state === 'completed' ? ['chat_audio_cover'] : ['chat_audio_cover', 'chat_audio_lyrics'], state, limit: 500 } })
        if (!operations.length) break
        for (const operation of operations) {
          // Only this helper's exact operation roots can be released. Do not infer
          // paths or delete a blob from a damaged private journal.
          if (!/^chat-audio-aux:[a-f0-9]{64}$/u.test(operation.id)) throw new WorkbenchInputError('chat_audio_helper_receipt_invalid', 'A helper operation has an invalid retention identity.')
          await this.update(operation, state === 'completed' ? 'expired' : state === 'submitting' ? 'submission_unknown' : 'cancelled', operation.publicResult)
          await this.releaseRoot(operation.id)
        }
      }
    }
  }
  private assertOpen(): void { if (this.stopped) throw new WorkbenchInputError('runtime_closing', 'The audio helper is closing.'); if (!this.dependencies.audio.dependencies.enabled()) throw new WorkbenchInputError('chat_audio_disabled', 'Audio generation is disabled.') }
}
