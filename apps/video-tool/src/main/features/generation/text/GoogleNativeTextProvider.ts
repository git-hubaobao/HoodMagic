import { createHash } from 'node:crypto'
import type { ProviderHttpClient } from '@hoodmagic/video-core'
import { googleTextEndpoint } from '../../../media/registry/googleNativeTextContract'
import { assertNativeTextMedia } from '../../../media/nativeTextMediaContract'
import { recordCanonicalUsageReceipt } from '../../../usage/CanonicalUsageReceiptEvents'
import type { CanonicalUsageMetric, UsageMetricName } from '../../../../shared/usage/canonicalUsageTypes'
import type { PreparedTextGenerationRequest } from './TextRequestMapper'
import type { TextProviderBinding, TextProviderGatewayResult } from './TextProviderGateway'
import { assertNativeTextFinish, assertNativeTextGoogleBlockReason, executeNativeTextJson, failNativeText, type NativeTextJsonExecutionOptions } from './NativeTextJsonExecution'

const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const fail = (message: string): never => { throw Object.assign(new Error(message), { code: 'text_protocol_unsupported' }) }
export const compileGoogleNativeText = (request: PreparedTextGenerationRequest, binding: TextProviderBinding) => {
  if (request.runtimeBinding?.adapterId !== 'google.gemini-text' ||
    (binding.capabilities.protocol ?? 'chat-completions') !== 'chat-completions' || binding.capabilities.tokenParameter !== 'max_tokens' ||
    binding.executionScope && binding.executionScope.protocol !== 'gemini-generate-content')
    return fail('An immutable official Google generateContent binding is required.')
  const url = googleTextEndpoint(binding.baseUrl, request.model)
  if (!binding.apiKey.trim() || /[\r\n]/u.test(binding.apiKey)) return fail('Invalid Google text credential.')
  if (!Number.isSafeInteger(request.maxTokens) || request.maxTokens < 1 || request.maxTokens > 65536)
    return fail('Google text output tokens must be 1–65536.')
  if (request.temperature !== undefined && (!Number.isFinite(request.temperature) || request.temperature < 0 || request.temperature > 2))
    return fail('Google text temperature must be in [0, 2].')
  const native = request.nativeMedia ?? []
  assertNativeTextMedia('google.gemini-text', request.model, native)
  const images = request.content?.filter(p => p.type === 'image_url') ?? []
  if (images.length > 8 || images.length && binding.capabilities.supportsImageInput !== true) return fail('Google image input is unavailable or exceeds the client limit.')
  const parts: Record<string, unknown>[] = (request.content ?? []).map(part => {
    if (part.type === 'text') return { text: part.text }
    const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/u.exec(part.image_url.url)
    if (!match || Buffer.byteLength(match[2]!, 'base64') > 12 * 1024 * 1024) return fail('Google images require bounded Main-resolved originals, not URLs or foreign file IDs.')
    return { inline_data: { mime_type: match[1], data: match[2] } }
  })
  parts.push(...native.map(part => ({ inline_data: { mime_type: part.mimeType, data: Buffer.from(part.bytes).toString('base64') } })))
  const messages = request.messages.filter(message => message.role !== 'system')
  let lastUser = -1
  messages.forEach((message, i) => { if (message.role === 'user') lastUser = i })
  if (!request.content && lastUser < 0) return fail('Google text requires a user message.')
  const system = request.messages.filter(m => m.role === 'system').map(m => m.content).join('\n')
  const chars = system.length + (request.content ? request.content.reduce((n,p) => n + (p.type === 'text' ? p.text.length : 0),0) : messages.reduce((n,m) => n + m.content.length,0))
  if (chars < 1 || chars > Math.min(binding.capabilities.maxInputChars ?? 32000,32000)) return fail('Google text context exceeds the client character limit.')
  const contents = request.content ? [{ role: 'user', parts }] : messages.map((message,i) => ({
    role: message.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: message.content }, ...(i === lastUser ? parts : [])],
  }))
  const body = JSON.stringify({
    contents, ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
    generationConfig: { maxOutputTokens: request.maxTokens, candidateCount: 1,
      ...(request.temperature === undefined ? {} : { temperature: request.temperature }) },
  })
  // Inline-only is deliberate: no hidden Files API upload or lifecycle side effect.
  if (Buffer.byteLength(body) >= 20_000_000) return fail('Google inline requests must be under 20 MB. Choose smaller originals; no automatic upload.')
  return { url, body }
}
export const executeGoogleNativeText = async (request: PreparedTextGenerationRequest, binding: TextProviderBinding,
  client: ProviderHttpClient, signal: AbortSignal, onSubmission: () => void,
  options?: NativeTextJsonExecutionOptions): Promise<TextProviderGatewayResult> => {
  const wire = compileGoogleNativeText(request, binding)
  return executeNativeTextJson({ client, onSubmission, options, protocol: 'gemini_generate_content',
    request: { method: 'POST', url: wire.url,
    headers: { 'x-goog-api-key': binding.apiKey, 'Content-Type': 'application/json' }, body: wire.body,
    correlationId: request.runId, signal }, parse: async root => {
    const usage = object(root.usageMetadata), metrics: CanonicalUsageMetric[] = []
    const revision = 'google-text-v1-' + createHash('sha256').update(JSON.stringify([binding.executionScope?.evidenceScope ?? binding.accountScope, usage])).digest('hex')
    const pairs: readonly [UsageMetricName,string][] = [['input_tokens','promptTokenCount'],['output_tokens','candidatesTokenCount'],['total_tokens','totalTokenCount']]
    for (const [name,key] of pairs) {
      const value = usage[key]
      if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) metrics.push({ name, value,
        completeness: name === 'output_tokens' && usage.thoughtsTokenCount !== 0 ? 'partial' : 'complete',
        evidence: { kind: 'reported', sourcePath: 'usageMetadata.' + key, receiptRevision: revision } })
    }
    await recordCanonicalUsageReceipt({ kind: 'run', id: request.runId }, metrics)
    const candidate = object(Array.isArray(root.candidates) && root.candidates.length === 1 ? root.candidates[0] : undefined)
    if (root.error) return failNativeText('native_text_provider_error', 'Google text returned a provider error.', 'failed')
    assertNativeTextGoogleBlockReason(object(root.promptFeedback).blockReason)
    assertNativeTextFinish(candidate.finishReason, ['STOP'], 'Google text is incomplete or blocked.', ['MAX_TOKENS'],
      ['MALFORMED_FUNCTION_CALL', 'UNEXPECTED_TOOL_CALL'], ['SAFETY', 'RECITATION', 'LANGUAGE', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'IMAGE_SAFETY'])
    const parts = object(candidate.content).parts
    if (!Array.isArray(parts) || parts.some(part => typeof object(part).text !== 'string' || object(part).functionCall || object(part).inlineData))
      return failNativeText('native_text_output_unsupported', 'Google text returned unsupported non-text output.', 'unsupported')
    const text = parts.filter(part => object(part).thought !== true).map(part => object(part).text as string).join('')
    if (!text.trim()) return failNativeText('native_text_no_visible_content', 'Google text returned no visible answer.', 'completed')
    return { text, model: request.model, warnings: [], usageCompleteness: 'partial',
      ...(typeof root.responseId === 'string' && /^[A-Za-z0-9._:-]{1,128}$/u.test(root.responseId) ? { requestId: root.responseId } : {}),
      effectiveConfiguration: { wireProtocol: 'gemini-generate-content', serviceContract: 'google-native-text-inline-v1',
        ...(request.model.startsWith('gemini-2.5-') ? { accountAccess: 'existing-active-users-only' } : {}) } }
  } })
}
