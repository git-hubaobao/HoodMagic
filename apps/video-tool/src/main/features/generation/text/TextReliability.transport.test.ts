import { FetchProviderHttpClient } from '@hoodmagic/provider-adapters'
import type { ProviderHttpTimeoutPolicy } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { OpenAiTextProviderGateway } from './TextProviderGateway'
import { listenTextProvider } from './testSupport/LocalTextProvider'

const frame = (payload: unknown) => `data: ${JSON.stringify(payload)}\n\n`
const request = {
  runId: 'reliability-run',
  providerId: 'profile',
  model: 'fixture-model',
  runtimeBinding: {
    modelConfigId: 'model-config',
    providerProfileId: 'profile',
    providerConnectionId: 'connection',
    adapterId: 'openai.chat-completions' as const,
    contractVersion: 1 as const,
    upstreamModel: 'fixture-model',
  },
  messages: [{ role: 'user' as const, content: 'Return the fixture answer.' }],
  maxTokens: 16,
  effectiveConfiguration: {},
}
const gateway = (
  baseUrl: string,
  protocol: 'responses' | 'chat-completions' = 'responses',
  timeouts: Partial<ProviderHttpTimeoutPolicy> = {},
) =>
  new OpenAiTextProviderGateway({
    httpClient: new FetchProviderHttpClient({ compatibleContentTypes: { binary: ['application/json'] } }),
    timeoutMs: 2_000,
    timeouts,
    resolveBinding: async () => ({
      baseUrl,
      apiKey: 'fixture-only',
      accountScope: 'fixture',
      capabilities: {
        protocol,
        tokenParameter: protocol === 'responses' ? 'max_output_tokens' : 'max_tokens',
        supportsTemperature: false,
      },
    }),
  })
const completed = frame({
  type: 'response.completed',
  response: { status: 'completed', output_text: 'answer', usage: { input_tokens: 2, output_tokens: 1 } },
})

describe('text reliability actual HTTP regressions', () => {
  it.each([
    'response.reasoning_summary_part.added',
    'response.reasoning_summary_part.done',
    'response.reasoning_text.delta',
    'response.reasoning_text.done',
    'response.code_interpreter_call.interpreting',
    'response.code_interpreter_call.completed',
    'response.output_text.annotation.added',
  ])('accepts documented auxiliary event %s without exposing its content', async (type) => {
    let calls = 0
    const local = await listenTextProvider((_request, response) => {
      calls += 1
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.end(frame({ type, delta: 'private reasoning', part: { text: 'private reasoning' } }) + completed)
    })
    try {
      const result = await gateway(local.baseUrl).generate(request, new AbortController().signal)
      expect(result.text).toBe('answer')
      expect(JSON.stringify(result)).not.toContain('private')
      expect(calls).toBe(1)
    } finally {
      await local.close()
    }
  })

  it.each(['response.image_process_call.progressing', 'response.mcp_approval_request'])(
    'accepts Ark auxiliary %s through the real HTTP path and stops at the visible terminal',
    async type => {
      let calls = 0
      const local = await listenTextProvider((_request, response) => {
        calls += 1
        response.writeHead(200, { 'content-type': 'text/event-stream' })
        response.write(frame({
          type,
          ...(type === 'response.mcp_approval_request'
            ? { function_mcp_approval_request: {
              id: 'approval_fixture', type: 'mcp_approval_request', name: 'fixture', server_label: 'fixture',
              arguments: 'private tool arguments',
            } }
            : { item_id: 'tool_fixture', output_index: 0,
              action: { type: 'crop', result_image_url: 'https://private.example.test/result.png' },
              arguments: { private: true },
            }),
        }) + completed)
      })
      try {
        const arkRequest = { ...request, runtimeBinding: {
          ...request.runtimeBinding, adapterId: 'volcengine.ark-chat-completions' as const,
        } }
        const result = await gateway(local.baseUrl).generate(arkRequest, new AbortController().signal)
        expect(result.text).toBe('answer')
        expect(JSON.stringify(result)).not.toContain('private')
        expect(calls).toBe(1)
      } finally {
        await local.close()
      }
    },
  )

  it('finishes a valid Responses terminal while its socket stays open', async () => {
    let closed!: () => void
    const disconnected = new Promise<void>((resolve) => {
      closed = resolve
    })
    const local = await listenTextProvider((_request, response) => {
      response.on('close', closed)
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.write(completed)
    })
    try {
      await expect(gateway(local.baseUrl).generate(request, new AbortController().signal)).resolves.toMatchObject({
        text: 'answer',
      })
      await disconnected
    } finally {
      await local.close()
    }
  })

  it.each([
    ['response.incomplete', 'incomplete', 'responses_incomplete'],
    ['response.failed', 'failed', 'responses_stream_provider_error'],
  ])('ends %s without EOF as a known failure with safe terminal diagnostics', async (type, status, code) => {
    const local = await listenTextProvider((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream', 'x-request-id': 'safe-request-id' })
      response.write(
        frame({
          type,
          response: { status, incomplete_details: { reason: 'max_output_tokens' }, error: { message: 'private' } },
        }),
      )
    })
    try {
      const failure = await gateway(local.baseUrl)
        .generate(request, new AbortController().signal)
        .catch((error) => error)
      expect(failure).toMatchObject({
        code,
        textExecutionOutcome: 'failed',
        textDiagnostic: {
          stage: 'stream_terminal',
          terminal: true,
          sawResponse: true,
          protocol: 'responses',
          providerRequestId: 'safe-request-id',
        },
      })
      expect(JSON.stringify(failure)).not.toContain('private')
    } finally {
      await local.close()
    }
  })

  it('waits for the Chat usage tail and DONE, then stops without socket EOF', async () => {
    const local = await listenTextProvider((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.write(frame({ choices: [{ delta: { content: 'answer' } }] }))
      response.write(frame({ choices: [{ delta: {}, finish_reason: 'stop' }] }))
      response.write(
        frame({ choices: [], usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 } }) + 'data: [DONE]\n\n',
      )
    })
    try {
      await expect(
        gateway(local.baseUrl, 'chat-completions').generate(request, new AbortController().signal),
      ).resolves.toMatchObject({
        text: 'answer',
        usageCompleteness: 'complete',
        usage: { total_tokens: 3 },
      })
    } finally {
      await local.close()
    }
  })

  it('validates bad data already in the terminal chunk before normal read completion', async () => {
    const local = await listenTextProvider((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.write(completed + 'data: {"type":"response.output_text.delta","delta":"late"}\n\n')
    })
    try {
      await expect(gateway(local.baseUrl).generate(request, new AbortController().signal)).rejects.toMatchObject({
        code: 'responses_stream_trailing_data',
        textExecutionOutcome: 'unknown',
      })
    } finally {
      await local.close()
    }
  })

  it('keeps an unexpected EOF unknown while preserving partial-output facts', async () => {
    const local = await listenTextProvider((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream', 'x-request-id': 'eof-fixture' })
      response.end(frame({ type: 'response.output_text.delta', delta: 'private partial' }))
    })
    try {
      await expect(gateway(local.baseUrl).generate(request, new AbortController().signal)).rejects.toMatchObject({
        code: 'responses_stream_incomplete',
        textExecutionOutcome: 'unknown',
        textDiagnostic: {
          terminal: false,
          sawResponse: true,
          sawText: true,
          httpStatus: 200,
          diagnosticId: request.runId,
        },
      })
    } finally {
      await local.close()
    }
  })

  it.each([
    { type: 'response.future_critical_event', payload: 'private value', eventType: 'unknown_event', code: 'responses_stream_unknown_event' },
    { type: 'response.output_text.done', text: 'contradiction', eventType: 'response.output_text.done', code: 'responses_stream_content_mismatch' },
  ])('retains the safe event type and parse stage for $code without copying a payload', async ({ eventType, code, ...value }) => {
    const local = await listenTextProvider((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.end(frame({ type: 'response.output_text.delta', delta: 'visible fixture' }) + frame(value))
    })
    try {
      const failure = await gateway(local.baseUrl).generate(request, new AbortController().signal).catch(error => error)
      expect(failure).toMatchObject({ code, textDiagnostic: { stage: 'stream_parse', eventType, httpStatus: 200, sawText: true } })
      expect(JSON.stringify(failure)).not.toContain('private')
    } finally {
      await local.close()
    }
  })

  it('distinguishes an HTTP rejection from SSE parsing and terminal failures', async () => {
    const local = await listenTextProvider((_request, response) => {
      response.writeHead(503, { 'content-type': 'application/json', 'x-request-id': 'http-fixture' })
      response.end(JSON.stringify({ error: { message: 'private upstream body' } }))
    })
    try {
      const failure = await gateway(local.baseUrl).generate(request, new AbortController().signal).catch(error => error)
      expect(failure).toMatchObject({ code: 'http', status: 503, textExecutionOutcome: 'unknown', textDiagnostic: {
        stage: 'http_response', httpStatus: 503, terminal: false, sawResponse: true, sawText: false, providerRequestId: 'http-fixture',
      } })
      expect(failure.textDiagnostic).not.toHaveProperty('eventType')
      expect(JSON.stringify(failure)).not.toContain('private')
    } finally {
      await local.close()
    }
  })

  it.each(['first_event', 'stream_idle'] as const)('metadata does not renew the %s deadline', async stage => {
    let timer: ReturnType<typeof setInterval> | undefined
    let calls = 0
    const local = await listenTextProvider((_request, response) => {
      calls += 1
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      if (stage === 'stream_idle') response.write(frame({ type: 'response.created', response: { id: 'resp_timer' } }))
      timer = setInterval(() => response.write(frame({ type: 'response.metadata', metadata: { private: true } })), 10)
      response.once('close', () => { if (timer) clearInterval(timer) })
    })
    try {
      const failure = await gateway(local.baseUrl, 'responses', {
        responseHeadersMs: 800, firstEventMs: stage === 'first_event' ? 100 : 800,
        streamIdleMs: stage === 'stream_idle' ? 100 : 800, totalMs: 1_200,
      }).generate(request, new AbortController().signal).catch(error => error)
      expect(failure).toMatchObject({ code: 'PROVIDER_TIMEOUT', textDiagnostic: { stage, eventType: 'response.metadata', terminal: false, sawText: false } })
      expect(calls).toBe(1)
    } finally {
      if (timer) clearInterval(timer)
      await local.close()
    }
  })

  it.each(['incomplete', 'failed', 'completed'] as const)(
    'preserves an explicit %s JSON terminal on the same streaming POST',
    async (status) => {
      let calls = 0
      const local = await listenTextProvider((_request, response) => {
        calls += 1
        response.writeHead(200, { 'content-type': 'application/json', 'x-request-id': 'json-fixture' })
        response.end(
          JSON.stringify({ status, ...(status === 'failed' ? { error: { message: 'private provider detail' } } : {}) }),
        )
      })
      try {
        const failure = await gateway(local.baseUrl)
          .generate(request, new AbortController().signal)
          .catch((error) => error)
        expect(failure).toMatchObject({
          textExecutionOutcome: 'failed',
          textDiagnostic: {
            terminal: true,
            terminalKind: status,
            receivedBytes: expect.any(Number),
            httpStatus: 200,
            providerRequestId: 'json-fixture',
          },
        })
        expect(failure.textDiagnostic.receivedBytes).toBeGreaterThan(0)
        expect(JSON.stringify(failure)).not.toContain('private provider detail')
        expect(calls).toBe(1)
      } finally {
        await local.close()
      }
    },
  )

  it.each(['headers', 'stream'] as const)(
    'cancels during %s without changing it into a timeout or retry',
    async (phase) => {
      const controller = new AbortController()
      let entered!: () => void
      const started = new Promise<void>((resolve) => {
        entered = resolve
      })
      let calls = 0
      const local = await listenTextProvider((_request, response) => {
        calls += 1
        if (phase === 'stream') {
          response.writeHead(200, { 'content-type': 'text/event-stream' })
          response.write(frame({ type: 'response.reasoning_text.delta', delta: 'private' }))
        }
        entered()
      })
      try {
        const pending = gateway(local.baseUrl)
          .generate(request, controller.signal)
          .catch((error) => error)
        await started
        controller.abort()
        expect(await pending).toMatchObject({
          code: 'CANCELED',
          textExecutionOutcome: 'cancelled',
          textDiagnostic: { terminal: false },
        })
        expect(calls).toBe(1)
      } finally {
        await local.close()
      }
    },
  )

  it.each(['request_headers', 'first_event', 'stream_idle', 'total'] as const)(
    'bounds %s and preserves its stage without resubmitting',
    async (stage) => {
      let calls = 0
      let heartbeat: ReturnType<typeof setInterval> | undefined
      const local = await listenTextProvider((_request, response) => {
        calls += 1
        if (stage === 'request_headers') return
        response.writeHead(200, { 'content-type': 'text/event-stream', 'x-request-id': 'timeout-fixture' })
        response.flushHeaders()
        if (stage === 'stream_idle' || stage === 'total')
          response.write(frame({ type: 'response.reasoning_text.delta', delta: 'private reasoning' }))
        if (stage === 'first_event') heartbeat = setInterval(() => response.write(': heartbeat\n\n'), 10)
        if (stage === 'total')
          heartbeat = setInterval(
            () => response.write(frame({ type: 'response.reasoning_text.delta', delta: 'private reasoning' })),
            10,
          )
        response.once('close', () => {
          if (heartbeat) clearInterval(heartbeat)
        })
      })
      const timeouts = {
        responseHeadersMs: 800,
        firstEventMs: 800,
        streamIdleMs: 800,
        totalMs: 1_200,
        ...(stage === 'request_headers' ? { responseHeadersMs: 80 } : {}),
        ...(stage === 'first_event' ? { firstEventMs: 80 } : {}),
        ...(stage === 'stream_idle' ? { streamIdleMs: 80 } : {}),
        ...(stage === 'total' ? { totalMs: 80 } : {}),
      }
      try {
        const failure = await gateway(local.baseUrl, 'responses', timeouts)
          .generate(request, new AbortController().signal)
          .catch((error) => error)
        expect(failure).toMatchObject({
          code: 'PROVIDER_TIMEOUT',
          textExecutionOutcome: 'unknown',
          textDiagnostic: { stage, terminal: false, sawResponse: stage !== 'request_headers', sawText: false },
        })
        expect(calls).toBe(1)
        expect(JSON.stringify(failure)).not.toContain('private reasoning')
      } finally {
        if (heartbeat) clearInterval(heartbeat)
        await local.close()
      }
    },
  )
})
