import { parseOpenAiResponsesResponse } from '../../../media/openAiLlm'
import type { TextProtocolErrorCode } from '../../../media/textProtocolErrors'
import { normalizeResponsesUsage } from '../../../usage/CanonicalUsageNormalization'
import { GENERATION_TEXT_DIAGNOSTIC_EVENT_TYPES, type GenerationTextDiagnostic } from '@hoodmagic/generation-core'
import {
  DEFAULT_RESPONSES_STREAM_LIMITS,
  type ResponsesSseDecoderOptions,
  type ResponsesStreamContract,
  type ResponsesStreamLimits,
} from './ResponsesStreamContract'

type ResponseStreamSnapshot = Readonly<{
  usage?: Readonly<Record<string, number>>
  completeness: 'complete' | 'partial'
}>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

const error = (code: TextProtocolErrorCode, message: string): Error => Object.assign(new Error(message), { code })
const diagnosticCoreEventTypes = new Set<string>(GENERATION_TEXT_DIAGNOSTIC_EVENT_TYPES.filter(
  type => type !== 'auxiliary_event' && type !== 'unknown_event',
))

const isOptionalDoneLinePrefix = (line: string): boolean => {
  if (['d', 'da', 'dat', 'data'].includes(line)) return true
  if (!line.startsWith('data:')) return false
  const value = line.slice(5).trimStart()
  return '[DONE]'.startsWith(value) || value.startsWith('[DONE]') && !value.slice('[DONE]'.length).trim()
}

const knownNonTextEvents = new Set([
  'response.created',
  'response.queued',
  'response.in_progress',
  'response.output_item.added',
  'response.output_item.done',
  'response.content_part.added',
  'response.content_part.done',
  'response.output_text.annotation.added',
  'response.reasoning_summary_text.delta',
  'response.reasoning_summary_text.done',
  'response.reasoning_summary_part.added',
  'response.reasoning_summary_part.done',
  'response.reasoning_text.delta',
  'response.reasoning_text.done',
  'response.refusal.delta',
  'response.refusal.done',
  'response.function_call_arguments.delta',
  'response.function_call_arguments.done',
  'response.file_search_call.in_progress',
  'response.file_search_call.searching',
  'response.file_search_call.completed',
  'response.web_search_call.in_progress',
  'response.web_search_call.searching',
  'response.web_search_call.completed',
  'response.custom_tool_call_input.delta',
  'response.custom_tool_call_input.done',
  'response.mcp_call_arguments.delta',
  'response.mcp_call_arguments.done',
  'response.mcp_call.in_progress',
  'response.mcp_call.completed',
  'response.mcp_call.failed',
  'response.mcp_list_tools.in_progress',
  'response.mcp_list_tools.completed',
  'response.mcp_list_tools.failed',
  'response.code_interpreter_call.in_progress',
  'response.code_interpreter_call.interpreting',
  'response.code_interpreter_call.completed',
])

// Ark documents these as auxiliary tool/input/reasoning events. Their payloads
// remain excluded from generated text and are never retained in diagnostics.
const arkNonTextEvents = new Set([
  'response.reasoning_raw_text.delta', 'response.reasoning_raw_text.done',
  'response.transcription_part.added', 'response.transcription_part.done',
  'response.transcription_text.delta', 'response.transcription_text.done',
  'response.agent_tool_call.in_progress', 'response.agent_tool_call.completed',
  'response.image_process_call.in_progress', 'response.image_process_call.completed',
  'response.image_process_call.progressing',
  'response.mcp_approval_request',
  'response.knowledge_search_call.in_progress', 'response.knowledge_search_call.searching',
  'response.knowledge_search_call.completed', 'response.knowledge_search_call.failed',
  'response.doubao_app_call.in_progress', 'response.doubao_app_call.completed', 'response.doubao_app_call.failed',
  'response.doubao_app_call_block.added', 'response.doubao_app_call_block.done',
  'response.doubao_app_call_output_text.delta', 'response.doubao_app_call_output_text.done',
  'response.doubao_app_call_reasoning_text.delta', 'response.doubao_app_call_reasoning_text.done',
  'response.doubao_app_call_reasoning_search.in_progress', 'response.doubao_app_call_reasoning_search.searching',
  'response.doubao_app_call_reasoning_search.completed',
  'response.doubao_app_call_search.in_progress', 'response.doubao_app_call_search.searching', 'response.doubao_app_call_search.completed',
])

/**
 * Decodes the OpenAI Responses SSE event contract. It only accumulates
 * response.output_text events and requires a response.completed terminal
 * event. Reasoning, tools, and other output items remain excluded from the
 * visible Canvas document.
 */
export class ResponsesSseDecoder {
  private readonly decoder = new TextDecoder('utf-8', { fatal: true })
  private pending = ''
  private dataLines: string[] = []
  private eventName = ''
  private readonly parts = new Map<string, { outputIndex: number; contentIndex: number; text: string; done: boolean; itemId?: string }>()
  private completedText: string | undefined
  private model = ''
  private usage: Readonly<Record<string, number>> | undefined
  private terminal: 'completed' | 'incomplete' | 'failed' | undefined
  private doneMarker = false
  private invalid = false
  private eventCount = 0
  private responseId: string | undefined
  private lastSequence: number | undefined
  private readonly outputItemIds = new Map<number, string>()
  private readonly outputItemIndices = new Map<string, number>()
  private readonly contract: ResponsesStreamContract
  private readonly limits: ResponsesStreamLimits
  private totalBytes = 0
  private frameBytes = 0
  private activityEventCount = 0
  private diagnosticEventType: GenerationTextDiagnostic['eventType']
  private observedEventType: string | undefined
  private eventShape: GenerationTextDiagnostic['eventShape']

  constructor(options?: string | ResponsesSseDecoderOptions) {
    // Preserve the previously explicit Ark constructor contract for callers.
    // The compatible metadata extension requires a Main-resolved contract.
    this.contract = typeof options === 'string'
      ? options === 'volcengine.ark-chat-completions' ? 'ark-responses-v1' : 'standard-responses-v1'
      : options?.contract ?? 'standard-responses-v1'
    this.limits = Object.freeze({ ...DEFAULT_RESPONSES_STREAM_LIMITS, ...(typeof options === 'object' ? options.limits : {}) })
    if (Object.values(this.limits).some(value => !Number.isSafeInteger(value) || value < 1)) {
      throw new Error('Responses stream limits must be positive integers.')
    }
  }

  getActivityEventCount(): number {
    return this.activityEventCount
  }

  getDiagnosticSnapshot(): Pick<GenerationTextDiagnostic, 'eventType' | 'observedEventType' | 'eventShape'> {
    return { ...(this.diagnosticEventType ? { eventType: this.diagnosticEventType } : {}), ...(this.observedEventType ? { observedEventType: this.observedEventType } : {}), ...(this.eventShape ? { eventShape: this.eventShape } : {}) }
  }

  getProgressSnapshot(): Readonly<{ eventCount: number; terminal: boolean; terminalKind?: 'completed' | 'incomplete' | 'failed'; sawText: boolean }> {
    return { eventCount: this.eventCount, terminal: this.terminal !== undefined, ...(this.terminal ? { terminalKind: this.terminal } : {}), sawText: this.visibleText().length > 0 || Boolean(this.completedText) }
  }
  getPartialText(): string { return this.visibleText().slice(0, 1_000_000) }

  isComplete(): boolean {
    return this.terminal === 'completed' && !this.invalid
  }

  getUsageSnapshot(): ResponseStreamSnapshot {
    return {
      ...(this.usage ? { usage: this.usage } : {}),
      completeness: this.terminal === 'completed' && !this.invalid ? 'complete' : 'partial',
    }
  }

  write(chunk: Uint8Array): void {
    try {
      this.totalBytes += chunk.byteLength
      if (this.totalBytes > this.limits.maxTotalBytes) {
        throw error('responses_stream_limit_exceeded', 'Responses stream exceeded its total byte limit.')
      }
      this.pending += this.decoder.decode(chunk, { stream: true })
      this.drain()
      this.assertFrameLimit(Buffer.byteLength(this.pending, 'utf8'))
    } catch (cause) {
      this.invalid = true
      if (cause instanceof Error && 'code' in cause) throw cause
      throw error('responses_stream_invalid_frame', 'Responses stream returned invalid UTF-8.')
    }
  }

  private drain(final = false): void {
    while (true) {
      const index = this.pending.search(/[\r\n]/u)
      if (index < 0) break
      // A CRLF delimiter may be split across two transport chunks.
      if (!final && this.pending[index] === '\r' && index === this.pending.length - 1) break
      const line = this.pending.slice(0, index)
      const delimiterLength = this.pending[index] === '\r' && this.pending[index + 1] === '\n' ? 2 : 1
      this.pending = this.pending.slice(index + delimiterLength)
      this.consumeLine(line, delimiterLength)
    }
  }

  private assertFrameLimit(pendingBytes = 0): void {
    if (this.frameBytes + pendingBytes > this.limits.maxFrameBytes) {
      throw error('responses_stream_limit_exceeded', 'Responses stream exceeded its event frame byte limit.')
    }
  }

  private consumeLine(line: string, delimiterBytes = 0): void {
    this.frameBytes += Buffer.byteLength(line, 'utf8') + delimiterBytes
    this.assertFrameLimit()
    if (line === '') {
      this.dispatchEvent()
      this.frameBytes = 0
      return
    }
    if (line.startsWith(':')) return
    const colon = line.indexOf(':')
    const field = colon < 0 ? line : line.slice(0, colon)
    const rawValue = colon < 0 ? '' : line.slice(colon + 1)
    const value = rawValue.startsWith(' ') ? rawValue.slice(1) : rawValue
    if (field === 'data') this.dataLines.push(value)
    else if (field === 'event') this.eventName = value
  }

  private dispatchEvent(): void {
    const data = this.dataLines.join('\n').trim()
    const eventName = this.eventName
    this.dataLines = []
    this.eventName = ''
    if (!data) return
    if (data === '[DONE]') {
      if (this.doneMarker) throw error('responses_stream_trailing_data', 'Responses stream ended twice.')
      if (this.terminal !== 'completed') {
        throw error('responses_stream_incomplete', 'Responses stream ended without a completed response.')
      }
      this.doneMarker = true
      return
    }
    if (this.doneMarker || this.terminal) {
      throw error('responses_stream_trailing_data', 'Responses stream returned data after completion.')
    }
    this.diagnosticEventType = undefined
    this.observedEventType = undefined
    this.eventShape = undefined
    let frame: unknown
    try {
      frame = JSON.parse(data)
    } catch {
      throw error('responses_stream_invalid_frame', 'Responses stream returned invalid JSON.')
    }
    if (!isRecord(frame) || typeof frame.type !== 'string') {
      throw error('responses_stream_invalid_frame', 'Responses stream frame is invalid.')
    }
    const type = frame.type
    this.observedEventType = /^(?:response\.[a-z][a-z0-9_.]{0,87}|error)$/u.test(type) ? type : undefined
    this.eventShape = Object.fromEntries(['type','response','delta','item','error','sequence_number','output_index','content_index','item_id','response_id'].flatMap(key => {
      if (!(key in frame)) return []
      const value = frame[key]
      const kind = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value
      return ['string','number','boolean','object','array','null'].includes(kind) ? [[key,kind]] : []
    })) as GenerationTextDiagnostic['eventShape']
    this.diagnosticEventType = diagnosticCoreEventTypes.has(type)
      ? type as GenerationTextDiagnostic['eventType']
      : knownNonTextEvents.has(type) || this.contract === 'ark-responses-v1' && arkNonTextEvents.has(type)
        ? 'auxiliary_event' : 'unknown_event'
    if (eventName && eventName !== type) {
      throw error('responses_stream_invalid_frame', 'Responses stream frame event name disagrees with its type.')
    }
    if (this.eventCount >= this.limits.maxEvents) {
      throw error('responses_stream_limit_exceeded', 'Responses stream exceeded its event count limit.')
    }
    if (frame.sequence_number !== undefined) {
      if (!Number.isSafeInteger(frame.sequence_number) || (frame.sequence_number as number) < 0 ||
        this.lastSequence !== undefined && (frame.sequence_number as number) <= this.lastSequence) {
        throw error('responses_stream_invalid_frame', 'Responses sequence is invalid or duplicated.')
      }
      this.lastSequence = frame.sequence_number as number
    }
    const response = isRecord(frame.response) ? frame.response : undefined
    if (response?.id !== undefined && frame.response_id !== undefined && response.id !== frame.response_id) {
      throw error('responses_stream_invalid_frame', 'Responses frame response identities disagree.')
    }
    const responseId = response?.id ?? frame.response_id
    if (responseId !== undefined) {
      if (typeof responseId !== 'string' || !responseId.trim() || responseId.length > 256 || this.responseId && this.responseId !== responseId) {
        throw error('responses_stream_invalid_frame', 'Responses response identity changed.')
      }
      this.responseId = responseId
    }
    this.consume(frame)
    this.eventCount += 1
    // Metadata is a bounded side channel, not proof that generation advances.
    // Repeated metadata and SSE comments do not renew the transport idle timer.
    if (type !== 'response.metadata') this.activityEventCount += 1
  }

  private visibleText(): string {
    return [...this.parts.values()]
      .sort((left, right) => left.outputIndex - right.outputIndex || left.contentIndex - right.contentIndex)
      .map((part) => part.text)
      .join('')
  }

  private bindOutputItemIdentity(outputIndex: unknown, itemId: unknown): void {
    if (itemId === undefined) return
    const index = outputIndex ?? 0
    if (!Number.isSafeInteger(index) || (index as number) < 0 ||
      typeof itemId !== 'string' || !itemId.trim() || itemId.length > 256) {
      throw error('responses_stream_invalid_frame', 'Responses output item identity is invalid.')
    }
    const previousId = this.outputItemIds.get(index as number)
    if (previousId !== undefined && previousId !== itemId) {
      throw error('responses_stream_invalid_frame', 'Responses output item identity changed across events.')
    }
    const previousIndex = this.outputItemIndices.get(itemId)
    if (previousIndex !== undefined && previousIndex !== index) {
      throw error('responses_stream_invalid_frame', 'Responses output item identity changed its output position.')
    }
    this.outputItemIds.set(index as number, itemId)
    this.outputItemIndices.set(itemId, index as number)
  }

  private textPart(frame: Record<string, unknown>) {
    const outputIndex = frame.output_index ?? 0
    const contentIndex = frame.content_index ?? 0
    if (
      !Number.isSafeInteger(outputIndex) ||
      (outputIndex as number) < 0 ||
      !Number.isSafeInteger(contentIndex) ||
      (contentIndex as number) < 0
    ) {
      throw error('responses_stream_invalid_frame', 'Responses text indices are invalid.')
    }
    const key = `${outputIndex}:${contentIndex}`
    const itemId = frame.item_id
    this.bindOutputItemIdentity(outputIndex, itemId)
    let part = this.parts.get(key)
    if (!part) {
      part = { outputIndex: outputIndex as number, contentIndex: contentIndex as number, text: '', done: false, ...(typeof itemId === 'string' ? { itemId } : {}) }
      this.parts.set(key, part)
    }
    if (typeof itemId === 'string') {
      if (part.itemId && part.itemId !== itemId) throw error('responses_stream_invalid_frame', 'Responses text item identity changed.')
      part.itemId = itemId
    }
    if (part.done) throw error('responses_stream_trailing_data', 'Responses returned text after its part ended.')
    return part
  }

  private consume(frame: Record<string, unknown>): void {
    const type = typeof frame.type === 'string' ? frame.type : ''
    if (['response.output_item.added', 'response.output_item.done', 'response.content_part.added', 'response.content_part.done'].includes(type)) {
      this.bindOutputItemIdentity(frame.output_index, frame.item_id)
      if (isRecord(frame.item)) this.bindOutputItemIdentity(frame.output_index, frame.item.id)
    }
    if (type === 'response.output_text.delta') {
      if (typeof frame.delta !== 'string') {
        throw error('responses_stream_invalid_frame', 'Responses text delta is invalid.')
      }
      this.textPart(frame).text += frame.delta
      return
    }
    if (type === 'response.output_text.done') {
      if (typeof frame.text !== 'string') {
        throw error('responses_stream_invalid_frame', 'Responses completed text is invalid.')
      }
      const part = this.textPart(frame)
      if (part.text && frame.text !== part.text) {
        throw error('responses_stream_content_mismatch', 'Responses text events disagree about visible content.')
      }
      if (!part.text) part.text = frame.text
      part.done = true
      return
    }
    if (type === 'response.completed') {
      const response = isRecord(frame.response) ? frame.response : undefined
      if (!response || response.status !== 'completed') {
        throw error('responses_status_unknown', 'Responses stream completed without a completed response.')
      }
      if (Array.isArray(response.output)) {
        response.output.forEach((item, index) => {
          if (isRecord(item)) this.bindOutputItemIdentity(index, item.id)
        })
      }
      this.model = typeof response.model === 'string' ? response.model.trim() : ''
      this.usage = normalizeResponsesUsage(response.usage)
      this.terminal = 'completed'
      // The terminal response may contain the full output. Validate it with the
      // JSON contract as well, so a completed event cannot hide non-text output
      // or contradict previously delivered deltas.
      if (response.output !== undefined || response.output_text !== undefined || response.error != null) {
        const decoded = parseOpenAiResponsesResponse(response)
        const streamedText = this.visibleText()
        if (decoded && streamedText && decoded.text !== streamedText.trim()) {
          throw error('responses_stream_content_mismatch', 'Responses terminal output disagrees with its text events.')
        }
        this.completedText = decoded?.text
      }
      return
    }
    if (type === 'response.incomplete') {
      if (!isRecord(frame.response) || frame.response.status !== 'incomplete') {
        throw error('responses_stream_invalid_frame', 'Responses incomplete terminal is invalid.')
      }
      this.usage = normalizeResponsesUsage(isRecord(frame.response) ? frame.response.usage : undefined)
      this.terminal = 'incomplete'
      throw error('responses_incomplete', 'Responses stream ended as incomplete.')
    }
    if (type === 'response.failed' || type === 'error') {
      if (type === 'response.failed' && (!isRecord(frame.response) || frame.response.status !== 'failed')) {
        throw error('responses_stream_invalid_frame', 'Responses failed terminal is invalid.')
      }
      this.usage = normalizeResponsesUsage(isRecord(frame.response) ? frame.response.usage : undefined)
      this.terminal = 'failed'
      throw error('responses_stream_provider_error', 'Responses stream returned a provider error.')
    }
    if (type === 'response.metadata' && this.contract === 'openai-compatible-responses-v1') return
    if (knownNonTextEvents.has(type) || this.contract === 'ark-responses-v1' && arkNonTextEvents.has(type)) return
    throw error('responses_stream_unknown_event', 'Responses stream returned an unsupported event.')
  }

  finish(): unknown {
    try {
      this.pending += this.decoder.decode()
      this.drain(true)
      // A completed response is authoritative without the optional DONE
      // marker. The final received chunk can contain only a prefix of that
      // marker's unfinished SSE line; never reinterpret it as a whole frame.
      // Complete data lines and every non-marker suffix remain validated.
      if (this.terminal === 'completed' && !this.doneMarker &&
        this.dataLines.every(line => !line.trim()) && isOptionalDoneLinePrefix(this.pending)) {
        this.pending = ''
      }
      if (this.pending) {
        this.consumeLine(this.pending)
        this.pending = ''
      }
      this.dispatchEvent()
      const text = this.completedText ?? this.visibleText()
      if (this.invalid || this.terminal !== 'completed') {
        throw error('responses_stream_incomplete', 'Responses stream did not produce a completed visible result.')
      }
      if (!text.trim()) throw error('responses_no_visible_content', 'Responses completed without visible text.')
      return {
        model: this.model,
        status: 'completed',
        output_text: text,
        output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }],
        ...(this.usage ? { usage: this.usage } : {}),
      }
    } catch (cause) {
      this.invalid = true
      throw cause
    }
  }
}
