import { assertChatCompletionFinishReason, hasNonTextGenerationOutput } from '../../../media/openAiLlm'
import type { TextProtocolErrorCode } from '../../../media/textProtocolErrors'
import { normalizeChatCompletionUsage } from '../../../usage/CanonicalUsageNormalization'

const error = (code: TextProtocolErrorCode): Error => Object.assign(new Error(code), { code })

/** Incremental UTF-8/SSE decoder. Reasoning/tool payloads never enter the text document. */
export class TextSseDecoder {
  private decoder = new TextDecoder('utf-8', { fatal: true })
  private pending = ''
  private text = ''
  private done = false
  private model = ''
  private usage: Readonly<Record<string, number>> | undefined
  private usageCompleteness: 'complete' | 'partial' = 'partial'
  private invalid = false
  private dataLines: string[] = []
  private eventCount = 0
  private finishedChoice = false
  private terminalFailure = false
  private failureKind: 'incomplete' | 'failed' = 'failed'

  getProgressSnapshot(): Readonly<{
    eventCount: number
    terminal: boolean
    terminalKind?: 'completed' | 'incomplete' | 'failed'
    sawText: boolean
  }> {
    return {
      eventCount: this.eventCount,
      terminal: this.done || this.terminalFailure,
      ...(this.done
        ? { terminalKind: 'completed' as const }
        : this.terminalFailure
          ? { terminalKind: this.failureKind }
          : {}),
      sawText: this.text.length > 0,
    }
  }
  isComplete(): boolean {
    return this.done && !this.invalid
  }

  getUsageSnapshot(): Readonly<{ usage?: Readonly<Record<string, number>>; completeness: 'complete' | 'partial' }> {
    return {
      ...(this.usage ? { usage: this.usage } : {}),
      completeness: this.invalid ? 'partial' : this.usageCompleteness,
    }
  }
  /** Visible content only; never reasoning or raw SSE. Kept separately from successful results. */
  getPartialText(): string { return this.text.slice(0, 1_000_000) }
  write(chunk: Uint8Array): void {
    try {
      this.pending += this.decoder.decode(chunk, { stream: true })
      this.drain()
    } catch (cause) {
      this.invalid = true
      if (cause instanceof Error && 'code' in cause) throw cause
      throw error('text_stream_invalid_frame')
    }
  }
  private drain(final = false): void {
    while (true) {
      const index = this.pending.search(/[\r\n]/u)
      if (index < 0) break
      if (!final && this.pending[index] === '\r' && index === this.pending.length - 1) break
      const line = this.pending.slice(0, index)
      this.pending = this.pending.slice(
        index + (this.pending[index] === '\r' && this.pending[index + 1] === '\n' ? 2 : 1),
      )
      this.consumeLine(line)
    }
  }
  private consumeLine(line: string): void {
    if (!line) {
      this.dispatchEvent()
      return
    }
    if (line.startsWith(':')) return
    if (line.startsWith('data:')) this.dataLines.push(line.slice(5).replace(/^ /u, ''))
  }
  private dispatchEvent(): void {
    const data = this.dataLines.join('\n').trim()
    this.dataLines = []
    if (!data) return
    if (this.done) throw error('text_stream_trailing_data')
    if (data === '[DONE]') {
      this.done = true
      this.eventCount += 1
      return
    }
    const value = JSON.parse(data)
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw error('text_stream_invalid_frame')
    const usage = normalizeChatCompletionUsage(value.usage)
    if (usage) {
      // Replace cumulative counters; never add them to prior frames.
      this.usage = usage
      this.usageCompleteness =
        Array.isArray(value.choices) &&
        (value.choices.length === 0 ||
          value.choices.some(
            (choice: unknown) =>
              choice !== null &&
              typeof choice === 'object' &&
              'finish_reason' in choice &&
              typeof choice.finish_reason === 'string',
          ))
          ? 'complete'
          : 'partial'
    }
    if (value.error != null) {
      this.terminalFailure = true
      throw error('text_stream_provider_error')
    }
    if (!Array.isArray(value.choices)) throw error('text_stream_invalid_frame')
    if (typeof value.model === 'string') this.model = value.model
    for (const choice of value.choices ?? []) {
      if (!choice || typeof choice !== 'object' || Array.isArray(choice)) throw error('text_stream_invalid_frame')
      if (choice.index !== undefined && (!Number.isSafeInteger(choice.index) || choice.index < 0))
        throw error('text_stream_invalid_frame')
      if (choice.index !== undefined && choice.index !== 0) continue
      if (this.finishedChoice && typeof choice.delta?.content === 'string' && choice.delta.content.length > 0)
        throw error('text_stream_trailing_data')
      if (typeof choice.finish_reason === 'string') this.finishedChoice = true
      try {
        assertChatCompletionFinishReason(choice.finish_reason)
      } catch (cause) {
        this.terminalFailure = true
        this.failureKind = choice.finish_reason === 'length' ? 'incomplete' : 'failed'
        throw cause
      }
      if (hasNonTextGenerationOutput(choice.delta)) throw error('text_output_media_mismatch')
      if (typeof choice.delta?.content === 'string') this.text += choice.delta.content
    }
    this.eventCount += 1
  }
  finish(): unknown {
    try {
      this.pending += this.decoder.decode()
      this.drain(true)
      if (this.pending) {
        this.consumeLine(this.pending)
        this.pending = ''
      }
      this.dispatchEvent()
    } catch (cause) {
      this.invalid = true
      if (cause instanceof Error && 'code' in cause) throw cause
      throw error('text_stream_invalid_frame')
    }
    if (this.invalid || !this.done || !this.text.trim()) throw error('text_stream_incomplete')
    return {
      model: this.model,
      choices: [{ message: { content: this.text } }],
      ...(this.usage ? { usage: this.usage } : {}),
    }
  }
}
