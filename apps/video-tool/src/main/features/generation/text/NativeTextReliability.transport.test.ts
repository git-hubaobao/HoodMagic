import type { ServerResponse } from 'node:http'
import { FetchProviderHttpClient } from '@hoodmagic/provider-adapters'
import type { ProviderHttpTimeoutPolicy } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { MainProviderHttpTransportPolicy } from '../../../media/runtime/ProviderHttpTransportPolicy'
import { OpenAiTextProviderGateway } from './TextProviderGateway'
import type { PreparedTextGenerationRequest } from './TextRequestMapper'
import { listenTextProvider } from './testSupport/LocalTextProvider'

const routes = [
  { name: 'Google native', adapter: 'google.gemini-text', model: 'gemini-3.8-flash', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', protocol: 'gemini_generate_content',
    success: { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'answer' }] } }] }, incomplete: { candidates: [{ finishReason: 'MAX_TOKENS' }] } },
  { name: 'Bailian Messages', adapter: 'bailian.anthropic', model: 'qwen3.7-plus', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', protocol: 'anthropic_messages',
    success: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'answer' }] }, incomplete: { stop_reason: 'max_tokens', content: [] } },
  { name: 'Bailian DashScope', adapter: 'bailian.dashscope', model: 'qwen3.7-plus', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', protocol: 'dashscope_generation',
    success: { output: { choices: [{ finish_reason: 'stop', message: { content: 'answer' } }] } }, incomplete: { output: { choices: [{ finish_reason: 'length' }] } } },
] as const
type Route = typeof routes[number]
const requestFor = (route: Route, runId: string): PreparedTextGenerationRequest => ({
  runId, providerId: 'profile', model: route.model,
  runtimeBinding: { adapterId: route.adapter, modelConfigId: 'config', providerProfileId: 'profile', providerConnectionId: 'connection', contractVersion: 1, upstreamModel: route.model },
  messages: [{ role: 'user', content: 'Return a short fixture answer.' }], maxTokens: 16, effectiveConfiguration: {},
})
const head = (response: ServerResponse) => {
  response.writeHead(200, { 'content-type': 'application/json', 'x-request-id': 'native-http-safe' })
  response.flushHeaders()
}
const createFixture = async (route: Route, first: (response: ServerResponse) => void, timeouts: Partial<ProviderHttpTimeoutPolicy> = {}) => {
  let calls = 0
  let seen!: () => void
  const submitted = new Promise<void>(resolve => { seen = resolve })
  const local = await listenTextProvider((_request, response) => {
    calls += 1
    seen()
    if (calls === 1) first(response)
    else { head(response); response.end(JSON.stringify(route.success)) }
  })
  // Production Main routing/capacity and HTTP body handling remain in the chain.
  // Only this test-owned fetch rewrites reviewed endpoints to an isolated real
  // loopback HTTP server. No provider DNS or remote socket is contacted.
  const policy = new MainProviderHttpTransportPolicy({
    maxActiveRequests: 1, requestTimeoutMs: 3_000,
    lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchImpl: async (input, init) => {
      const original = new URL(input instanceof URL ? input.toString() : typeof input === 'string' ? input : input.url)
      return fetch(new URL(original.pathname, local.baseUrl), init)
    },
  })
  const gateway = new OpenAiTextProviderGateway({
    httpClient: new FetchProviderHttpClient({ fetch: policy.fetch }), timeoutMs: 2_000, timeouts,
    resolveBinding: async () => ({ baseUrl: route.baseUrl, apiKey: 'fixture-only', accountScope: 'fixture',
      capabilities: { protocol: 'chat-completions', tokenParameter: 'max_tokens', supportsTemperature: false } }),
  })
  return {
    submitted, calls: () => calls,
    generate: (runId: string, signal = new AbortController().signal) => gateway.generate(requestFor(route, runId), signal),
    close: async () => { await policy.dispose(); await local.close() },
  }
}

describe.each(routes)('$name native JSON actual HTTP and Main capacity', route => {
  it.each(['request_headers', 'first_event', 'stream_idle', 'total'] as const)('bounds %s and releases capacity for the next explicit generation', async stage => {
    const timeouts = {
      responseHeadersMs: stage === 'request_headers' ? 180 : 2_000,
      firstEventMs: stage === 'first_event' ? 180 : 2_000,
      streamIdleMs: stage === 'stream_idle' ? 180 : 2_000,
      totalMs: stage === 'total' ? 180 : 2_000,
    }
    const fixture = await createFixture(route, response => {
      if (stage === 'request_headers') return
      head(response)
      if (stage === 'first_event') return
      response.write(' ')
      if (stage === 'total') {
        const timer = setInterval(() => response.write(' '), 25)
        response.once('close', () => clearInterval(timer))
      }
    }, timeouts)
    try {
      const failure = await fixture.generate('native-http-failed').catch(error => error)
      expect(failure).toMatchObject({ code: 'PROVIDER_TIMEOUT', textExecutionOutcome: 'unknown', textDiagnostic: {
        protocol: route.protocol, stage, terminal: false, sawResponse: stage !== 'request_headers',
      } })
      expect(failure.textDiagnostic).not.toHaveProperty('receivedBytes')
      if (stage !== 'request_headers') expect(failure.textDiagnostic).toMatchObject({ httpStatus: 200, providerRequestId: 'native-http-safe' })
      expect(fixture.calls()).toBe(1)
      await expect(fixture.generate('native-http-next-explicit')).resolves.toMatchObject({ text: 'answer' })
      expect(fixture.calls()).toBe(2)
    } finally { await fixture.close() }
  })

  it('keeps a body disconnect unknown while retaining response facts and freeing capacity', async () => {
    const fixture = await createFixture(route, response => {
      head(response)
      response.write('{"private partial":')
      const timer = setTimeout(() => response.destroy(), 25)
      response.once('close', () => clearTimeout(timer))
    })
    try {
      const failure = await fixture.generate('native-http-disconnect').catch(error => error)
      expect(failure).toMatchObject({ code: 'PROVIDER_PROTOCOL_ERROR', messageKey: 'network_connection', textExecutionOutcome: 'unknown', textDiagnostic: {
        protocol: route.protocol, terminal: false, httpStatus: 200, sawResponse: true, providerRequestId: 'native-http-safe',
      } })
      expect(failure.textDiagnostic).not.toHaveProperty('receivedBytes')
      expect(JSON.stringify(failure.textDiagnostic)).not.toContain('private')
      expect(fixture.calls()).toBe(1)
      await expect(fixture.generate('native-http-after-disconnect')).resolves.toMatchObject({ text: 'answer' })
      expect(fixture.calls()).toBe(2)
    } finally { await fixture.close() }
  })

  it('retains explicit incomplete after EOF as a known failed terminal without retry', async () => {
    const fixture = await createFixture(route, response => { head(response); response.end(JSON.stringify(route.incomplete)) })
    try {
      const failure = await fixture.generate('native-http-incomplete').catch(error => error)
      expect(failure).toMatchObject({ code: 'native_text_incomplete', textExecutionOutcome: 'failed', textDiagnostic: {
        protocol: route.protocol, stage: 'protocol', terminal: true, terminalKind: 'incomplete', httpStatus: 200, providerRequestId: 'native-http-safe',
      } })
      expect(failure.textDiagnostic.receivedBytes).toBe(Buffer.byteLength(JSON.stringify(route.incomplete)))
      expect(fixture.calls()).toBe(1)
      await expect(fixture.generate('native-http-after-incomplete')).resolves.toMatchObject({ text: 'answer' })
    } finally { await fixture.close() }
  })

  it('stops local waiting on user cancellation and permits a new explicit request', async () => {
    const fixture = await createFixture(route, response => { head(response) })
    const controller = new AbortController()
    try {
      const pending = fixture.generate('native-http-cancelled', controller.signal)
      await fixture.submitted
      controller.abort('user')
      const failure = await pending.catch(error => error)
      expect(failure).toMatchObject({ textExecutionOutcome: 'cancelled', textDiagnostic: { protocol: route.protocol, terminal: false } })
      expect(fixture.calls()).toBe(1)
      await expect(fixture.generate('native-http-after-cancel')).resolves.toMatchObject({ text: 'answer' })
      expect(fixture.calls()).toBe(2)
    } finally { await fixture.close() }
  })
})
