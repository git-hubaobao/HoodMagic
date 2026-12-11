import { publishTextStageTiming } from './TextRequestContractEvidence'
import { createHash } from 'node:crypto'
import { assertNativeTextMedia, type NativeTextMediaPart } from '../../../media/nativeTextMediaContract'
import { sanitizeGenerationTextDiagnostic, type GenerationRunError, type GenerationTextDiagnostic } from '@hoodmagic/generation-core'
import type {
  CancelContext,
  CancelResult,
  GenerationArtifact,
  GenerationExecutor,
  GenerationModelCapabilities,
  GenerationRun,
  JsonObject,
  MaterializeContext,
  PrepareContext,
  ReconcileContext,
  ReconcileResult,
  SubmitContext,
  SubmitResult,
} from '@hoodmagic/generation-core'
import { textGenerationInputLimits, type WorkflowTextGenerationAttachment } from '@hoodmagic/video-core'
import type { OpenAiLlmContentPart } from '../../../media/openAiLlm'
import { isTextProtocolErrorCode } from '../../../media/textProtocolErrors'

import { TextMaterializer } from './TextMaterializer'
import { type TextOutputCheckpointStore, textOutputIdentity } from './TextOutputCheckpointStore'
import type { TextProviderGateway } from './TextProviderGateway'
import { type PreparedTextGenerationRequest, TextRequestMapper } from './TextRequestMapper'
import { type DecodedTextGenerationResponse, TextResponseDecoder } from './TextResponseDecoder'

type PreparedTextExecution = Readonly<{
  request: PreparedTextGenerationRequest
  preparationMs?: number
}>

export type ResolvedTextGenerationAttachment =
  | Readonly<{ kind: 'audio'; method: 'transcription'; text: string; receipt: import('./AudioTranscriptionDependencyService').AudioTranscriptionReceipt }>
  | Readonly<{ kind: 'video' | 'audio'; method: 'native'; mimeType: string; bytes: Uint8Array }>
  | Readonly<{ kind: 'image'; mimeType: 'image/png' | 'image/jpeg' | 'image/webp'; bytes: Uint8Array }>
  | Readonly<{ kind: 'markdown'; name: string; text: string }>
  | Readonly<{ kind: 'document'; name: string; mimeType: string; text: string; pages: readonly Readonly<{ pageNumber: number; mimeType: 'image/jpeg'; bytes: Uint8Array }>[] }>
  | Readonly<{
      kind: 'video'
      frames: readonly Readonly<{ timestampSeconds: number; mimeType: 'image/jpeg'; bytes: Uint8Array }>[]
      startSeconds: number
      endSeconds: number
      durationSeconds: number
      method: 'frame-analysis'
    }>

export type TextGenerationAttachmentResolver = Readonly<{
  resolve: (
    attachment: WorkflowTextGenerationAttachment,
    signal?: AbortSignal,
    request?: PreparedTextGenerationRequest,
  ) => Promise<ResolvedTextGenerationAttachment>
}>

const promptText = (request: PreparedTextGenerationRequest): string =>
  request.messages.map((message) => `${message.role}: ${message.content}`).join('\n\n')

const dataUrl = (mimeType: string, bytes: Uint8Array): string =>
  `data:${mimeType};base64,${Buffer.from(bytes).toString('base64')}`

export class TextGenerationExecutor implements GenerationExecutor<PreparedTextExecution> {
  readonly mediaKind = 'text' as const
  readonly capabilities: GenerationModelCapabilities = Object.freeze({
    mediaKind: 'text',
    asynchronous: false,
    supportsCancellation: true,
    supportsReconciliation: false,
    supportsMultipleOutputs: false,
    supportsIdempotencyKey: false,
    maxOutputs: 1,
    acceptedInputMedia: Object.freeze(['text', 'image', 'video', 'audio'] as const),
  })

  // Instance-local compatibility cache; production always supplies the durable checkpoint store.
  private readonly completedResponses = new Map<string, DecodedTextGenerationResponse>()
  private readonly active = new Map<string, AbortController>()
  private readonly cancellationRequested = new Set<string>()

  constructor(
    private readonly gateway: TextProviderGateway,
    private readonly mapper = new TextRequestMapper(),
    private readonly decoder = new TextResponseDecoder(),
    private readonly materializer = new TextMaterializer(),
    private readonly attachmentResolver: TextGenerationAttachmentResolver | undefined = undefined,
    private readonly outputCheckpoints: TextOutputCheckpointStore | undefined = undefined,
    private readonly localPhaseTimeouts: Readonly<{ preparationMs?: number; persistMs?: number }> = {},
  ) {}

  async prepare(context: PrepareContext): Promise<PreparedTextExecution> {
    const startedAt = Date.now()
    try {
      const prepared = await this.prepareInput(context)
      const preparationMs = Math.max(0, Date.now()-startedAt)
      publishTextStageTiming(context.run.id,'preparation',preparationMs)
      return { ...prepared, preparationMs }
    } catch (error) {
      context.cancellation.throwIfAborted()
      const failure = error instanceof Error ? error : new Error('Text input preparation failed before provider submission.', { cause: error })
      if (!(failure as { textRunError?: unknown }).textRunError) {
        const textDiagnostic = this.localDiagnostic(context.run, 'preparation')
        const code = (failure as { code?: unknown }).code
        const safeCode = typeof code === 'string' && /^text_(?:transcription|audio|material|parameter)_[a-z_]+$/u.test(code) ? code : 'text_preparation_failed'
        Object.assign(failure, { textRunError: { code: safeCode, message: safeCode === 'text_preparation_failed' ? 'Text input preparation failed before provider submission.' : failure.message, retryable: false, ...(textDiagnostic ? { textDiagnostic } : {}) } })
      }
      throw failure
    }
  }

  private async prepareInput(context: PrepareContext): Promise<PreparedTextExecution> {
    context.cancellation.throwIfAborted()
    const request = this.mapper.map(context.run)
    const attachments = request.attachments ?? []
    if (attachments.length === 0 && request.documentText === undefined) return Object.freeze({ request })
    if (attachments.length > 0 && !this.attachmentResolver)
      throw new Error('Text generation attachment storage is unavailable.')
    const resolved = await this.localPhase(context, 'preparation', (signal) => Promise.all(
      attachments.map((attachment) => this.attachmentResolver?.resolve(attachment, signal, request)),
    ))
    context.cancellation.throwIfAborted()
    const nativeMedia: NativeTextMediaPart[] = []
    const content = [
      ...(request.documentText === undefined
        ? []
        : [Object.freeze({ type: 'text' as const, text: `Node document context:\n${request.documentText}` })]),
      Object.freeze({ type: 'text' as const, text: promptText(request) }),
      ...resolved.flatMap<OpenAiLlmContentPart>((attachment, index) => {
        const descriptor = attachments[index]
        if (!descriptor || !attachment || descriptor.kind !== attachment.kind) {
          throw new Error('Text generation attachment no longer matches its immutable snapshot.')
        }
        if ('method' in attachment && attachment.method === 'native') {
          if ((descriptor.kind !== 'video' && descriptor.kind !== 'audio') || descriptor.processing.mode !== 'native' ||
            descriptor.mimeType !== attachment.mimeType || descriptor.sizeBytes !== attachment.bytes.byteLength ||
            createHash('sha256').update(attachment.bytes).digest('hex') !== descriptor.contentHash ||
            (descriptor.kind === 'video' && (descriptor.processing.startSeconds !== 0 || descriptor.processing.endSeconds !== descriptor.durationSeconds)))
            throw new Error('Native text media no longer matches its complete immutable original.')
          nativeMedia.push({ kind: descriptor.kind, mimeType: attachment.mimeType, bytes: attachment.bytes, contentHash: descriptor.contentHash, ...(request.runtimeBinding?.adapterId.startsWith('bailian.') ? {durationSeconds: descriptor.durationSeconds} : {}) })
          return []
        }
        if (attachment.kind === 'audio' && attachment.method === 'transcription') {
          if (descriptor.kind !== 'audio' || descriptor.processing.mode !== 'transcription-required' ||
            attachment.receipt.inputId !== descriptor.inputId || attachment.receipt.modelConfigId !== descriptor.processing.transcriptionModelConfigId ||
            attachment.receipt.status !== 'succeeded' || !attachment.text.trim() || attachment.text !== attachment.receipt.text) throw new Error('Audio transcript does not match its frozen dependency.')
          return [{ type: 'text' as const, text: `Speech-only transcript (${descriptor.name}; original ${descriptor.contentIdentity}; dependency ${attachment.receipt.id}). Only spoken words are available. Music, timbre and environmental sounds were not analyzed:\n${attachment.text}` }]
        }
        if (attachment.kind === 'image') {
          if (
            descriptor.kind !== 'image' ||
            attachment.mimeType !== descriptor.mimeType ||
            attachment.bytes.byteLength !== descriptor.sizeBytes ||
            createHash('sha256').update(attachment.bytes).digest('hex') !== descriptor.contentHash
          ) {
            throw new Error('Text image attachment no longer matches its immutable snapshot.')
          }
          return [
            Object.freeze({
              type: 'image_url' as const,
              image_url: Object.freeze({ url: dataUrl(attachment.mimeType, attachment.bytes) }),
            }),
          ]
        }
        if (attachment.kind === 'video') {
          if (
            descriptor.kind !== 'video' ||
            attachment.method !== 'frame-analysis' ||
            !attachment.frames.length ||
            attachment.frames.length >
              Math.min(textGenerationInputLimits.maxVideoFrames, descriptor.processing.maxFrames) ||
            attachment.startSeconds !== descriptor.processing.startSeconds ||
            attachment.endSeconds !== descriptor.processing.endSeconds ||
            attachment.durationSeconds !== descriptor.durationSeconds ||
            attachment.endSeconds <= attachment.startSeconds ||
            attachment.frames.some(
              (frame, frameIndex) =>
                !Number.isFinite(frame.timestampSeconds) ||
                frame.timestampSeconds < attachment.startSeconds ||
                frame.timestampSeconds > attachment.endSeconds ||
                (frameIndex > 0 &&
                  frame.timestampSeconds <= (attachment.frames[frameIndex - 1]?.timestampSeconds ?? -1)) ||
                !frame.bytes.length,
            )
          ) {
            throw new Error('Video frame analysis no longer matches the accepted sampling interval.')
          }
          return [
            Object.freeze({
              type: 'text' as const,
              text: `Video frame analysis (${descriptor.name}): sampled ${attachment.frames.length} frames from ${attachment.startSeconds.toFixed(3)}s to ${attachment.endSeconds.toFixed(3)}s; original duration ${attachment.durationSeconds.toFixed(3)}s. Only sampled pictures are provided. Audio and events between samples are not analyzed.`,
            }),
            ...attachment.frames.flatMap((frame) => [
              Object.freeze({ type: 'text' as const, text: `Video timestamp ${frame.timestampSeconds.toFixed(3)}s` }),
              Object.freeze({
                type: 'image_url' as const,
                image_url: Object.freeze({ url: dataUrl(frame.mimeType, frame.bytes) }),
              }),
            ]),
          ]
        }
        if (attachment.kind === 'document') {
          if (descriptor.kind !== 'document' || attachment.name !== descriptor.name || attachment.mimeType !== descriptor.mimeType ||
            attachment.text.length !== descriptor.characterCount || attachment.pages.length !== (descriptor.pageCount ?? 0) ||
            (descriptor.processing === 'pdf-pages' ? !attachment.pages.length : !attachment.text.length) ||
            attachment.pages.some((page, index) => page.pageNumber !== index + 1 || page.mimeType !== 'image/jpeg' || !page.bytes.byteLength)) {
            throw new Error('Document content no longer matches its immutable original snapshot.')
          }
          return [
            Object.freeze({ type: 'text' as const, text: `Attached document (${descriptor.name}; ${descriptor.mimeType}; original ${descriptor.contentIdentity}):${attachment.pages.length ? ` all ${attachment.pages.length} pages are provided as ordered page images; extracted text follows where available.` : ''}${attachment.text ? `\n${attachment.text}` : ''}` }),
            ...attachment.pages.flatMap(page => [
              Object.freeze({ type: 'text' as const, text: `PDF document ${descriptor.name}, page ${page.pageNumber} of ${attachment.pages.length}` }),
              Object.freeze({ type: 'image_url' as const, image_url: Object.freeze({ url: dataUrl(page.mimeType, page.bytes) }) }),
            ]),
          ]
        }
        if (
          descriptor.kind !== 'markdown' ||
          attachment.name !== descriptor.name ||
          !attachment.text.length ||
          attachment.text.length !== descriptor.characterCount
        ) {
          throw new Error('Text Markdown attachment no longer matches its immutable snapshot.')
        }
        return [
          Object.freeze({
            type: 'text' as const,
            text: `Attached Markdown (${attachment.name}):\n${attachment.text}`,
          }),
        ]
      }),
    ]
    assertNativeTextMedia(request.runtimeBinding?.adapterId, request.model, nativeMedia)
    const totalPayloadBytes = content.reduce(
      (sum, part) =>
        sum + (part.type === 'image_url' ? Buffer.byteLength(part.image_url.url) : Buffer.byteLength(part.text)),
      0,
    )
    if (totalPayloadBytes + nativeMedia.reduce((n, p) => n + Math.ceil(p.bytes.byteLength / 3) * 4, 0) > 32 * 1024 * 1024) throw new Error('Text multimodal payload exceeds the 32 MiB input limit.')
    const transcriptionReceipts = resolved.flatMap(a => a?.kind === 'audio' && a.method === 'transcription' ? [{ dependencyId: a.receipt.id, inputId: a.receipt.inputId, modelConfigId: a.receipt.modelConfigId, status: a.receipt.status, ...(a.receipt.requestId ? { requestId: a.receipt.requestId } : {}) }] : [])
    return Object.freeze({ request: Object.freeze({ ...request, content: Object.freeze(content), ...(transcriptionReceipts.length ? { effectiveConfiguration: { ...request.effectiveConfiguration, transcriptionReceipts } } : {}), ...(nativeMedia.length ? { nativeMedia: Object.freeze(nativeMedia) } : {}) }) })
  }

  async submit(prepared: PreparedTextExecution, context: SubmitContext): Promise<SubmitResult> {
    context.cancellation.throwIfAborted()
    if (this.cancellationRequested.delete(context.run.id)) {
      return Object.freeze({ disposition: 'cancelled', cancellationReason: 'user' })
    }
    const saved = await this.readCompletedOutput(context.run)
    context.cancellation.throwIfAborted()
    if (this.cancellationRequested.delete(context.run.id)) {
      return Object.freeze({ disposition: 'cancelled', cancellationReason: 'user' })
    }
    if (saved) return this.completedResult(saved)
    const controller = new AbortController()
    const hostSignal = context.cancellation.signal
    const onHostAbort = () => controller.abort(hostSignal?.reason)
    hostSignal?.addEventListener('abort', onHostAbort, { once: true })
    if (hostSignal?.aborted) onHostAbort()
    this.active.set(context.run.id, controller)
    try {
      context.cancellation.throwIfAborted()
      let decoded: DecodedTextGenerationResponse
      try {
        decoded = this.decoder.decode(await this.gateway.generate(prepared.request, controller.signal))
        if (prepared.request.effectiveConfiguration.transcriptionReceipts) decoded = { ...decoded, metadata: { ...decoded.metadata, transcriptionReceipts: prepared.request.effectiveConfiguration.transcriptionReceipts } }
        if (prepared.preparationMs !== undefined) decoded = { ...decoded, metadata: { ...decoded.metadata, preparationMs: prepared.preparationMs } }
      } catch (error) {
        // A shutdown or lost lease is not a user cancellation and must never
        // attempt a late durable state write after the host closes its store.
        context.cancellation.throwIfAborted()
        const candidate = (error !== null && typeof error === 'object' ? error : {}) as {
          code?: unknown; status?: unknown; textExecutionOutcome?: unknown; textDiagnostic?: unknown; requestId?: unknown; providerRequestId?: unknown; parameter?: unknown; partialText?: unknown
        }
        const outcome = candidate.textExecutionOutcome
        const errorDiagnostic = sanitizeGenerationTextDiagnostic(candidate.textDiagnostic)
        const rawRequestId = candidate.requestId ?? candidate.providerRequestId ?? errorDiagnostic?.providerRequestId
        const requestId =
          typeof rawRequestId === 'string' && /^[A-Za-z0-9._:-]{1,128}$/u.test(rawRequestId) ? rawRequestId : undefined
        const code = typeof candidate.code === 'string' ? candidate.code : undefined
        const status = typeof candidate.status === 'number' ? candidate.status : undefined
        const textDiagnostic = errorDiagnostic
        if (typeof candidate.partialText === 'string' && candidate.partialText.trim() && candidate.partialText.length <= 1_000_000 && this.outputCheckpoints?.putPartial) {
          await this.outputCheckpoints.putPartial(context.run, { text: candidate.partialText, model: prepared.request.model, metadata: { completeness: 'incomplete' } }, context.cancellation).catch(() => undefined)
          context.cancellation.throwIfAborted()
        }
        if (code === 'model_protocol_retired') {
          return Object.freeze({
            disposition: 'failed',
            error: Object.freeze({
              code: 'model_protocol_retired',
              message: 'The selected model protocol has been retired.',
              retryable: false,
            }),
          })
        }
        if (outcome === 'cancelled' || code === 'aborted' || code === 'CANCELED' || controller.signal.aborted) {
          this.cancellationRequested.delete(context.run.id)
          return Object.freeze({ disposition: 'cancelled', cancellationReason: 'user' })
        }
        if (
          outcome === 'unknown' || code === 'native_text_payload_invalid' ||
          (!outcome && (!(error instanceof Error) || code === 'http' && (status === 408 || status !== undefined && status >= 500) || code === 'network' ||
          code === 'timeout' ||
          code === 'PROVIDER_TIMEOUT' ||
          code === 'PROVIDER_UNAVAILABLE'))
        ) {
          const providerCode = code && (isTextProtocolErrorCode(code) || ['http', 'network', 'timeout', 'PROVIDER_TIMEOUT', 'PROVIDER_UNAVAILABLE'].includes(code)) ? code : undefined
          return Object.freeze({ disposition: 'submission_unknown', error: Object.freeze({
            code: 'text_submission_unknown',
            message: 'Local waiting ended before the provider outcome could be confirmed. No automatic generation retry was made.',
            retryable: false,
            ...(providerCode ? { providerCode } : {}), ...(requestId ? { requestId } : {}),
            ...(textDiagnostic ? { textDiagnostic } : {}),
          }) })
        }
        const parameter = candidate.parameter
        const parameterMessage =
          code === 'http' && (status === 400 || status === 422)
            ? parameter === 'max_tokens' || parameter === 'max_completion_tokens' || parameter === 'max_output_tokens'
              ? 'Text provider rejected the output token parameter. Check the saved connection protocol and token field; no alternative request was submitted.'
              : parameter === 'temperature'
                ? 'Text provider rejected temperature. Check the selected model sampling capability; no alternative request was submitted.'
                : parameter === 'model'
                  ? 'Text provider rejected the model ID. Check its exact saved ID and account access; no alternative model was submitted.'
                  : undefined
            : undefined
        const retryable = status === 408 || status === 429 || (status !== undefined && status >= 500)
        const providerCode =
          code && (['http', 'response', 'unsupported_image_input'].includes(code) || isTextProtocolErrorCode(code))
            ? code
            : undefined
        return Object.freeze({
          disposition: 'failed',
          error: Object.freeze({
            code: code === 'http' && status ? `provider_http_${status}` : providerCode ?? 'provider_response_invalid',
            message:
              parameterMessage ??
              (['responses_incomplete', 'chat_finish_incomplete', 'native_text_incomplete'].includes(code ?? '')
                ? 'Output reached its token budget or the provider ended with an incomplete result. Partial output is not adopted.'
                : ['responses_no_visible_content', 'native_text_no_visible_content'].includes(code ?? '')
                  ? 'The provider completed without visible text; reasoning may have consumed the output budget.'
                : status === 401 || status === 403
                ? 'Text provider authorization failed. Check the saved API key and model permissions.'
                : status === 404
                  ? 'Text endpoint or model was not found. Check the Base URL and complete model ID.'
                  : status === 429
                    ? 'Text provider rate or quota limit reached. Check account limits before retrying.'
                    : status === 400 || status === 422
                      ? 'Text request was rejected. Check the selected model contract and supported parameters.'
                      : status !== undefined && status >= 500
                        ? 'Text provider is temporarily unavailable. Check submission history before manually retrying.'
                        : providerCode?.startsWith('responses_')
                          ? 'Responses returned an incomplete, failed, or unsupported result. No protocol retry was made.'
                          : providerCode?.startsWith('text_protocol_')
                            ? 'The selected text protocol is unavailable for this adapter. No request retry was made.'
                            : 'Text provider returned an invalid response.'),
            retryable,
            ...(providerCode ? { providerCode } : {}),
            ...(requestId ? { requestId } : {}),
            ...(textDiagnostic ? { textDiagnostic } : {}),
          }),
        })
      }
      context.cancellation.throwIfAborted()
      if (controller.signal.aborted) return Object.freeze({ disposition: 'cancelled', cancellationReason: 'user' })
      const persistStartedAt = Date.now()
      try {
        // Retain a bounded in-process recovery copy even if the filesystem cannot save.
        this.completedResponses.set(textOutputIdentity(context.run), decoded)
        if (this.completedResponses.size > 32) this.completedResponses.delete(this.completedResponses.keys().next().value!)
        await this.localPhase(context, 'persist', async (signal) => this.persistCompletedOutput({ ...context, cancellation: {
          get aborted() { return signal.aborted }, signal,
          throwIfAborted() { if (signal.aborted) throw signal.reason },
        } }, decoded))
      } catch {
        context.cancellation.throwIfAborted()
        const textDiagnostic = this.localDiagnostic(context.run, 'persist')
        return Object.freeze({
          disposition: 'failed',
          error: Object.freeze({
            code: 'text_output_save_failed',
            message:
              'Text was generated but its recovery checkpoint could not be saved. No automatic generation retry was made.',
            retryable: false,
            recoveryAvailable: true,
            ...(textDiagnostic ? { textDiagnostic } : {}),
          }),
        })
      }
      const persistMs = Math.max(0,Date.now()-persistStartedAt)
      publishTextStageTiming(context.run.id,'persist',persistMs)
      decoded = { ...decoded, metadata: { ...decoded.metadata, persistMs } }
      this.completedResponses.set(textOutputIdentity(context.run), decoded)
      context.cancellation.throwIfAborted()
      if (controller.signal.aborted) return Object.freeze({ disposition: 'cancelled', cancellationReason: 'user' })
      return this.completedResult(decoded)
    } finally {
      hostSignal?.removeEventListener('abort', onHostAbort)
      this.active.delete(context.run.id)
      this.cancellationRequested.delete(context.run.id)
    }
  }

  async reconcile(_run: GenerationRun, _context: ReconcileContext): Promise<ReconcileResult> {
    return Object.freeze({ status: 'unknown' })
  }

  async recoverLocalOutput(run: GenerationRun, context: ReconcileContext): Promise<ReconcileResult> {
    context.cancellation.throwIfAborted()
    const output = await this.readCompletedOutput(run)
    context.cancellation.throwIfAborted()
    return output
      ? Object.freeze({ status: 'provider_succeeded', output: { ...output } })
      : Object.freeze({ status: 'unknown' })
  }

  async hasLocalOutput(run: GenerationRun): Promise<boolean> {
    try { return Boolean(await this.readCompletedOutput(run)) } catch { return false }
  }

  private localDiagnostic(run: GenerationRun, stage: 'preparation' | 'persist'): GenerationTextDiagnostic | undefined {
    const scope = run.configurationSnapshot.executionScope
    const scopeProtocol = scope && typeof scope === 'object' && !Array.isArray(scope) ? (scope as Record<string, unknown>).protocol : undefined
    const adapter = run.configurationSnapshot.adapterId
    const protocol: GenerationTextDiagnostic['protocol'] | undefined =
      ['minimax.anthropic', 'bailian.anthropic'].includes(String(adapter)) ? 'anthropic_messages' :
      ['google.gemini-text'].includes(String(adapter)) ? 'gemini_generate_content' :
      adapter === 'bailian.dashscope' ? 'dashscope_generation' :
      scopeProtocol === 'responses' ? 'responses' : scopeProtocol === 'chat-completions' ? 'chat_completions' :
      scopeProtocol === 'anthropic-messages' ? 'anthropic_messages' :
      scopeProtocol === 'gemini-generate-content' ? 'gemini_generate_content' :
      scopeProtocol === 'dashscope-generation' ? 'dashscope_generation' : undefined
    if (!protocol) return undefined
    return Object.freeze({ stage, protocol, terminal: stage === 'persist', sawText: stage === 'persist', ...(stage === 'persist' ? { terminalKind: 'completed' as const } : {}), ...(/^[A-Za-z0-9._:-]{1,128}$/u.test(run.id) ? { diagnosticId: run.id } : {}) })
  }

  private async localPhase<T>(context: PrepareContext | SubmitContext, stage: 'preparation' | 'persist', operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const milliseconds = stage === 'preparation' ? this.localPhaseTimeouts.preparationMs ?? 60_000 : this.localPhaseTimeouts.persistMs ?? 30_000
    if (!Number.isSafeInteger(milliseconds) || milliseconds < 1) throw new Error('Text local phase timeout must be a positive integer.')
    const controller = new AbortController(), hostSignal = context.cancellation.signal
    const onAbort = () => controller.abort(hostSignal?.reason)
    hostSignal?.addEventListener('abort', onAbort, { once: true })
    if (hostSignal?.aborted) onAbort()
    let timer: ReturnType<typeof setTimeout> | undefined
    let abort: (() => void) | undefined
    try {
      return await Promise.race([
        operation(controller.signal),
        new Promise<never>((_resolve, reject) => {
          abort = () => reject(controller.signal.reason)
          controller.signal.addEventListener('abort', abort, { once: true })
          if (controller.signal.aborted) abort()
          timer = setTimeout(() => {
            const textDiagnostic = this.localDiagnostic(context.run, stage)
            const error: GenerationRunError = Object.freeze({ code: stage === 'preparation' ? 'text_preparation_timeout' : 'text_output_save_timeout', message: stage === 'preparation' ? 'Text input preparation exceeded its local time limit.' : 'Saving the completed text output exceeded its local time limit.', retryable: false, ...(textDiagnostic ? { textDiagnostic } : {}) })
            controller.abort(Object.assign(new Error(error.message), { code: error.code, textRunError: error }))
          }, milliseconds)
        }),
      ])
    } finally {
      if (timer) clearTimeout(timer)
      if (abort) controller.signal.removeEventListener('abort', abort)
      hostSignal?.removeEventListener('abort', onAbort)
    }
  }

  private async persistCompletedOutput(context: SubmitContext, output: DecodedTextGenerationResponse): Promise<void> {
    if (!this.outputCheckpoints) return
    for (let attempt = 0; attempt < 3; attempt += 1) {
      context.cancellation.throwIfAborted()
      try {
        await this.outputCheckpoints.put(context.run, output, context.cancellation)
        return
      } catch (error) {
        context.cancellation.throwIfAborted()
        const code = (error as { code?: unknown })?.code
        if (attempt === 2 || !['EBUSY', 'EPERM', 'EAGAIN', 'EINTR', 'EMFILE', 'ENFILE'].includes(String(code)))
          throw error
        // Retry only this already-generated local output, never the HTTP request.
        await new Promise<void>((resolve) => setTimeout(resolve, (attempt + 1) * 25))
      }
    }
  }

  private completedResult(output: DecodedTextGenerationResponse): SubmitResult {
    return Object.freeze({ disposition: 'completed', output: Object.freeze({ ...output }) })
  }

  private async readCompletedOutput(run: GenerationRun): Promise<DecodedTextGenerationResponse | undefined> {
    // Stable accepted identity, not the reducer's newly allocated GenerationRun object.
    const cached = this.completedResponses.get(textOutputIdentity(run))
    if (cached) return cached
    try { return await this.outputCheckpoints?.get(run) } catch (cause) {
      const textDiagnostic = this.localDiagnostic(run, 'persist')
      throw Object.assign(new Error('The local text output checkpoint is invalid or unavailable.'), { cause, textRunError: { code: 'text_output_checkpoint_invalid', message: 'The local text output checkpoint is invalid or unavailable.', retryable: false, ...(textDiagnostic ? { textDiagnostic } : {}) } })
    }
  }

  async cancel(run: GenerationRun, _context: CancelContext): Promise<CancelResult> {
    const controller = this.active.get(run.id)
    if (controller) controller.abort(new Error('Text generation cancelled by user.'))
    else if (run.status === 'finalizing') return Object.freeze({ disposition: 'cancelled' })
    else if (!['accepted', 'preparing', 'prepared', 'submitting', 'submission_unknown'].includes(run.status)) {
      return Object.freeze({ disposition: 'unknown' })
    }
    this.cancellationRequested.add(run.id)
    if (this.cancellationRequested.size > 64) this.cancellationRequested.delete(this.cancellationRequested.values().next().value!)
    return Object.freeze({ disposition: 'cancelled' })
  }

  async materialize(run: GenerationRun, context: MaterializeContext): Promise<readonly GenerationArtifact[]> {
    context.cancellation.throwIfAborted()
    let decoded = await this.readCompletedOutput(run)
    context.cancellation.throwIfAborted()
    if (!decoded && context.output) {
      const text = context.output.text
      const model = context.output.model
      const metadata = context.output.metadata
      if (
        typeof text === 'string' &&
        typeof model === 'string' &&
        metadata !== null &&
        typeof metadata === 'object' &&
        !Array.isArray(metadata)
      ) {
        decoded = Object.freeze({ text, model, metadata: metadata as JsonObject })
      }
    }
    if (!decoded) throw new Error(`Text generation output for run ${run.id} is unavailable.`)
    let artifacts: readonly GenerationArtifact[]
    const artifactStartedAt = Date.now()
    try {
      artifacts = await this.localPhase({ ...context, run }, 'persist', () => this.materializer.materialize(run, decoded, context))
    } catch (error) {
      context.cancellation.throwIfAborted()
      const failure = error instanceof Error ? error : new Error('The completed text output could not be materialized.', { cause: error })
      const textDiagnostic = this.localDiagnostic(run, 'persist')
      if (textDiagnostic) Object.assign(failure, { textDiagnostic })
      throw failure
    }
    context.cancellation.throwIfAborted()
    publishTextStageTiming(run.id,'artifact_save',Math.max(0,Date.now()-artifactStartedAt))
    this.completedResponses.delete(textOutputIdentity(run))
    return artifacts.map(artifact => ({ ...artifact, metadata: { ...artifact.metadata, artifactSaveMs: Math.max(0,Date.now()-artifactStartedAt) } }))
  }
}
