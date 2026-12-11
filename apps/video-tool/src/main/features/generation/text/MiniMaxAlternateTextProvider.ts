import { isMiniMaxOfficialBaseUrl, type ProviderHttpClient } from '@hoodmagic/video-core'
import { MINIMAX_ALTERNATE_TEXT_MODELS } from '../../../media/registry/minimaxAlternateTextContract'
import { assertNativeTextMedia } from '../../../media/nativeTextMediaContract'
import { recordCanonicalUsageReceipt } from '../../../usage/CanonicalUsageReceiptEvents'
import type { CanonicalUsageMetric, UsageMetricName } from '../../../../shared/usage/canonicalUsageTypes'
import type { PreparedTextGenerationRequest } from './TextRequestMapper'
import type { TextProviderBinding, TextProviderGatewayResult } from './TextProviderGateway'
import { assertNativeTextFinish, executeNativeTextJson, failNativeText, type NativeTextJsonExecutionOptions } from './NativeTextJsonExecution'

const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const fail = (message: string): never => { throw Object.assign(new Error(message), { code: 'text_protocol_unsupported' }) }
export const assertMiniMaxAlternateTextRequest = (request: PreparedTextGenerationRequest, binding: TextProviderBinding): URL => {
  const adapter = request.runtimeBinding?.adapterId
  if ((adapter !== 'minimax.anthropic' && adapter !== 'minimax.responses') ||
    !(MINIMAX_ALTERNATE_TEXT_MODELS as readonly string[]).includes(request.model))
    return fail('An exact reviewed MiniMax text protocol and model are required.')
  if ((adapter === 'minimax.responses' && (binding.capabilities.protocol !== 'responses' || binding.capabilities.tokenParameter !== 'max_output_tokens')) ||
    (adapter === 'minimax.anthropic' && ((binding.capabilities.protocol ?? 'chat-completions') !== 'chat-completions' || binding.capabilities.tokenParameter !== 'max_tokens')))
    return fail('The selected MiniMax adapter cannot switch its frozen wire protocol.')
  const root = new URL(binding.baseUrl)
  if (!isMiniMaxOfficialBaseUrl(root) || root.port || root.username || root.password || root.search || root.hash)
    return fail('MiniMax alternate text requires the selected official service root.')
  if (!binding.apiKey.trim() || /[\r\n]/u.test(binding.apiKey)) return fail('MiniMax text credential is invalid.')
  if (request.temperature !== undefined && (!Number.isFinite(request.temperature) || request.temperature <= 0 || request.temperature > 1))
    return fail('MiniMax text temperature must be greater than zero and at most one.')
  const images = request.content?.filter(p => p.type === 'image_url') ?? []
  const visual = request.model === 'MiniMax-M3' || request.model === 'MiniMax-M3.1-Flash-Preview'
  if (images.length && (!visual || binding.capabilities.supportsImageInput !== true)) return fail('Selected MiniMax model does not accept image input.')
  if (images.length > 8) return fail('MiniMax text image count exceeds the client limit.')
  for (const part of images) {
    const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/u.exec(part.image_url.url)
    if (!match || Buffer.byteLength(match[2]!, 'base64') > 10 * 1024 * 1024)
      return fail('MiniMax text images require bounded Main-resolved inline originals.')
  }
  assertNativeTextMedia(adapter, request.model, request.nativeMedia ?? [])
  if (request.nativeMedia?.some(p => p.kind !== 'video' || !['video/mp4', 'video/quicktime'].includes(p.mimeType)))
    return fail('This MiniMax native input codec supports MP4 or MOV video only.')
  return root
}
export const compileMiniMaxAnthropic = (request: PreparedTextGenerationRequest, binding: TextProviderBinding) => {
  const root = assertMiniMaxAlternateTextRequest(request, binding)
  if (request.runtimeBinding?.adapterId !== 'minimax.anthropic') return fail('MiniMax Messages adapter is required.')
  const parts: Record<string, unknown>[] = (request.content ?? []).map(part => {
    if (part.type === 'text') return { type: 'text', text: part.text }
    const match = /^data:([^;]+);base64,(.+)$/u.exec(part.image_url.url)!
    return { type: 'image', source: { type: 'base64', media_type: match[1], data: match[2] } }
  })
  parts.push(...(request.nativeMedia ?? []).map(part => ({ type: 'video', source: {
    type: 'base64', media_type: part.mimeType === 'video/quicktime' ? 'video/mov' : part.mimeType,
    data: Buffer.from(part.bytes).toString('base64'),
  } })))
  const messages = request.content
    ? [{ role: 'user', content: parts }]
    : request.messages.filter(m => m.role !== 'system').map((m, index, all) => ({
      role: m.role, content: index === all.length - 1 && parts.length ? [{ type: 'text', text: m.content }, ...parts] : m.content,
    }))
  const body = { model: request.model, messages, max_tokens: request.maxTokens, stream: false,
    ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
    ...(request.messages.some(m => m.role === 'system') ? { system: request.messages.filter(m => m.role === 'system').map(m => m.content).join('\n') } : {}),
  }
  const serialized = JSON.stringify(body)
  if (Buffer.byteLength(serialized) > 32 * 1024 * 1024) return fail('MiniMax text serialized input exceeds 32 MiB.')
  return { url: new URL('/anthropic/v1/messages', root), body: serialized }
}
export const executeMiniMaxAnthropic = async (
  request: PreparedTextGenerationRequest, binding: TextProviderBinding, client: ProviderHttpClient,
  signal: AbortSignal, onSubmission: () => void,
  options?: NativeTextJsonExecutionOptions,
): Promise<TextProviderGatewayResult> => {
  const wire = compileMiniMaxAnthropic(request, binding)
  return executeNativeTextJson({ client, onSubmission, options, protocol: 'anthropic_messages',
    request: { method: 'POST', url: wire.url, headers: {
    Authorization: 'Bearer ' + binding.apiKey, 'Content-Type': 'application/json', 'anthropic-version': '2023-06-01',
  }, body: wire.body, correlationId: request.runId, signal }, parse: async payload => {
    if (payload.error) return failNativeText('native_text_provider_error', 'MiniMax Messages returned a provider error.', 'failed')
    if (payload.model !== undefined && payload.model !== request.model) return failNativeText('native_text_payload_invalid', 'MiniMax Messages returned a mismatched model.')
    assertNativeTextFinish(payload.stop_reason, ['end_turn', 'stop_sequence'], 'MiniMax Messages response is incomplete.', ['max_tokens'], ['tool_use', 'pause_turn'], ['refusal'])
    if (!Array.isArray(payload.content)) return failNativeText('native_text_output_unsupported', 'MiniMax Messages response has unsupported content.', 'unsupported')
    const blocks = payload.content.map(object)
    if (blocks.some(p => !['text', 'thinking', 'redacted_thinking'].includes(String(p.type))))
      return failNativeText('native_text_output_unsupported', 'MiniMax Messages returned unsupported tool output.', 'unsupported')
    const text = blocks.filter(p => p.type === 'text').map(p => typeof p.text === 'string' ? p.text : '').join('')
    if (!text.trim()) return failNativeText('native_text_no_visible_content', 'MiniMax Messages returned no visible text.', 'completed')
    const usage = object(payload.usage)
    const metrics: CanonicalUsageMetric[] = []
    const pairs: readonly [UsageMetricName, string][] = [['input_tokens', 'input_tokens'], ['output_tokens', 'output_tokens']]
    for (const [name, key] of pairs) {
      const value = usage[key]
      if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)
        metrics.push({ name, value, completeness: 'partial', evidence: { kind: 'reported', sourcePath: 'usage.' + key, receiptRevision: 'minimax-anthropic-v1' } })
    }
    await recordCanonicalUsageReceipt({ kind: 'run', id: request.runId }, metrics)
    return { text, model: request.model, warnings: [], usageCompleteness: 'partial',
      effectiveConfiguration: { wireProtocol: 'anthropic-messages', serviceContract: 'minimax-alternate-text-v1' } }
  } })
}
