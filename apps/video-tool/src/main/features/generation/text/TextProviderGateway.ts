import { executeGoogleNativeText } from './GoogleNativeTextProvider'
import { assertMiniMaxAlternateTextRequest, executeMiniMaxAnthropic } from './MiniMaxAlternateTextProvider'
import { assertBailianTextRequest, executeBailianAlternateText } from './BailianAlternateTextProvider'
import { compileBailianChatBody } from './BailianTextProvider'
import { bailianOfficialTextEndpoint } from '../../../media/bailianTextMediaContract'
import { appendArkNativeMedia } from '../../../media/nativeTextMediaContract'
import { createHash } from 'node:crypto'
import type { JsonObject } from '@hoodmagic/generation-core'
import {
  type ProviderHttpClient,
  type ProviderHttpRequest,
  type ProviderHttpTimeoutPolicy,
  type ProviderStreamingHttpClient,
  textGenerationInputLimits,
  effectiveTextParameters,
} from '@hoodmagic/video-core'
import type { TextModelExecutionPublicDto } from '../../../../shared/textModelExecution'
import {
  buildChatCompletionRequest,
  buildResponsesRequest,
  type OpenAiLlmCapabilities,
  type OpenAiLlmNormalizationWarning,
  type OpenAiLlmResult,
  openAiLlmEndpoint,
  openAiResponsesEndpoint,
  parseOpenAiLlmResponse,
  parseOpenAiResponsesResponse,
} from '../../../media/openAiLlm'
import { resolveTextInputPolicy } from '../../../media/textModelCapabilities'
import { isTextProtocolErrorCode } from '../../../media/textProtocolErrors'
import {
  normalizeChatCompletionUsage,
  normalizeProviderUsage,
  normalizeResponsesUsage,
} from '../../../usage/CanonicalUsageNormalization'
import { recordCanonicalUsageReceipt } from '../../../usage/CanonicalUsageReceiptEvents'
import { ResponsesSseDecoder } from './ResponsesSseDecoder'
import { resolveResponsesStreamContract } from './ResponsesStreamContract'
import { publishTextRequestContract, publishTextStageTiming } from './TextRequestContractEvidence'
import { classifySubmittedTextExecution } from './TextExecutionOutcome'
import { assertTextExecutionScope, type TextExecutionScope } from './TextExecutionScope'
import type {
  PreparedTextGenerationRequest,
  TextRuntimeAdapterId,
  TextRuntimeBindingSnapshot,
} from './TextRequestMapper'
import { TextSseDecoder } from './TextSseDecoder'

export const textProviderEndpoint = (
  adapterId: TextRuntimeAdapterId,
  baseUrl: string,
  protocol: OpenAiLlmCapabilities['protocol'] = 'chat-completions',
): string => {
  if (adapterId === 'bailian.responses') return bailianOfficialTextEndpoint(baseUrl, 'responses').toString()
  if (adapterId === 'bailian.chat-completions') return bailianOfficialTextEndpoint(baseUrl, 'chat-completions').toString()
  if (adapterId === 'volcengine.ark-chat-completions') {
    const base = baseUrl
      .trim()
      .replace(/\/+$/u, '')
      .replace(/\/(?:chat\/completions|responses)$/iu, '')
    const apiRoot = /\/api\/v3$/iu.test(base) ? base : `${base}/api/v3`
    return `${apiRoot}/${protocol === 'responses' ? 'responses' : 'chat/completions'}`
  }
  if (protocol === 'responses') return openAiResponsesEndpoint(baseUrl)
  if (
    adapterId === 'openai.chat-completions' ||
    adapterId === 'minimax.chat-completions' ||
    adapterId === 'deepseek.chat-completions'
  ) {
    return openAiLlmEndpoint(baseUrl)
  }
  const normalizedBaseUrl = baseUrl.trim().replace(/\/+$/u, '')
  const apiRoot = /\/api\/v3$/iu.test(normalizedBaseUrl) ? normalizedBaseUrl : `${normalizedBaseUrl}/api/v3`
  return `${apiRoot}/chat/completions`
}

export type TextProviderBinding = Readonly<{
  executionScope?: TextExecutionScope
  modelConfigId?: string
  providerProfileId?: string
  providerConnectionId?: string
  adapterId?: TextRuntimeAdapterId
  contractVersion?: 1
  upstreamModel?: string
  baseUrl: string
  apiKey: string
  authorizationHeaders?: Readonly<Record<string, string>>
  accountScope: string
  capabilities: OpenAiLlmCapabilities
}>

export type TextProviderGatewayResult = Readonly<{
  text: string
  model: string
  requestId?: string
  warnings: readonly OpenAiLlmNormalizationWarning[]
  usage?: JsonObject
  usageCompleteness?: 'complete' | 'partial'
  effectiveConfiguration?: JsonObject
}>

export interface TextProviderGateway {
  generate(request: PreparedTextGenerationRequest, signal: AbortSignal): Promise<TextProviderGatewayResult>
}

export type OpenAiTextProviderGatewayOptions = Readonly<{
  recordExecution?: (
    scope: TextExecutionScope,
    result: NonNullable<TextModelExecutionPublicDto['lastExecution']>,
  ) => Promise<void>
  httpClient: ProviderHttpClient
  resolveConversationReceipt?: (modelConfigId:string,receiptId:string,binding:TextProviderBinding)=>Promise<string>
  resolveBinding: (snapshot: TextRuntimeBindingSnapshot) => Promise<TextProviderBinding>
  formatInput?: (messages: PreparedTextGenerationRequest['messages']) => string
  timeoutMs?: number
  timeouts?: Partial<ProviderHttpTimeoutPolicy>
  maxResponseBytes?: number
}>

export type OpenAiTextConnectionTestInput = Readonly<{
  correlationId: string
  providerId: string
  baseUrl: string
  apiKey: string
  model: string
  capabilities: OpenAiLlmCapabilities
  input: string
  maxOutputTokens: number
  signal?: AbortSignal
}>

// Provider rejection bodies can contain prompts or credentials. Carry only a
// closed request field name into Main's durable diagnostic; never raw messages.
const rejectedParameter = (payload: unknown): string | undefined => {
  if (!payload || typeof payload !== 'object' || !('error' in payload)) return undefined
  const error = payload.error
  if (!error || typeof error !== 'object' || !('param' in error) || typeof error.param !== 'string') return undefined
  const field = error.param.split(/[.[\]]/u, 1)[0]
  return field &&
    [
      'model',
      'max_tokens',
      'max_completion_tokens',
      'max_output_tokens',
      'temperature',
      'stream',
      'messages',
      'input',
    ].includes(field)
    ? field
    : undefined
}

export class OpenAiTextProviderGateway implements TextProviderGateway {
  constructor(private readonly options: OpenAiTextProviderGatewayOptions) {}

  async generate(request: PreparedTextGenerationRequest, signal: AbortSignal): Promise<TextProviderGatewayResult> {
    let submitted = false
    const transportController = new AbortController()
    const onAbort = () => transportController.abort(signal.reason)
    signal.addEventListener('abort', onAbort, { once: true })
    if (signal.aborted) onAbort()
    try {
      const result = await this.generateBound(
        request,
        transportController.signal,
        () => {
          submitted = true
        },
      )
      await this.recordExecution(request, 'succeeded')
      return result
    } catch (error) {
      if (submitted) {
        const state = classifySubmittedTextExecution(error, signal.aborted)
        await this.recordExecution(request, state)
        // Share the conservative submitted outcome with the durable Canvas run.
        // Preserve the transport's typed error and safe diagnostic properties.
        if (error instanceof Error) Object.assign(error, { textExecutionOutcome: state })
      }
      throw error
    } finally {
      signal.removeEventListener('abort', onAbort)
    }
  }

  private async recordExecution(
    request: PreparedTextGenerationRequest,
    state: NonNullable<TextModelExecutionPublicDto['lastExecution']>['state'],
  ): Promise<void> {
    const scope = request.runtimeBinding?.executionScope
    if (!scope || !this.options.recordExecution) return
    try {
      await this.options.recordExecution(scope, { state, completedAt: new Date().toISOString() })
    } catch {
      // Detailed execution evidence is still committed with the run. An index
      // write failure must not resend or discard a completed generation.
      console.warn('Text execution evidence index could not be saved.')
    }
  }

  private async generateBound(
    request: PreparedTextGenerationRequest,
    signal: AbortSignal,
    onSubmission: () => void,
  ): Promise<TextProviderGatewayResult> {
    signal.throwIfAborted()
    const snapshot = request.runtimeBinding
    if (!snapshot) {
      throw Object.assign(new Error('Historical text run has no executable V5 runtime binding.'), {
        code: 'model_protocol_retired',
      })
    }
    if (snapshot.adapterId.startsWith('moyu.')) throw Object.assign(new Error('This provider protocol is retired.'), { code: 'model_protocol_retired' })
    const binding = await this.options.resolveBinding(snapshot)
    if (snapshot.executionScope || binding.executionScope) {
      assertTextExecutionScope(snapshot.executionScope, binding.executionScope)
    }
    if (
      (binding.modelConfigId !== undefined && binding.modelConfigId !== snapshot.modelConfigId) ||
      (binding.providerProfileId !== undefined && binding.providerProfileId !== snapshot.providerProfileId) ||
      (binding.providerConnectionId !== undefined && binding.providerConnectionId !== snapshot.providerConnectionId) ||
      (binding.adapterId !== undefined && binding.adapterId !== snapshot.adapterId) ||
      (binding.contractVersion !== undefined && binding.contractVersion !== snapshot.contractVersion) ||
      (binding.upstreamModel !== undefined && binding.upstreamModel !== snapshot.upstreamModel) ||
      request.providerId !== snapshot.providerProfileId ||
      request.model !== snapshot.upstreamModel
    ) {
      throw new Error('Resolved text runtime binding does not match the immutable run snapshot.')
    }
    if (
      request.content?.some((part) => part.type === 'image_url') &&
      binding.capabilities.supportsImageInput !== true
    ) {
      throw Object.assign(new Error('The selected text model does not support image input.'), {
        code: 'unsupported_image_input',
      })
    }
    effectiveTextParameters(request, resolveTextInputPolicy(request.model, binding.capabilities, { adapterId: snapshot.adapterId }).parameters, true)
    if (request.remoteConversationReceipt && (snapshot.adapterId!=='openai.chat-completions' || binding.capabilities.protocol!=='responses' || !this.options.resolveConversationReceipt)) throw new Error('Remote context requires the official OpenAI Responses service.')
    if (snapshot.adapterId === 'google.gemini-text') return executeGoogleNativeText(request, binding, this.options.httpClient, signal, onSubmission, this.options)
    if (snapshot.adapterId === 'bailian.anthropic' || snapshot.adapterId === 'bailian.dashscope') return executeBailianAlternateText(request, binding, this.options.httpClient, signal, onSubmission, this.options)
    if (snapshot.adapterId === 'bailian.responses' || snapshot.adapterId === 'bailian.chat-completions') assertBailianTextRequest(request, binding)
    if (snapshot.adapterId === 'minimax.anthropic') return executeMiniMaxAnthropic(request, binding, this.options.httpClient, signal, onSubmission, this.options)
    if (snapshot.adapterId === 'minimax.responses') assertMiniMaxAlternateTextRequest(request, binding)
    const protocol = binding.capabilities.protocol ?? 'chat-completions'
    const inputPolicy = resolveTextInputPolicy(
      request.model,
      { textToText: true, ...binding.capabilities },
      {
        protocol,
        adapterId: snapshot.adapterId,
      },
    )
    const imageParts = request.content?.filter((part) => part.type === 'image_url') ?? []
    if (
      imageParts.length > inputPolicy.image.maxReferences ||
      imageParts.some(
        (part) =>
          part.type === 'image_url' &&
          part.image_url.url.startsWith('data:') &&
          Buffer.byteLength(part.image_url.url.split(',')[1] ?? '', 'base64') > inputPolicy.image.maxBytes,
      )
    ) {
      throw Object.assign(new Error('Text image payload exceeds the selected model input limits.'), {
        code: 'text_context_limit_exceeded',
      })
    }
    if (
      binding.executionScope &&
      (binding.executionScope.protocol !== protocol ||
        binding.executionScope.tokenParameter !== binding.capabilities.tokenParameter)
    ) {
      throw Object.assign(new Error('The text execution protocol no longer matches its immutable scope.'), {
        code: 'text_binding_scope_changed',
      })
    }
    if (
      protocol === 'responses' &&
      snapshot.adapterId !== 'openai.chat-completions' &&
      snapshot.adapterId !== 'volcengine.ark-chat-completions' &&
      snapshot.adapterId !== 'minimax.responses' &&
      snapshot.adapterId !== 'bailian.responses'
    ) {
      throw Object.assign(new Error('Responses is unavailable for the selected Main text adapter.'), {
        code: 'text_protocol_unsupported',
      })
    }
    const chatInput =
      request.content ??
      this.options.formatInput?.(request.messages) ??
      request.messages.map((message) => `${message.role}: ${message.content}`).join('\n\n')
    const normalized =
      protocol === 'responses'
        ? buildResponsesRequest({
            model: request.model,
            input: request.content ?? chatInput,
            ...(request.content
              ? {}
              : {
                  messages: request.messages.map((message) => ({
                    role: message.role,
                    content: message.content,
                  })),
                }),
            maxOutputTokens: request.maxTokens,
            ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
            capabilities: binding.capabilities,
          })
        : buildChatCompletionRequest({
            model: request.model,
            input: chatInput,
            ...(request.content || this.options.formatInput ? {} : { messages: request.messages }),
            maxOutputTokens: request.maxTokens,
            ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
            capabilities: binding.capabilities,
          })
    // Count the protocol's final text parts once, including Main-materialized
    // document/Markdown content and video sampling explanations/timestamps.
    const normalizedBody = normalized.body
    const inputCharacters =
      'messages' in normalizedBody
        ? normalizedBody.messages.reduce(
            (sum, message) =>
              sum +
              (typeof message.content === 'string'
                ? message.content.length
                : message.content.reduce((total, part) => total + (part.type === 'text' ? part.text.length : 0), 0)),
            0,
          )
        : normalizedBody.input.reduce(
            (sum, message) =>
              sum +
              message.content.reduce((total, part) => total + (part.type === 'input_text' ? part.text.length : 0), 0),
            0,
          )
    const maxInputChars = Math.min(
      textGenerationInputLimits.maxTotalInputCharacters,
      binding.capabilities.maxInputChars ?? textGenerationInputLimits.maxTotalInputCharacters,
    )
    if (!Number.isSafeInteger(maxInputChars) || maxInputChars < 1 || inputCharacters > maxInputChars) {
      throw Object.assign(new Error('Text context exceeds the selected model input character limit.'), {
        code: 'text_context_limit_exceeded',
      })
    }
    const streamingClient = this.options.httpClient as Partial<ProviderStreamingHttpClient>
    const streamed = typeof streamingClient.stream === 'function'
    const responseByteLimit = this.options.maxResponseBytes ?? 1_048_576
    const decoder = protocol === 'responses' ? new ResponsesSseDecoder({
      contract: resolveResponsesStreamContract(snapshot.adapterId, protocol),
      limits: { maxTotalBytes: responseByteLimit, maxFrameBytes: Math.min(262_144, responseByteLimit) },
    }) : new TextSseDecoder()
    const captureUsage = async (payload: unknown, completeness: 'complete' | 'partial') => {
      const normalizedUsage = normalizeProviderUsage({
        contract: protocol === 'responses' ? 'responses' : 'chat-completions',
        payload,
        receiptRevision: protocol === 'responses' ? 'responses-usage-v1' : 'chat-usage-v1',
        completeness,
      })
      const revision = `${protocol}-v1-${createHash('sha256')
        .update(JSON.stringify([binding.executionScope?.evidenceScope, normalizedUsage]))
        .digest('hex')}`
      await recordCanonicalUsageReceipt(
        { kind: 'run', id: request.runId },
        normalizedUsage.map((metric) => ({
          ...metric,
          evidence: {
            ...metric.evidence,
            ...(metric.evidence.kind === 'reported' ? { receiptRevision: revision } : {}),
          },
        })),
      )
    }
    if (request.nativeMedia?.length && snapshot.adapterId === 'volcengine.ark-chat-completions') {
      const nativeEndpoint = new URL(binding.baseUrl)
      if (nativeEndpoint.protocol !== 'https:' || nativeEndpoint.hostname !== 'ark.cn-beijing.volces.com' || nativeEndpoint.port || nativeEndpoint.username || nativeEndpoint.password || nativeEndpoint.search || nativeEndpoint.hash || !['', '/', '/api/v3', '/api/v3/'].includes(nativeEndpoint.pathname))
        throw new Error('Official Ark native media cannot use a third-party service route.')
    }
    const nativeBody = snapshot.adapterId === 'bailian.chat-completions'
      ? compileBailianChatBody(normalizedBody, request, { baseUrl: binding.baseUrl, upstreamModel: snapshot.upstreamModel }, streamed)
      : appendArkNativeMedia(normalizedBody, snapshot.adapterId, request.model, protocol, request.nativeMedia ?? [])
    const conversation=request.remoteConversationReceipt ? await this.options.resolveConversationReceipt!(snapshot.modelConfigId,request.remoteConversationReceipt,binding) : undefined
    const requestBody = JSON.stringify({ ...nativeBody, ...(conversation?{conversation}:{}), ...(streamed ? { stream: true } : {}) })
    if (Buffer.byteLength(requestBody, 'utf8') > 32 * 1024 * 1024) {
      throw Object.assign(new Error('The complete text request exceeds the 32 MiB serialized input limit.'), {
        code: 'text_context_limit_exceeded',
      })
    }
    const wireRequest: ProviderHttpRequest = {
      method: 'POST',
      url: new URL(textProviderEndpoint(snapshot.adapterId, binding.baseUrl, protocol)),
      headers: {
        ...(binding.authorizationHeaders ?? { Authorization: `Bearer ${binding.apiKey}` }),
        'Content-Type': 'application/json',
      },
      body: requestBody,
      // Reasoning models may spend more than 30s before their first visible
      // token. Keep one bounded request rather than prematurely losing it.
      timeoutMs: this.options.timeoutMs ?? 600_000,
      timeouts: {
        responseHeadersMs: this.options.timeoutMs ?? 120_000,
        firstEventMs: this.options.timeoutMs ?? 120_000,
        streamIdleMs: this.options.timeoutMs ?? 120_000,
        totalMs: this.options.timeoutMs ?? 600_000,
        ...this.options.timeouts,
      },
      signal,
      correlationId: request.runId,
      expectedContent: streamed ? 'binary' : 'json',
      maxResponseBytes: responseByteLimit,
    }
    let streamDecodeError: Error | undefined
    let streamRequestId: string | undefined
    let streamContentType = 'text/event-stream'
    const jsonChunks: Uint8Array[] = []
    let jsonBytes = 0
    let receivedBytes = 0
    let sawResponse = false
    let responseStatus: number | undefined
    let jsonTerminalKind: 'completed' | 'incomplete' | 'failed' | undefined
    let jsonSawText = false
    const networkStartedAt = Date.now()
    const timings: Record<string, number> = {}
    const mark = (name: string) => {
      if (timings[name] !== undefined) return
      timings[name] = Math.max(0,Date.now()-networkStartedAt)
      const stages = { headersMs: 'headers', firstEventMs: 'first_event', firstTextMs: 'first_text', terminalMs: 'terminal' } as const
      const stage = stages[name as keyof typeof stages]
      if (stage) publishTextStageTiming(request.runId, stage, timings[name]!)
    }
    signal.throwIfAborted()
    publishTextRequestContract(wireRequest, snapshot.adapterId, protocol)
    onSubmission()
    try {
    const response = await (streamed
      ? (this.options.httpClient as ProviderStreamingHttpClient).stream(wireRequest, {
          async start(head) {
            sawResponse = true
            mark('headersMs')
            responseStatus = head.status
            streamContentType = head.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase() ?? ''
            const value = head.headers['x-request-id'] ?? head.headers['request-id'] ?? head.headers['trace-id']
            if (value && /^[A-Za-z0-9._:-]{1,128}$/u.test(value)) streamRequestId = value
          },
          async write(chunk) {
            receivedBytes += chunk.byteLength
            // Some compatible Responses servers return JSON even when asked to
            // stream. Consume that same response once; never submit again.
            if (streamContentType === 'application/json' || streamContentType.endsWith('+json')) {
              jsonBytes += chunk.byteLength
              if (jsonBytes > wireRequest.maxResponseBytes) {
                throw Object.assign(new Error('Text response exceeded its byte limit.'), {
                  code: 'responses_payload_invalid',
                })
              }
              jsonChunks.push(chunk.slice())
              return { eventReceived: true }
            }
            try {
              if (streamDecodeError) return { stop: true }
              const previousEvents = decoder instanceof ResponsesSseDecoder
                ? decoder.getActivityEventCount() : decoder.getProgressSnapshot().eventCount
              decoder.write(chunk)
              const progress = decoder.getProgressSnapshot()
              if (progress.eventCount) mark('firstEventMs')
              if (progress.sawText) mark('firstTextMs')
              if (progress.terminal) mark('terminalMs')
              if (decoder.isComplete()) {
                // Validate all data already present in this chunk before
                // asking the shared transport to end the read normally.
                decoder.finish()
                return { stop: true }
              }
              const activityEvents = decoder instanceof ResponsesSseDecoder
                ? decoder.getActivityEventCount() : decoder.getProgressSnapshot().eventCount
              return { eventReceived: activityEvents > previousEvents }
            } catch (error: unknown) {
              if (error instanceof Error && isTextProtocolErrorCode((error as { code?: unknown }).code)) {
                streamDecodeError = error
                return { stop: true }
              }
              throw error
            }
          },
          async close() {},
          async abort() {},
        })
      : this.options.httpClient.request(wireRequest)
    ).catch(async (error: unknown) => {
      const snapshot = decoder.getUsageSnapshot()
      await captureUsage({ usage: snapshot.usage }, snapshot.completeness)
      // FetchProviderHttpClient classifies sink failures as local I/O. Preserve
      // our closed protocol error without changing the transport or resending.
      if (streamDecodeError) {
        throw Object.assign(new Error('Text provider returned an invalid text stream.'), {
          code: (streamDecodeError as Error & { code: string }).code,
          ...(streamRequestId ? { requestId: streamRequestId } : {}),
        })
      }
      throw error
    })
    sawResponse = true
    responseStatus = response.status
    streamRequestId ??= response.providerRequestId
    if (!streamed || response.status < 200 || response.status >= 300) receivedBytes = response.body.byteLength
    if (streamDecodeError) {
      const snapshot = decoder.getUsageSnapshot()
      await captureUsage({ usage: snapshot.usage }, snapshot.completeness)
      throw Object.assign(new Error('Text provider returned an invalid text stream.'), {
        code: (streamDecodeError as Error & { code: string }).code,
        ...(streamRequestId ? { requestId: streamRequestId } : {}),
      })
    }
    if (response.status < 200 || response.status >= 300) {
      let rejectedPayload: unknown
      try {
        rejectedPayload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(response.body))
      } catch {
        /* An invalid error body provides no trustworthy usage. */
      }
      await captureUsage(rejectedPayload, 'complete')
      const parameter = rejectedParameter(rejectedPayload)
      throw Object.assign(new Error('Text provider rejected the request.'), {
        code: 'http',
        status: response.status,
        requestId: response.providerRequestId,
        ...(parameter ? { parameter } : {}),
      })
    }
    let payload: unknown
    let responseWasStreamed = streamed && streamContentType === 'text/event-stream'
    try {
      if (responseWasStreamed) {
        payload = decoder.finish()
      } else {
        let body = response.body
        if (streamed) {
          body = new Uint8Array(jsonBytes)
          let offset = 0
          for (const chunk of jsonChunks) {
            body.set(chunk, offset)
            offset += chunk.byteLength
          }
        }
        const responseText = new TextDecoder('utf-8', { fatal: true }).decode(body)
        const contentType = response.headers['content-type']?.toLowerCase() ?? ''
        const isSse = contentType.includes('text/event-stream') || responseText.trimStart().startsWith('data:')
        if (isSse) {
          responseWasStreamed = true
          decoder.write(body)
          payload = decoder.finish()
        } else {
          payload = JSON.parse(responseText)
        }
      }
    } catch (error: unknown) {
      const snapshot = decoder.getUsageSnapshot()
      await captureUsage({ usage: snapshot.usage }, snapshot.completeness)
      const providerCode = (error as { code?: unknown }).code
      throw Object.assign(
        new Error(
          protocol === 'responses'
            ? 'Text provider returned an invalid Responses result.'
            : 'Text provider returned invalid JSON.',
        ),
        {
          code: isTextProtocolErrorCode(providerCode)
            ? providerCode
            : protocol === 'responses'
              ? 'responses_payload_invalid'
              : 'response',
          requestId: response.providerRequestId,
        },
      )
    }
    const usageCompleteness = responseWasStreamed ? decoder.getUsageSnapshot().completeness : 'complete'
    if (!responseWasStreamed && payload && typeof payload === 'object' && !Array.isArray(payload)) {
      const record = payload as Record<string, unknown>
      if (protocol === 'responses') {
        if (record.status === 'completed' || record.status === 'incomplete' || record.status === 'failed') jsonTerminalKind = record.status
        jsonSawText = typeof record.output_text === 'string' && record.output_text.length > 0 || Array.isArray(record.output) && record.output.some((item: unknown) => {
          if (!item || typeof item !== 'object' || !('content' in item) || !Array.isArray(item.content)) return false
          return item.content.some((part: unknown) => part && typeof part === 'object' && 'type' in part && part.type === 'output_text' && 'text' in part && typeof part.text === 'string' && part.text.length > 0)
        })
      } else if (Array.isArray(record.choices)) {
        const choice = record.choices[0] as { finish_reason?: unknown; message?: { content?: unknown } } | undefined
        jsonTerminalKind = choice?.finish_reason === 'length' ? 'incomplete' : record.error ? 'failed' : 'completed'
        jsonSawText = typeof choice?.message?.content === 'string' && choice.message.content.length > 0
      }
    }
    let decoded: Pick<OpenAiLlmResult, 'text' | 'model'> | undefined
    try {
      decoded = protocol === 'responses' ? parseOpenAiResponsesResponse(payload) : parseOpenAiLlmResponse(payload)
    } catch (error: unknown) {
      await captureUsage(payload, 'partial')
      throw Object.assign(
        new Error(
          protocol === 'responses'
            ? 'Text provider returned an invalid Responses result.'
            : 'Text provider returned no message text.',
        ),
        {
          ...(jsonTerminalKind === 'incomplete' ? { partialText: (() => {
            const record = payload as Record<string, unknown>
            if (protocol === 'responses') {
              if (typeof record.output_text === 'string') return record.output_text.slice(0, 1_000_000)
              if (Array.isArray(record.output)) return record.output.flatMap((item: unknown) => {
                if (!item || typeof item !== 'object' || !('type' in item) || item.type !== 'message' || !('content' in item) || !Array.isArray(item.content)) return []
                return item.content.flatMap((part: unknown) => part && typeof part === 'object' && 'type' in part && part.type === 'output_text' && 'text' in part && typeof part.text === 'string' ? [part.text] : [])
              }).join('').slice(0, 1_000_000)
            }
            const choice = (record.choices as { message?: { content?: unknown } }[] | undefined)?.[0]
            return typeof choice?.message?.content === 'string' ? choice.message.content.slice(0, 1_000_000) : ''
          })() } : {}),
          code: isTextProtocolErrorCode((error as { code?: unknown }).code)
            ? (error as { code: string }).code
            : 'response',
          requestId: response.providerRequestId,
        },
      )
    }
    if (!decoded) {
      await captureUsage(payload, 'partial')
      throw Object.assign(new Error('Text provider returned no message text.'), {
        code: 'response',
        requestId: response.providerRequestId,
      })
    }
    await captureUsage(payload, usageCompleteness)
    const payloadRecord = payload as Record<string, unknown>
    const usage =
      protocol === 'responses'
        ? normalizeResponsesUsage(payloadRecord.usage)
        : normalizeChatCompletionUsage(payloadRecord.usage)
    const tokenParameter =
      protocol === 'responses'
        ? 'max_output_tokens'
        : 'max_tokens' in normalizedBody
          ? 'max_tokens'
          : 'max_completion_tokens'
    const normalizedBudget = (normalizedBody as Record<string, unknown>)[tokenParameter]
    mark('totalMs')
    const effectiveConfiguration: JsonObject = Object.freeze({
      timings: Object.freeze({ ...timings }),
      ...(protocol === 'responses' ? { protocol } : {}),
      model: normalizedBody.model,
      tokenParameter,
      maxTokens: typeof normalizedBudget === 'number' ? normalizedBudget : request.maxTokens,
      temperatureApplied: 'temperature' in normalizedBody,
      ...(binding.executionScope ? { executionScope: binding.executionScope } : {}),
      ...('temperature' in normalizedBody ? { temperature: normalizedBody.temperature ?? 0 } : {}),
    })
    return Object.freeze({
      text: decoded.text,
      model: decoded.model || request.model,
      warnings: normalized.warnings,
      effectiveConfiguration,
      ...(usage ? { usage, usageCompleteness } : {}),
      ...(response.providerRequestId ? { requestId: response.providerRequestId } : {}),
    })
    } catch (error) {
      if (error instanceof Error) {
        const progress = decoder.getProgressSnapshot()
        const transport = error as Error & { code?: unknown; details?: { timeoutStage?: unknown }; diagnostic?: { httpStatus?: number }; requestId?: unknown; providerRequestId?: unknown }
        responseStatus ??= transport.diagnostic?.httpStatus
        if (responseStatus !== undefined) sawResponse = true
        const timeoutStage = transport.details?.timeoutStage
        const code = typeof transport.code === 'string' ? transport.code : ''
        const stage = ['request_headers', 'first_event', 'stream_idle', 'total'].includes(String(timeoutStage))
          ? timeoutStage as 'request_headers' | 'first_event' | 'stream_idle' | 'total'
          : code === 'http' ? 'http_response'
          : ['responses_stream_incomplete', 'responses_incomplete', 'responses_stream_provider_error'].includes(code)
            ? 'stream_terminal'
          : code.startsWith('responses_stream_') ? 'stream_parse'
          : isTextProtocolErrorCode(code) || code === 'response'
            ? 'protocol'
            : !sawResponse ? 'request_headers' : progress.eventCount ? 'stream_idle' : 'first_event'
        const requestId = streamRequestId ?? transport.providerRequestId ?? transport.requestId
        const terminalKind = progress.terminalKind ?? jsonTerminalKind
        Object.assign(error, {
          ...(decoder.getPartialText().trim() ? { partialText: decoder.getPartialText() } : {}),
          textDiagnostic: {
            diagnosticId: /^[A-Za-z0-9._:-]{1,128}$/u.test(request.runId) ? request.runId : `text:${createHash('sha256').update(request.runId).digest('hex')}`,
            stage,
            protocol: protocol === 'responses' ? 'responses' : 'chat_completions',
            terminal: progress.terminal || jsonTerminalKind !== undefined,
            ...(terminalKind ? { terminalKind } : {}),
            ...(Number.isInteger(responseStatus) && responseStatus! >= 100 && responseStatus! <= 599 ? { httpStatus: responseStatus } : {}),
            receivedBytes,
            timings: { ...timings, totalMs: Math.max(0,Date.now()-networkStartedAt) },
            elapsedMs: Math.max(0, Date.now() - networkStartedAt),
            sawResponse,
            sawText: progress.sawText || jsonSawText,
            ...(decoder instanceof ResponsesSseDecoder ? decoder.getDiagnosticSnapshot() : {}),
            ...(typeof requestId === 'string' && /^[A-Za-z0-9._:-]{1,128}$/u.test(requestId) ? { providerRequestId: requestId } : {}),
          },
        })
      }
      throw error
    }
  }
}

// Connection tests are billable Provider calls too. Keep their transport and
// decoding path identical to V2 text generation so they inherit bounded reads,
// cancellation, redirect policy, correlation IDs, and safe diagnostics.
export const generateOpenAiTextConnectionTest = async (
  httpClient: ProviderHttpClient,
  input: OpenAiTextConnectionTestInput,
): Promise<OpenAiLlmResult> => {
  const gateway = new OpenAiTextProviderGateway({
    httpClient,
    formatInput: (messages) => messages.map((message) => message.content).join('\n\n'),
    resolveBinding: async (snapshot) => {
      if (snapshot.providerProfileId !== input.providerId || snapshot.upstreamModel !== input.model) {
        throw new Error('Connection-test text provider binding does not match the requested model.')
      }
      return {
        modelConfigId: snapshot.modelConfigId,
        providerProfileId: input.providerId,
        providerConnectionId: snapshot.providerConnectionId,
        adapterId: 'openai.chat-completions',
        contractVersion: 1,
        upstreamModel: input.model,
        baseUrl: input.baseUrl,
        apiKey: input.apiKey,
        accountScope: `connection-test:${input.providerId}`,
        capabilities: input.capabilities,
      }
    },
  })
  const result = await gateway.generate(
    {
      runId: input.correlationId,
      providerId: input.providerId,
      model: input.model,
      runtimeBinding: {
        modelConfigId: 'connection-test-model',
        providerProfileId: input.providerId,
        providerConnectionId: 'connection-test-connection',
        adapterId: 'openai.chat-completions',
        contractVersion: 1,
        upstreamModel: input.model,
      },
      messages: [Object.freeze({ role: 'user' as const, content: input.input })],
      maxTokens: input.maxOutputTokens,
      effectiveConfiguration: Object.freeze({ source: 'connection-test' }),
    },
    input.signal ?? new AbortController().signal,
  )
  return Object.freeze({
    text: result.text,
    model: result.model,
    warnings: result.warnings,
  })
}
