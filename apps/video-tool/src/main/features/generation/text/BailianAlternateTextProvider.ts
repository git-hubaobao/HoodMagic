import { createHash } from 'node:crypto'
import type { ProviderHttpClient } from '@hoodmagic/video-core'
import { bailianTextModels, BAILIAN_QWEN_AUDIO_MODELS } from '../../../media/registry/bailianAlternateTextContract'
import { bailianNativeVideo, bailianOfficialTextEndpoint, bailianTextOutputLimit } from '../../../media/bailianTextMediaContract'
import { assertNativeTextMedia } from '../../../media/nativeTextMediaContract'
import { recordCanonicalUsageReceipt } from '../../../usage/CanonicalUsageReceiptEvents'
import type { CanonicalUsageMetric, UsageMetricName } from '../../../../shared/usage/canonicalUsageTypes'
import type { PreparedTextGenerationRequest } from './TextRequestMapper'
import type { TextProviderBinding, TextProviderGatewayResult } from './TextProviderGateway'
import { assertNativeTextFinish, executeNativeTextJson, failNativeText, type NativeTextJsonExecutionOptions } from './NativeTextJsonExecution'

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const fail = (message: string): never => { throw Object.assign(new Error(message), { code: 'text_protocol_unsupported' }) }
export const assertBailianTextRequest = (request: PreparedTextGenerationRequest, binding: TextProviderBinding): URL => {
  const adapter = request.runtimeBinding?.adapterId ?? ''
  if (!bailianTextModels(adapter).includes(request.model)) return fail('An exact reviewed Bailian model and protocol are required.')
  const responses = adapter === 'bailian.responses'
  if ((binding.capabilities.protocol ?? 'chat-completions') !== (responses ? 'responses' : 'chat-completions') ||
    binding.capabilities.tokenParameter !== (responses ? 'max_output_tokens' : 'max_tokens'))
    return fail('Bailian wire protocol cannot change within a frozen binding.')
  const url = bailianOfficialTextEndpoint(binding.baseUrl, responses ? 'responses' : adapter === 'bailian.anthropic' ? 'anthropic-messages' : adapter === 'bailian.dashscope' ? 'dashscope' : 'chat-completions')
  if (!binding.apiKey.trim() || /[\r\n]/u.test(binding.apiKey)) return fail('Invalid Bailian text credential.')
  if (!Number.isSafeInteger(request.maxTokens) || request.maxTokens < 1 || request.maxTokens > bailianTextOutputLimit(request.model))
    return fail('Bailian text output token count is outside the client limit.')
  if (request.temperature !== undefined && (!Number.isFinite(request.temperature) || request.temperature < 0 || request.temperature >= 2))
    return fail('Bailian text temperature must be in [0, 2).')
  if (request.model === 'qwen-plus-character-ja' && !(url.hostname === 'dashscope-intl.aliyuncs.com' || url.hostname.endsWith('.ap-southeast-1.maas.aliyuncs.com')))
    return fail('The Japanese character model requires its reviewed Singapore service.')
  const images = request.content?.filter(part => part.type === 'image_url') ?? []
  if (images.length && (!bailianNativeVideo(request.model) || binding.capabilities.supportsImageInput !== true))
    return fail('This exact Bailian model does not admit image input.')
  if (images.length > 8) return fail('Bailian image references exceed the client limit.')
  for (const part of images) if (!/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/u.test(part.image_url.url) ||
    part.image_url.url.length >= 10 * 1024 * 1024) return fail('Bailian images require bounded Main-resolved inline originals.')
  if (responses && request.nativeMedia?.length) return fail('Use Chat or DashScope for native video/audio, not this Responses contract.')
  assertNativeTextMedia(adapter, request.model, request.nativeMedia ?? [])
  const chars = request.content ? request.content.reduce((n,p) => n + (p.type === 'text' ? p.text.length : 0), 0) :
    request.messages.reduce((n,m) => n + m.content.length, 0)
  if (chars > Math.min(binding.capabilities.maxInputChars ?? 32000, 32000)) return fail('Bailian text input exceeds the client character limit.')
  if ((BAILIAN_QWEN_AUDIO_MODELS as readonly string[]).includes(request.model)) {
    if (adapter !== 'bailian.dashscope' || !(url.hostname === 'dashscope.aliyuncs.com' || url.hostname.endsWith('.cn-beijing.maas.aliyuncs.com')))
      return fail('Qwen Audio requires its reviewed Beijing DashScope service.')
    if (!request.nativeMedia?.length || request.maxTokens > (request.model === 'qwen-audio-turbo' ? 1500 : 2048))
      return fail('Qwen Audio requires one audio original and its exact output token limit.')
  }
  return url
}

export const compileBailianAlternateText = (request: PreparedTextGenerationRequest, binding: TextProviderBinding) => {
  const url = assertBailianTextRequest(request, binding)
  const adapter = request.runtimeBinding!.adapterId
  if (adapter !== 'bailian.anthropic' && adapter !== 'bailian.dashscope') return fail('A dedicated Bailian Messages or DashScope adapter is required.')
  const anthropic = adapter === 'bailian.anthropic'
  const parts: Record<string, unknown>[] = (request.content ?? []).map(part => {
    if (part.type === 'text') return anthropic ? { type: 'text', text: part.text } : { text: part.text }
    const match = /^data:([^;]+);base64,(.+)$/u.exec(part.image_url.url)!
    return anthropic ? { type: 'image', source: { type: 'base64', media_type: match[1], data: match[2] } } : { image: part.image_url.url }
  })
  for (const part of request.nativeMedia ?? []) {
    const data = Buffer.from(part.bytes).toString('base64')
    parts.push(anthropic ? { type: 'video', source: { type: 'base64', media_type: part.mimeType, data } } :
      part.kind === 'video' ? { video: `data:${part.mimeType};base64,${data}` } : { audio: 'data:;base64,' + data })
  }
  const sourceMessages = request.messages.filter(m => !anthropic || m.role !== 'system')
  let lastUser = -1
  sourceMessages.forEach((m,i) => { if (m.role === 'user') lastUser = i })
  if (!request.content && lastUser < 0) return fail('Bailian text requires a user message.')
  const messages = request.content ? [{ role: 'user', content: parts }] :
    sourceMessages.map((m,i) => ({ role: m.role, content: i === lastUser && parts.length
      ? [anthropic ? { type: 'text', text: m.content } : { text: m.content }, ...parts] : m.content }))
  const system = request.messages.filter(m => m.role === 'system').map(m => m.content).join('\n')
  const parameters = { max_tokens: request.maxTokens, ...(request.temperature === undefined ? {} : { temperature: request.temperature }) }
  if (!anthropic && !bailianNativeVideo(request.model) && !(BAILIAN_QWEN_AUDIO_MODELS as readonly string[]).includes(request.model))
    url.pathname = '/api/v1/services/aigc/text-generation/generation'
  const body = anthropic ? { model: request.model, messages, ...parameters, stream: false, ...(system ? { system } : {}) } :
    { model: request.model, input: { messages: request.content && system ? [{ role: 'system', content: system }, ...messages] : messages },
      parameters: { ...parameters, result_format: 'message', ...(bailianNativeVideo(request.model) ? { enable_thinking: false } : {}) } }
  const serialized = JSON.stringify(body)
  if (Buffer.byteLength(serialized) > 32 * 1024 * 1024) return fail('Bailian serialized text request exceeds the client limit.')
  return { url, body: serialized }
}

export const executeBailianAlternateText = async (request: PreparedTextGenerationRequest, binding: TextProviderBinding,
  client: ProviderHttpClient, signal: AbortSignal, onSubmission: () => void,
  options?: NativeTextJsonExecutionOptions): Promise<TextProviderGatewayResult> => {
  const wire = compileBailianAlternateText(request, binding)
  return executeNativeTextJson({ client, onSubmission, options,
    protocol: request.runtimeBinding!.adapterId === 'bailian.anthropic' ? 'anthropic_messages' : 'dashscope_generation',
    request: { method: 'POST', url: wire.url, headers: { Authorization: 'Bearer ' + binding.apiKey,
    'Content-Type': 'application/json', ...(request.runtimeBinding!.adapterId === 'bailian.anthropic' ? { 'anthropic-version': '2023-06-01' } : {}) },
    body: wire.body, correlationId: request.runId, signal }, parse: async root => {
    const usage = object(root.usage), metrics: CanonicalUsageMetric[] = []
    const revision = 'bailian-text-v1-' + createHash('sha256').update(JSON.stringify([binding.executionScope?.evidenceScope, usage])).digest('hex')
    const pairs: readonly [UsageMetricName, string][] = [['input_tokens', 'input_tokens'], ['output_tokens', 'output_tokens'], ['total_tokens', 'total_tokens']]
    for (const [name,key] of pairs) if (typeof usage[key] === 'number' && Number.isSafeInteger(usage[key]) && Number(usage[key]) >= 0)
      metrics.push({ name, value: usage[key] as number, completeness: 'partial', evidence: { kind: 'reported', sourcePath: 'usage.' + key, receiptRevision: revision } })
    await recordCanonicalUsageReceipt({ kind: 'run', id: request.runId }, metrics)
    if (root.error || root.code) return failNativeText('native_text_provider_error', 'Bailian text returned a provider error.', 'failed')
    if (root.model !== undefined && root.model !== request.model) return failNativeText('native_text_payload_invalid', 'Bailian text returned a mismatched model.')
    let content: unknown
    if (request.runtimeBinding!.adapterId === 'bailian.anthropic') {
      assertNativeTextFinish(root.stop_reason, ['end_turn', 'stop_sequence'], 'Bailian Messages response is incomplete.', ['max_tokens'], ['tool_use', 'pause_turn'], ['refusal'])
      content = root.content
      if (!Array.isArray(content) || content.some(p => !['text', 'thinking', 'redacted_thinking'].includes(String(object(p).type))))
        return failNativeText('native_text_output_unsupported', 'Bailian Messages returned unsupported tool output.', 'unsupported')
      content = content.filter(p => object(p).type === 'text')
    } else {
      const choices = object(root.output).choices
      const choice = object(Array.isArray(choices) ? choices[0] : undefined), message = object(choice.message)
      assertNativeTextFinish(choice.finish_reason, ['stop'], 'Bailian DashScope response is incomplete or contains a tool action.', ['length'], ['tool_calls', 'function_call'], ['content_filter'])
      if (message.tool_calls) return failNativeText('native_text_output_unsupported', 'Bailian DashScope returned a tool action.', 'unsupported')
      content = message.content
    }
    const text = typeof content === 'string' ? content : Array.isArray(content) ?
      content.map(part => { const p = object(part); if (typeof p.text !== 'string') return failNativeText('native_text_output_unsupported', 'Bailian text output has unsupported content.', 'unsupported'); return p.text }).join('') : ''
    if (!text.trim()) return failNativeText('native_text_no_visible_content', 'Bailian text returned no visible content.', 'completed')
    return { text, model: request.model, warnings: [], usageCompleteness: 'partial',
      ...(typeof root.request_id === 'string' && /^[A-Za-z0-9._:-]{1,128}$/u.test(root.request_id) ? { requestId: root.request_id } : {}),
      effectiveConfiguration: { wireProtocol: request.runtimeBinding!.adapterId === 'bailian.anthropic' ? 'anthropic-messages' : 'dashscope-generation',
        serviceContract: 'bailian-text-protocols-2026-10-16-v1' } }
  } })
}
