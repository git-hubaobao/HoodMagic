import type { GenerationTextDiagnostic } from '@hoodmagic/generation-core'
import type { ProviderHttpRequest, ProviderHttpResponse } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import { OpenAiTextProviderGateway, type TextProviderBinding } from './TextProviderGateway'
import type { PreparedTextGenerationRequest, TextRuntimeAdapterId } from './TextRequestMapper'
import { classifySubmittedTextExecution, textExecutionDiagnosticFromError } from './TextExecutionOutcome'

type Route = Readonly<{
  name: string
  adapter: TextRuntimeAdapterId
  model: string
  baseUrl: string
  protocol: 'responses' | 'chat-completions'
  diagnosticProtocol: GenerationTextDiagnostic['protocol']
  success: unknown
  incomplete: unknown
  unknown: unknown
  unsupported: unknown
}>
const anthropic = {
  success: { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: 'private reasoning' }, { type: 'text', text: 'answer' }] },
  incomplete: { stop_reason: 'max_tokens', content: [{ type: 'text', text: 'private partial' }] },
  unknown: { stop_reason: 'future-reason', content: [{ type: 'text', text: 'private partial' }] },
  unsupported: { stop_reason: 'tool_use', content: [{ type: 'tool_use', input: 'private tool' }] },
}
const gemini = {
  success: { candidates: [{ finishReason: 'STOP', content: { parts: [{ thought: true, text: 'private reasoning' }, { text: 'answer' }] } }] },
  incomplete: { candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: 'private partial' }] } }] },
  unknown: { candidates: [{ content: { parts: [{ text: 'private partial' }] } }] },
  unsupported: { candidates: [{ finishReason: 'STOP', content: { parts: [{ functionCall: { name: 'private' } }] } }] },
}
const routes: readonly Route[] = [
  { name: 'Google native', adapter: 'google.gemini-text', model: 'gemini-3.8-flash', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', protocol: 'chat-completions', diagnosticProtocol: 'gemini_generate_content', ...gemini },
  { name: 'Bailian Messages', adapter: 'bailian.anthropic', model: 'qwen3.7-plus', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', protocol: 'chat-completions', diagnosticProtocol: 'anthropic_messages', ...anthropic },
  { name: 'Bailian DashScope', adapter: 'bailian.dashscope', model: 'qwen3.7-plus', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', protocol: 'chat-completions', diagnosticProtocol: 'dashscope_generation',
    success: { output: { choices: [{ finish_reason: 'stop', message: { content: [{ text: 'answer' }] } }] } },
    incomplete: { output: { choices: [{ finish_reason: 'length', message: { content: 'private partial' } }] } },
    unknown: { output: { choices: [{ finish_reason: 'future-reason', message: { content: 'private partial' } }] } },
    unsupported: { output: { choices: [{ finish_reason: 'tool_calls', message: { tool_calls: ['private tool'] } }] } },
  },
  { name: 'MiniMax Messages', adapter: 'minimax.anthropic', model: 'MiniMax-M3', baseUrl: 'https://api.minimax.cn', protocol: 'chat-completions', diagnosticProtocol: 'anthropic_messages', ...anthropic },

]
const requestFor = (route: Route): PreparedTextGenerationRequest => ({
  runId: 'native-run-safe', providerId: 'profile', model: route.model,
  runtimeBinding: { adapterId: route.adapter, modelConfigId: 'config', providerProfileId: 'profile', providerConnectionId: 'connection', contractVersion: 1, upstreamModel: route.model },
  messages: [{ role: 'user', content: 'private prompt' }], maxTokens: 64, effectiveConfiguration: {},
})
const response = (payload: unknown, status = 200): ProviderHttpResponse => ({
  status, elapsedMs: 1, providerRequestId: 'native-request-safe', headers: { 'content-type': 'application/json' },
  body: Buffer.from(JSON.stringify(payload)),
})
const setup = (route: Route, reply: ProviderHttpResponse | (() => never), options = {}) => {
  const send = vi.fn(async (_request: ProviderHttpRequest): Promise<ProviderHttpResponse> => typeof reply === 'function' ? reply() : reply)
  const binding: TextProviderBinding = { baseUrl: route.baseUrl, apiKey: 'private fixture credential', accountScope: 'fixture', capabilities: {
    protocol: route.protocol, tokenParameter: route.protocol === 'responses' ? 'max_output_tokens' : 'max_tokens', supportsTemperature: false,
  } }
  const gateway = new OpenAiTextProviderGateway({ httpClient: { request: send }, resolveBinding: async () => binding, ...options })
  return { send, generate: () => gateway.generate(requestFor(route), new AbortController().signal) }
}
const assertSafeDiagnostic = (failure: unknown, route: Route, expected: object) => {
  expect(failure).toMatchObject({ textDiagnostic: { diagnosticId: 'native-run-safe', protocol: route.diagnosticProtocol, ...expected } })
  expect(textExecutionDiagnosticFromError(failure)).toMatchObject({ protocol: route.diagnosticProtocol, ...expected })
  const serialized = JSON.stringify(textExecutionDiagnosticFromError(failure))
  expect(serialized).not.toContain('private')
  expect(serialized).not.toContain('https:')
  expect(serialized).not.toContain('Authorization')
}

describe.each(routes)('$name native JSON reliability', route => {
  it('uses bounded phase defaults once without changing its JSON wire or exposing hidden reasoning', async () => {
    const fixture = setup(route, response(route.success))
    const result = await fixture.generate()
    expect(result.text).toBe('answer')
    expect(JSON.stringify(result)).not.toContain('private')
    expect(fixture.send).toHaveBeenCalledTimes(1)
    const sent = fixture.send.mock.calls[0]![0]
    expect(sent).toMatchObject({ timeoutMs: 600_000, expectedContent: 'json', maxResponseBytes: 2 * 1024 * 1024,
      timeouts: { responseHeadersMs: 120_000, firstEventMs: 120_000, streamIdleMs: 120_000, totalMs: 600_000 } })
    const body = JSON.parse(String(sent.body))
    if (route.diagnosticProtocol === 'gemini_generate_content') {
      expect(sent.url.pathname).toContain(':generateContent')
      expect(body).not.toHaveProperty('stream')
      expect(body).not.toHaveProperty('model')
    } else if (route.diagnosticProtocol === 'dashscope_generation') {
      expect(sent.url.pathname).toContain('/api/v1/services/aigc/')
      expect(body).not.toHaveProperty('stream')
      expect(body.model).toBe(route.model)
    } else {
      expect(body.stream).toBe(false)
      expect(body.model).toBe(route.model)
    }
  })

  it('receives Gateway timeout and response-size overrides', async () => {
    const fixture = setup(route, response(route.success), { timeoutMs: 901, timeouts: { firstEventMs: 123, totalMs: 1500 }, maxResponseBytes: 4096 })
    await fixture.generate()
    expect(fixture.send.mock.calls[0]![0]).toMatchObject({ timeoutMs: 901, maxResponseBytes: 4096,
      timeouts: { responseHeadersMs: 901, firstEventMs: 123, streamIdleMs: 901, totalMs: 1500 } })
  })

  it('retains explicit incomplete as a known terminal failure without resubmission', async () => {
    const fixture = setup(route, response(route.incomplete))
    const failure = await fixture.generate().catch(error => error)
    expect(failure).toMatchObject({ code: 'native_text_incomplete', textExecutionOutcome: 'failed' })
    assertSafeDiagnostic(failure, route, { stage: 'protocol', terminal: true, terminalKind: 'incomplete', httpStatus: 200, sawResponse: true, providerRequestId: 'native-request-safe' })
    expect(fixture.send).toHaveBeenCalledTimes(1)
  })

  it('keeps absent or unrecognized finish reasons unknown', async () => {
    const fixture = setup(route, response(route.unknown))
    const failure = await fixture.generate().catch(error => error)
    expect(failure).toMatchObject({ code: 'native_text_payload_invalid', textExecutionOutcome: 'unknown' })
    assertSafeDiagnostic(failure, route, { stage: 'protocol', terminal: false, httpStatus: 200 })
    expect(fixture.send).toHaveBeenCalledTimes(1)
  })

  it('classifies explicit unsupported tool output as a known terminal failure', async () => {
    const fixture = setup(route, response(route.unsupported))
    const failure = await fixture.generate().catch(error => error)
    expect(failure).toMatchObject({ code: 'native_text_output_unsupported', textExecutionOutcome: 'failed' })
    assertSafeDiagnostic(failure, route, { terminal: true, terminalKind: 'unsupported' })
    expect(fixture.send).toHaveBeenCalledTimes(1)
  })

  it('does not promote hidden reasoning to a visible result when the completed answer is empty', async () => {
    const empty = JSON.parse(JSON.stringify(route.success).replaceAll('"answer"', '""'))
    const fixture = setup(route, response(empty))
    const failure = await fixture.generate().catch(error => error)
    expect(failure).toMatchObject({ code: 'native_text_no_visible_content', textExecutionOutcome: 'failed' })
    assertSafeDiagnostic(failure, route, { terminal: true, terminalKind: 'completed' })
    expect(fixture.send).toHaveBeenCalledTimes(1)
  })

  it('retains an explicit provider error without its upstream message', async () => {
    const fixture = setup(route, response({ error: { message: 'private upstream response', authorization: 'private' } }))
    const failure = await fixture.generate().catch(error => error)
    expect(failure).toMatchObject({ code: 'native_text_provider_error', textExecutionOutcome: 'failed' })
    assertSafeDiagnostic(failure, route, { terminal: true, terminalKind: 'failed' })
    expect(JSON.stringify(failure)).not.toContain('private')
    expect(fixture.send).toHaveBeenCalledTimes(1)
  })

  it.each([400, 401, 408, 429, 503])('retains HTTP %s with conservative outcome and safe facts', async status => {
    const fixture = setup(route, response({ error: 'private upstream' }, status))
    const failure = await fixture.generate().catch(error => error)
    expect(failure).toMatchObject({ code: 'http', status, textExecutionOutcome: status < 500 && status !== 408 ? 'failed' : 'unknown' })
    assertSafeDiagnostic(failure, route, { httpStatus: status, terminal: false, receivedBytes: response({ error: 'private upstream' }, status).body.byteLength })
    expect(fixture.send).toHaveBeenCalledTimes(1)
  })

  it('keeps malformed JSON unknown and records only complete buffered-byte facts', async () => {
    const fixture = setup(route, { ...response({}), body: Buffer.from('{"private":') })
    const failure = await fixture.generate().catch(error => error)
    expect(failure).toMatchObject({ code: 'native_text_payload_invalid', textExecutionOutcome: 'unknown' })
    assertSafeDiagnostic(failure, route, { terminal: false, receivedBytes: 11, httpStatus: 200 })
  })

  it('normalizes primitive transport rejection without copying its content', async () => {
    const fixture = setup(route, () => { throw 'private rejected transport' })
    const failure = await fixture.generate().catch(error => error)
    expect(failure).toBeInstanceOf(Error)
    expect(failure).toMatchObject({ code: 'native_text_payload_invalid', textExecutionOutcome: 'unknown' })
    assertSafeDiagnostic(failure, route, { terminal: false, sawResponse: false, stage: 'request_headers' })
    expect(failure.textDiagnostic).not.toHaveProperty('receivedBytes')
    expect(JSON.stringify(failure)).not.toContain('private')
  })
})

describe.each(routes.filter(route => route.diagnosticProtocol === 'gemini_generate_content'))('$name block reason defaults', route => {
  it.each(['', 'BLOCK_REASON_UNSPECIFIED'])('does not treat %s as a provider refusal', async blockReason => {
    const fixture = setup(route, response({ ...(route.success as object), promptFeedback: { blockReason } }))
    await expect(fixture.generate()).resolves.toMatchObject({ text: 'answer' })
  })
  it.each(['SAFETY', 'BLOCKLIST'])('retains the explicit %s refusal', async blockReason => {
    const fixture = setup(route, response({ promptFeedback: { blockReason, safetyRatings: 'private' } }))
    const failure = await fixture.generate().catch(error => error)
    expect(failure).toMatchObject({ code: 'native_text_provider_error', textExecutionOutcome: 'failed' })
    assertSafeDiagnostic(failure, route, { terminal: true, terminalKind: 'refused' })
  })
  it('keeps an unrecognized block reason unknown', async () => {
    const fixture = setup(route, response({ ...(route.success as object), promptFeedback: { blockReason: 'private-future-reason' } }))
    const failure = await fixture.generate().catch(error => error)
    expect(failure).toMatchObject({ code: 'native_text_payload_invalid', textExecutionOutcome: 'unknown' })
    assertSafeDiagnostic(failure, route, { terminal: false })
  })
})

it('normalizes only bounded transport facts from a non-Error timeout object', async () => {
  const route = routes[0]!
  const fixture = setup(route, () => { throw { code: 'PROVIDER_TIMEOUT', message: 'private error',
    details: { timeoutStage: 'stream_idle', url: 'https://private.invalid', key: 'private' },
    diagnostic: { httpStatus: 200, raw: 'private' }, providerRequestId: 'safe-timeout-id', body: 'private' } })
  const failure = await fixture.generate().catch(error => error)
  expect(failure).toMatchObject({ code: 'PROVIDER_TIMEOUT', textExecutionOutcome: 'unknown' })
  assertSafeDiagnostic(failure, route, { terminal: false, stage: 'stream_idle', httpStatus: 200, sawResponse: true, providerRequestId: 'safe-timeout-id' })
  expect(JSON.stringify(failure)).not.toContain('private')
  expect(classifySubmittedTextExecution(failure)).toBe('unknown')
})

it('does not submit invalid native model bindings or already aborted work', async () => {
  const route = routes[0]!
  const send = vi.fn(async () => response(route.success))
  const gateway = new OpenAiTextProviderGateway({ httpClient: { request: send }, resolveBinding: async () => ({
    baseUrl: route.baseUrl, apiKey: 'fixture', accountScope: 'fixture', capabilities: { tokenParameter: 'max_tokens', supportsTemperature: false },
  }) })
  const request = requestFor({ ...route, model: 'unreviewed-model' })
  const invalid = await gateway.generate(request, new AbortController().signal).catch(error => error)
  expect(invalid).toBeInstanceOf(Error)
  expect(invalid).not.toHaveProperty('textExecutionOutcome')
  expect(invalid).not.toHaveProperty('textDiagnostic')
  const controller = new AbortController()
  controller.abort()
  await expect(gateway.generate(requestFor(route), controller.signal)).rejects.toBeInstanceOf(Error)
  expect(send).not.toHaveBeenCalled()
})
