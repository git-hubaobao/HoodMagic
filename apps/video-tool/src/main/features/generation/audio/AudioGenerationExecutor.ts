import { AudioAssociatedVideoStore } from './AudioAssociatedVideoStore'
import { audioBindingFingerprint } from './AudioBindingScope'
import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { AudioResultReceiptStore } from './AudioResultReceiptStore'
import { materializeBailianAudioResult } from './AudioProtocolTransport'
import { normalizeBailianWav } from './BailianWavNormalizer'
import { recordCanonicalUsageReceipt } from '../../../usage/CanonicalUsageReceiptEvents'
import { parseAudioContainerDiagnosticCode } from '@hoodmagic/generation-core'
import type { ProviderHttpClient } from '@hoodmagic/video-core'
import type { SafeStorageLike } from '../../../credentials/credentialStore'
import type {
  CancelContext,
  CancelResult,
  GenerationArtifact,
  GenerationExecutor,
  GenerationModelCapabilities,
  GenerationRun,
  GenerationRunError,
  JsonObject,
  MaterializeContext,
  PrepareContext,
  ReconcileContext,
  ReconcileResult,
  SubmitContext,
  SubmitResult,
} from '@hoodmagic/generation-core'
import { ProviderTransportError } from '@hoodmagic/video-core'
import type { AudioArtifactStore, StoredAudioArtifact } from './AudioArtifactStore'
import {
  AUDIO_PREPARATION_ERROR_CODES,
  type AudioPreparationErrorCode,
  audioPreparationError,
} from './AudioGenerationError'
import type { AudioGenerationInvocationCompiler, PreparedAudioInvocation } from './AudioGenerationInvocation'
import type { AudioProviderAdapterRegistry, NormalizedAudioProviderResult } from './AudioProviderAdapter'

export type PreparedAudioExecution = PreparedAudioInvocation

/** A normal retry is a new provider call and owns a new receipt. Only explicit
 * result recovery reuses the source attempt's already accepted provider result. */
export const audioReceiptOwner = (run: Pick<GenerationRun, 'id' | 'submittedBy' | 'retrySourceRunId'>): string =>
  run.submittedBy === 'recovery' ? run.retrySourceRunId ?? run.id : run.id

const requireAudioRun = (run: GenerationRun): void => {
  if (run.mediaKind !== 'audio') throw new TypeError(`Run ${run.id} is not an audio generation run.`)
}

const runError = (error: unknown, saving: boolean): GenerationRunError => {
  const diagnosticId = `audio-${randomUUID()}`
  if (saving && !(error instanceof ProviderTransportError && error.code === 'PROVIDER_PROTOCOL_ERROR'))
    return Object.freeze({
      code: 'audio_result_save_failed',
      message: 'audio_result_save_failed',
      retryable: false,
      audioDiagnostic: { diagnosticId, stage: 'persist' as const },
    })
  if (error instanceof ProviderTransportError) {
    const safeMessage = error.messageKey.replace(/^audio\./u, 'audio_')
    const declared = new Set([
      'audio_provider_balance_insufficient',
      'audio_parameters_invalid',
      'audio_provider_rejected',
      'audio_provider_permission_denied',
      'audio_music_access_restricted',
      'audio_model_unavailable',
      'audio_result_download_failed',
      'audio_response_too_large',
      'audio_stream_invalid',
      'audio_result_expired',
      'audio_result_policy_rejected',
    ])
    const code =
      error.code === 'AUTH_INVALID'
        ? 'audio_provider_auth_invalid'
        : error.code === 'RATE_LIMITED'
          ? 'audio_provider_rate_limited'
          : declared.has(safeMessage)
            ? safeMessage
            : error.code === 'PROVIDER_TIMEOUT'
              ? 'audio_provider_timeout'
              : error.code === 'PROVIDER_UNAVAILABLE'
                ? 'audio_provider_unavailable'
                : error.code === 'PROVIDER_PROTOCOL_ERROR'
                  ? 'audio_result_invalid'
                  : 'audio_provider_rejected'
    const details = error.diagnostic
    const containerCode = parseAudioContainerDiagnosticCode(error.messageKey)
    return Object.freeze({
      code,
      message: code,
      retryable: false,
      providerCode: error.code,
      audioDiagnostic: {
        diagnosticId,
        stage: details?.stage ?? (saving ? 'validate_audio' : 'response'),
        ...(containerCode ? { containerCode } : {}),
        ...(details?.businessCode === undefined ? {} : { providerBusinessCode: details.businessCode }),
        ...(details?.httpStatus === undefined ? {} : { httpStatus: details.httpStatus }),
        ...(error.providerRequestId && /^[A-Za-z0-9._:-]{1,128}$/u.test(error.providerRequestId)
          ? { providerRequestId: error.providerRequestId }
          : {}),
      },
    })
  }
  const code = error instanceof TypeError || error instanceof RangeError ? 'audio_parameters_invalid' : 'audio_preparation_failed'
  return Object.freeze({ code, message: code, retryable: false, audioDiagnostic: { diagnosticId, stage: 'request' as const } })
}

const generationArtifact = (
  run: GenerationRun,
  artifact: StoredAudioArtifact,
  providerRequestId: string | undefined,
  providerResult: Extract<NormalizedAudioProviderResult, { mode: 'immediate' }>,
): GenerationArtifact => {
  const metadata: JsonObject = Object.freeze({
    storage: 'managed_local',
    mimeType: artifact.mimeType,
    sizeBytes: artifact.sizeBytes,
    sha256: artifact.contentHash,
    ...artifact.metadata,
    ...(providerRequestId ? { providerRequestId } : {}),
    ...(providerResult.providerDurationMs === undefined
      ? {}
      : { providerDurationMs: providerResult.providerDurationMs }),
    ...(providerResult.providerOriginalDurationMs === undefined
      ? {}
      : { providerOriginalDurationMs: providerResult.providerOriginalDurationMs }),
    ...(providerResult.subtitleAvailable ? { subtitleAvailable: true } : {}),
  })
  return Object.freeze({
    id: artifact.id,
    runId: run.id,
    workflowId: run.workflowId,
    nodeId: run.nodeId,
    mediaKind: 'audio',
    role: 'primary',
    outputIndex: 0,
    isPrimary: true,
    availability: 'available',
    locator: Object.freeze({ kind: 'controlled_local' as const, url: artifact.fileUrl }),
    contentIdentity: artifact.contentIdentity,
    metadata,
    createdAt: artifact.createdAt,
  })
}

const forwardAbort = (source: AbortSignal | undefined, target: AbortController): (() => void) => {
  if (!source) return () => undefined
  const abort = (): void => {
    if (!target.signal.aborted) target.abort(source.reason)
  }
  if (source.aborted) abort()
  else source.addEventListener('abort', abort, { once: true })
  return () => source.removeEventListener('abort', abort)
}

export type AudioGenerationExecutorOptions = Readonly<{
  adapters: AudioProviderAdapterRegistry
  invocationCompiler: AudioGenerationInvocationCompiler
  artifactStore: AudioArtifactStore
  downloadHttpClient?: ProviderHttpClient
  receiptCipher?: SafeStorageLike
  assertRunAvailable?: (run: GenerationRun) => Promise<void>
}>

export class AudioGenerationExecutor implements GenerationExecutor<PreparedAudioExecution> {
  readonly mediaKind = 'audio' as const
  readonly capabilities: GenerationModelCapabilities = Object.freeze({
    mediaKind: 'audio',
    asynchronous: true,
    supportsCancellation: true,
    supportsReconciliation: true,
    supportsMultipleOutputs: false,
    supportsIdempotencyKey: false,
    maxOutputs: 1,
    acceptedInputMedia: Object.freeze(['text', 'image', 'audio', 'video'] as const),
  })

  private readonly active = new Map<string, AbortController>()
  private readonly cancellationRequested = new Set<string>()

  private readonly associatedVideos: AudioAssociatedVideoStore
  private readonly receipts: AudioResultReceiptStore
  constructor(private readonly options: AudioGenerationExecutorOptions) {
    this.associatedVideos = new AudioAssociatedVideoStore(join(options.artifactStore.rootDirectory, 'associated-videos'))
    this.receipts = new AudioResultReceiptStore(
      join(options.artifactStore.rootDirectory, 'private-results'),
      options.receiptCipher ? { cipher: options.receiptCipher } : {},
    )
  }

  async prepare(context: PrepareContext): Promise<PreparedAudioExecution> {
    context.cancellation.throwIfAborted()
    requireAudioRun(context.run)
    try {
      return await this.options.invocationCompiler.compile(context.run)
    } catch (cause) {
      const code = (cause as { code?: unknown })?.code
      if (code === 'model_protocol_retired') throw cause
      throw audioPreparationError(
        typeof code === 'string' && (AUDIO_PREPARATION_ERROR_CODES as readonly string[]).includes(code)
          ? (code as AudioPreparationErrorCode)
          : 'audio_preparation_failed',
        cause,
      )
    }
  }

  async submit(prepared: PreparedAudioExecution, context: SubmitContext): Promise<SubmitResult> {
    context.cancellation.throwIfAborted()
    requireAudioRun(context.run)
    if (prepared.runId !== context.run.id) throw new TypeError('Prepared audio invocation belongs to another run.')
    if (this.cancellationRequested.delete(context.run.id)) {
      return Object.freeze({ disposition: 'cancelled', cancellationReason: 'user' })
    }
    const controller = new AbortController()
    const disposeForwarding = forwardAbort(context.cancellation.signal, controller)
    this.active.set(context.run.id, controller)
    let saving = false
    try {
      const createdAt = context.clock.now()
      const result = await this.options.adapters.execute({
        model: prepared.model,
        binding: prepared.binding,
        requestId: context.run.id,
        workflowId: prepared.workflowId,
        nodeId: context.run.nodeId,
        ...(context.run.owner?.kind === 'chat'
          ? { workflowRevision: context.run.expectedNodeRevision }
          : context.run.graphSnapshot &&
        typeof context.run.graphSnapshot === 'object' &&
        Number.isSafeInteger((context.run.graphSnapshot as { workflowRevision?: unknown }).workflowRevision)
          ? { workflowRevision: (context.run.graphSnapshot as { workflowRevision: number }).workflowRevision }
          : {}),
        input: Object.freeze({
          prompt: prepared.prompt,
          creation: prepared.creation,
          ...(prepared.coverPreparationOperationId ? { coverPreparationOperationId: prepared.coverPreparationOperationId } : {}),
          mentionedAudioOrdinals: prepared.mentionedAudioOrdinals,
          parameterState: prepared.parameterState,
          references: prepared.references,
        }),
        signal: controller.signal,
        recordUsage: async (metrics) => {
          if (!metrics.length) return
          saving = true
          await recordCanonicalUsageReceipt({ kind: 'run', id: context.run.id }, metrics, context.clock.now())
          saving = false
        },
      })
      if (result.mode === 'polling') {
        saving = true
        const bindingFingerprint = audioBindingFingerprint(prepared.binding)
        this.receipts.putTask({ runId: context.run.id, receivedAt: createdAt, pollToken: result.pollToken, bindingFingerprint })
        // Persist acceptance even if local waiting was interrupted. No remote cancellation is implied.
        return Object.freeze({ disposition: 'provider_accepted', providerTaskId: result.pollToken,
          provider: prepared.model.adapterId, accountScope: bindingFingerprint })
      }
      // A completed response remains recoverable even if local cancellation raced with it.
      saving = true
      await this.options.assertRunAvailable?.(context.run)
      this.receipts.put({ runId: context.run.id, receivedAt: createdAt, result })
      return Object.freeze({ disposition: 'completed' })
    } catch (error) {
      if (
        controller.signal.aborted ||
        context.cancellation.aborted ||
        (error instanceof ProviderTransportError && error.code === 'CANCELED')
      ) {
        this.cancellationRequested.delete(context.run.id)
        return Object.freeze({ disposition: 'submission_unknown' })
      }
      if (
        error instanceof ProviderTransportError &&
        (error.code === 'PROVIDER_TIMEOUT' || error.code === 'PROVIDER_UNAVAILABLE')
      ) {
        return Object.freeze({ disposition: 'submission_unknown' })
      }
      return Object.freeze({ disposition: 'failed', error: runError(error, saving) })
    } finally {
      disposeForwarding()
      this.active.delete(context.run.id)
    }
  }

  async recoverLocalOutput(run: GenerationRun, context: ReconcileContext): Promise<ReconcileResult> {
    try {
      const receipt = this.receipts.get(audioReceiptOwner(run))
      if (receipt?.result.mode === 'remote_audio' && receipt.result.expiresAt !== undefined && receipt.result.expiresAt <= Date.parse(context.clock.now()) && this.receipts.getTask(audioReceiptOwner(run)))
        return this.reconcile(run, context)
      return receipt ? { status: 'provider_succeeded' } : { status: 'unknown' }
    }
    catch { return { status: 'failed', error: { code: 'audio_result_receipt_unavailable', message: 'audio_result_receipt_unavailable', retryable: false } } }
  }

  async reconcile(run: GenerationRun, context: ReconcileContext): Promise<ReconcileResult> {
    requireAudioRun(run)
    try {
      const owner = audioReceiptOwner(run)
      const previousReceipt = this.receipts.get(owner)
      const expired = previousReceipt?.result.mode === 'remote_audio' && previousReceipt.result.expiresAt !== undefined && previousReceipt.result.expiresAt <= Date.parse(context.clock.now())
      if (previousReceipt && !expired) return { status: 'provider_succeeded' }
      const task = this.receipts.getTask(owner)
      if (!task) return run.submittedBy === 'recovery'
        ? { status: 'failed', error: { code: 'audio_result_receipt_unavailable', message: 'audio_result_receipt_unavailable', retryable: false } }
        : { status: 'unknown' }
      const prepared = await this.options.invocationCompiler.compile(run, { recoverAcceptedTask: true })
      if (task.bindingFingerprint !== audioBindingFingerprint(prepared.binding))
        return { status: 'failed', error: { code: 'audio_task_scope_changed', message: 'The original audio account or service changed. Restore its original connection before recovering the task.', retryable: false } }
      context.cancellation.throwIfAborted()
      const result = await this.options.adapters.poll({
        model: prepared.model, binding: prepared.binding, requestId: owner, workflowId: prepared.workflowId,
        nodeId: run.nodeId,
        input: { prompt: prepared.prompt, creation: prepared.creation, parameterState: prepared.parameterState, references: prepared.references },
        signal: context.cancellation.signal ?? new AbortController().signal,
        recordUsage: async metrics => { if (metrics.length) await recordCanonicalUsageReceipt({ kind: 'run', id: run.id }, metrics, context.clock.now()) },
      }, task.pollToken)
      if (result.mode === 'polling') {
        if (result.pollToken !== task.pollToken) throw new TypeError('Audio task identity changed during polling.')
        return { status: 'running' }
      }
      await this.options.assertRunAvailable?.(run)
      if (previousReceipt) this.receipts.replaceResult(owner, result)
      else this.receipts.put({ runId: owner, receivedAt: context.clock.now(), result })
      return { status: 'provider_succeeded' }
    } catch (error) {
      if (context.cancellation.aborted || (error instanceof ProviderTransportError &&
          ['PROVIDER_TIMEOUT', 'PROVIDER_UNAVAILABLE', 'RATE_LIMITED', 'CANCELED'].includes(error.code)))
        return { status: 'running' }
      return { status: 'failed', error: runError(error, false) }
    }
  }

  releaseCompletedReceipt(run: GenerationRun): void {
    if (run.mediaKind === 'audio' && run.status === 'succeeded') this.receipts.complete(audioReceiptOwner(run))
  }

  pruneReceipts(): void {
    this.receipts.prune()
  }

  async pruneOrphanReceipts(exists: (runId: string) => Promise<boolean>): Promise<void> {
    for (const runId of this.receipts.listRunIds()) if (!(await exists(runId))) this.receipts.delete(runId)
  }

  async materialize(run: GenerationRun, context: MaterializeContext): Promise<readonly GenerationArtifact[]> {
    requireAudioRun(run)
    await this.options.assertRunAvailable?.(run)
    context.cancellation.throwIfAborted()
    const artifactId = `audio-${createHash('sha256').update(run.id).digest('hex').slice(0, 48)}`
    const existing = await this.options.artifactStore.get(artifactId)
    let receipt: ReturnType<AudioResultReceiptStore['get']>
    try {
      receipt = this.receipts.get(audioReceiptOwner(run))
    } catch {
      throw Object.assign(new Error('audio_result_receipt_unavailable'), {
        audioRunError: {
          code: 'audio_result_receipt_unavailable',
          message: 'audio_result_receipt_unavailable',
          retryable: false,
        },
      })
    }
    if (!receipt && existing) return [generationArtifact(run, existing, undefined, {
      mode: 'immediate', audio: new Uint8Array(), format: existing.metadata.format, contentType: existing.mimeType, subtitleAvailable: false,
    })]
    if (!receipt)
      throw Object.assign(new Error('audio_result_receipt_unavailable'), {
        audioRunError: {
          code: 'audio_result_receipt_unavailable',
          message: 'audio_result_receipt_unavailable',
          retryable: false,
        },
      })
    let result = receipt.result
    const associatedSources = result.associatedVideos ?? []
    const controller = new AbortController()
    const disposeForwarding = forwardAbort(context.cancellation.signal, controller)
    this.active.set(run.id, controller)
    let saving = false
    try {
      if (result.mode === 'remote_audio') {
        if (result.expiresAt !== undefined && result.expiresAt <= Date.parse(context.clock.now())) {
          throw Object.assign(new Error('audio_result_expired'), { code: 'audio_result_expired' })
        }
        if (!this.options.downloadHttpClient) throw new Error('audio_result_download_failed')
        const originalAssociatedVideos = result.associatedVideos
        result = await materializeBailianAudioResult(
          this.options.downloadHttpClient,
          { signal: controller.signal, adapterId: String((run.configurationSnapshot as Record<string, unknown>).adapterId) },
          result,
        )
        result = { ...result, ...(originalAssociatedVideos ? { associatedVideos: originalAssociatedVideos } : {}) }
        saving = true
        this.receipts.replaceResult(receipt.runId, result)
      }
      context.cancellation.throwIfAborted()
      saving = true
      if (result.format === 'wav') {
        const audio = normalizeBailianWav(result.audio, run.configurationSnapshot, run.id)
        if (audio !== result.audio) {
          result = { ...result, audio }
          // A legacy completed download can be repaired offline as well. Cache
          // the final bytes before saving; retry/restart never resubmits a POST.
          this.receipts.replaceResult(receipt.runId, result)
        }
      }
      const associatedArtifacts = associatedSources.length
        ? await this.associatedVideos.materialize(run, artifactId, associatedSources,
          this.options.downloadHttpClient ?? (() => { throw new Error('audio_associated_video_download_failed') })(),
          controller.signal, receipt.receivedAt)
        : []
      if (existing) return [{ ...generationArtifact(run, existing, result.providerRequestId, result),
        ...(associatedArtifacts.length ? { associatedArtifacts } : {}) }]
      const sink = await this.options.artifactStore.createStagedSink({
        artifactId,
        runId: run.id,
        format: result.format,
        correlationId: run.id,
        createdAt: receipt.receivedAt,
        ...(result.artifactMetadata?.voice ? { voice: result.artifactMetadata.voice } : {}),
        ...(result.artifactMetadata?.language ? { language: result.artifactMetadata.language } : {}),
      })
      try {
        await sink.write(result.audio)
        await sink.close()
        context.cancellation.throwIfAborted()
        await this.options.assertRunAvailable?.(run)
        const artifact = await sink.commit(result.contentType)
        return [{ ...generationArtifact(run, artifact, result.providerRequestId, result), ...(associatedArtifacts.length ? { associatedArtifacts } : {}) }]
      } catch (error) {
        await sink.abort()
        throw error
      }
    } catch (error) {
      const expired = (error as { code?: string }).code === 'audio_result_expired'
      const invalid = error instanceof ProviderTransportError && error.code === 'PROVIDER_PROTOCOL_ERROR'
      const projected = expired
        ? { code: 'audio_result_expired', message: 'audio_result_expired', retryable: false, recoveryAvailable: false }
        : { ...runError(error, saving), recoveryAvailable: !invalid }
      throw Object.assign(new Error(projected.code), { audioRunError: projected })
    } finally {
      disposeForwarding()
      this.active.delete(run.id)
    }
  }

  async cancel(run: GenerationRun, _context: CancelContext): Promise<CancelResult> {
    requireAudioRun(run)
    // No audio provider currently exposes a reviewed cancellation endpoint.
    // A local abort must not falsely mark an accepted remote task cancelled.
    const resultReceipt = this.receipts.get(audioReceiptOwner(run))
    if (resultReceipt && (run.status === 'finalizing' || run.submittedBy === 'recovery')) {
      // Only local persistence/download stops; the completed upstream result stays recoverable.
      this.active.get(run.id)?.abort(new Error('Local audio result recovery cancelled.'))
      return Object.freeze({ disposition: 'cancelled' })
    }
    if (this.receipts.getTask(audioReceiptOwner(run))) return Object.freeze({ disposition: 'unsupported' })
    const controller = this.active.get(run.id)
    if (controller) {
      controller.abort(new Error('Local audio waiting stopped; provider acceptance may be unknown.'))
      return Object.freeze({ disposition: 'unknown' })
    }
    if (run.status === 'submission_unknown' || run.status === 'submitting') return Object.freeze({ disposition: 'unknown' })
    if (
      !['accepted', 'preparing', 'prepared', 'submitting', 'submission_unknown', 'queued', 'finalizing'].includes(
        run.status,
      )
    ) {
      return Object.freeze({ disposition: 'unknown' })
    }
    this.cancellationRequested.add(run.id)
    return Object.freeze({ disposition: 'cancelled' })
  }
}
