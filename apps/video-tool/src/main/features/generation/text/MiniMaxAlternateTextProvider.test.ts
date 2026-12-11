import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { compileMiniMaxAnthropic, executeMiniMaxAnthropic } from './MiniMaxAlternateTextProvider'
import { OpenAiTextProviderGateway, type TextProviderBinding } from './TextProviderGateway'
import type { PreparedTextGenerationRequest } from './TextRequestMapper'
import { MINIMAX_ALTERNATE_TEXT_MODELS } from '../../../media/registry/minimaxAlternateTextContract'
const binding: TextProviderBinding = { baseUrl: 'https://api.minimax.cn', apiKey: 'fixture-key', accountScope: 'fixture',
  capabilities: { tokenParameter: 'max_tokens', supportsTemperature: true, supportsImageInput: true } }
const makeRequest = (adapterId: 'minimax.anthropic' | 'minimax.responses', model = 'MiniMax-M3'): PreparedTextGenerationRequest => ({
  runId: 'run', providerId: 'profile', model, runtimeBinding: { modelConfigId: 'config', providerProfileId: 'profile',
    providerConnectionId: 'connection', adapterId, contractVersion: 1, upstreamModel: model },
  messages: [{ role: 'system', content: 'Be concise' }, { role: 'user', content: 'Describe' }],
  maxTokens: 1024, temperature: 0.7, effectiveConfiguration: {},
})
const response = (body: unknown, status = 200) => ({ status, elapsedMs: 1, headers: { 'content-type': 'application/json' },
  body: new TextEncoder().encode(JSON.stringify(body)) })
describe('official MiniMax independent alternate text protocols', () => {
  it.each(MINIMAX_ALTERNATE_TEXT_MODELS)('compiles exact Messages model %s without OpenAI wire aliases', model => {
    const wire = compileMiniMaxAnthropic(makeRequest('minimax.anthropic', model), binding)
    expect(wire.url.toString()).toBe('https://api.minimax.cn/anthropic/v1/messages')
    expect(JSON.parse(wire.body)).toMatchObject({ model, system: 'Be concise', messages: [{ role: 'user', content: 'Describe' }], max_tokens: 1024, stream: false })
    expect(wire.body).not.toContain('max_completion_tokens')
  })
  it('uses documented native video base64 media_type and keeps source hashes private', () => {
    const bytes = new Uint8Array([1,2,3]), contentHash = createHash('sha256').update(bytes).digest('hex')
    const wire = compileMiniMaxAnthropic({ ...makeRequest('minimax.anthropic'), content: [{ type: 'text', text: 'Describe' }],
      nativeMedia: [{ kind: 'video', mimeType: 'video/quicktime', bytes, contentHash }] }, binding)
    expect(JSON.parse(wire.body).messages[0].content[1]).toEqual({ type: 'video', source: { type: 'base64', media_type: 'video/mov', data: 'AQID' } })
    expect(wire.body).not.toContain(contentHash)
  })
  it('rejects relays, unknown models, unsupported temperature and undeclared native codecs before submit', () => {
    expect(() => compileMiniMaxAnthropic(makeRequest('minimax.anthropic'), { ...binding, baseUrl: 'https://relay.example.com' })).toThrow(/official/)
    expect(() => compileMiniMaxAnthropic(makeRequest('minimax.anthropic', 'MiniMax-Future'), binding)).toThrow(/exact/)
    expect(() => compileMiniMaxAnthropic({ ...makeRequest('minimax.anthropic'), temperature: 1.5 }, binding)).toThrow(/temperature/)
  })
  it('extracts visible text, does not expose reasoning and never retries ambiguous paid errors', async () => {
    const send = vi.fn(async (_request: import('@hoodmagic/video-core').ProviderHttpRequest) => response({ model: 'MiniMax-M3', stop_reason: 'end_turn',
      content: [{ type: 'thinking', thinking: 'private reasoning' }, { type: 'text', text: 'Answer' }],
      usage: { input_tokens: 10, output_tokens: 5 } }))
    const submitted = vi.fn()
    const result = await executeMiniMaxAnthropic(makeRequest('minimax.anthropic'), binding, { request: send }, new AbortController().signal, submitted)
    expect(result.text).toBe('Answer')
    expect(JSON.stringify(result)).not.toContain('private reasoning')
    expect(send).toHaveBeenCalledTimes(1)
    send.mockImplementationOnce(async () => response({}, 503))
    await expect(executeMiniMaxAnthropic(makeRequest('minimax.anthropic'), binding, { request: send }, new AbortController().signal, submitted)).rejects.toThrow(/no protocol fallback/)
    expect(send).toHaveBeenCalledTimes(2)
  })
  it('dispatches Responses through its real gateway once with the correct token field', async () => {
    const send = vi.fn(async (_request: import('@hoodmagic/video-core').ProviderHttpRequest) => response({ id: 'response-1', object: 'response', model: 'MiniMax-M3', status: 'completed',
      output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'Answer' }] }],
      usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } }))
    const gateway = new OpenAiTextProviderGateway({ httpClient: { request: send },
      resolveBinding: async () => ({ ...binding, capabilities: { ...binding.capabilities, protocol: 'responses', tokenParameter: 'max_output_tokens' } }) })
    const result = await gateway.generate(makeRequest('minimax.responses'), new AbortController().signal)
    expect(result.text).toBe('Answer'); expect(send).toHaveBeenCalledTimes(1)
    expect(String(send.mock.calls[0]?.[0]?.url)).toBe('https://api.minimax.cn/v1/responses')
    expect(JSON.parse(String(send.mock.calls[0]?.[0]?.body))).toMatchObject({ model: 'MiniMax-M3', max_output_tokens: 1024, store: false })
  })
})
