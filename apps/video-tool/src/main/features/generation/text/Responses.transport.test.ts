import { FetchProviderHttpClient } from '@hoodmagic/provider-adapters'
import type { ProviderHttpClient } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import {
  type CanonicalUsageReceipt,
  installCanonicalUsageReceiptWriter,
} from '../../../usage/CanonicalUsageReceiptEvents'
import { OpenAiTextProviderGateway, type OpenAiTextProviderGatewayOptions } from './TextProviderGateway'
import { jsonOnlyHttpClient, listenTextProvider as listen } from './testSupport/LocalTextProvider'

const request = {
  runId: 'responses-local-run',
  providerId: 'provider-1',
  model: 'responses-model',
  runtimeBinding: {
    modelConfigId: 'model-config-1',
    providerProfileId: 'provider-1',
    providerConnectionId: 'connection-1',
    adapterId: 'openai.chat-completions' as const,
    contractVersion: 1 as const,
    upstreamModel: 'responses-model',
  },
  messages: [
    { role: 'system' as const, content: 'You are concise.' },
    { role: 'user' as const, content: 'Write a title.' },
  ],
  maxTokens: 64,
  effectiveConfiguration: {},
}

const gatewayFor = (
  baseUrl: string,
  httpClient: ProviderHttpClient = new FetchProviderHttpClient(),
  options: Partial<Pick<OpenAiTextProviderGatewayOptions, 'timeoutMs' | 'maxResponseBytes'>> = {},
) =>
  new OpenAiTextProviderGateway({
    httpClient,
    ...options,
    resolveBinding: async () => ({
      providerProfileId: 'provider-1',
      providerConnectionId: 'connection-1',
      adapterId: 'openai.chat-completions',
      contractVersion: 1 as const,
      upstreamModel: 'responses-model',
      baseUrl,
      apiKey: 'local-fixture-key',
      accountScope: 'local-fixture',
      capabilities: {
        protocol: 'responses' as const,
        tokenParameter: 'max_output_tokens' as const,
        supportsTemperature: false,
      },
    }),
  })

describe('Responses local JSON/SSE transport', () => {
  it('completes the observed compatible Responses event order with metadata between visible text and done', async () => {
    let submissions = 0
    const text = '这是一段正常的中文生成结果，用于验证辅助事件不会中断正文。'
    const local = await listen((_incoming, response) => {
      submissions += 1
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      const events = [
        { type: 'response.created', response: { id: 'resp_metadata', status: 'in_progress' } },
        { type: 'response.in_progress', response: { id: 'resp_metadata', status: 'in_progress' } },
        { type: 'response.output_item.added', response_id: 'resp_metadata', output_index: 0 },
        { type: 'response.content_part.added', response_id: 'resp_metadata', output_index: 0, content_index: 0 },
        { type: 'response.output_text.delta', response_id: 'resp_metadata', item_id: 'message_metadata', delta: text },
        { type: 'response.metadata', response_id: 'resp_metadata', metadata: { private: 'not visible or retained' } },
        { type: 'response.output_text.done', response_id: 'resp_metadata', item_id: 'message_metadata', text },
        { type: 'response.content_part.done', response_id: 'resp_metadata' },
        { type: 'response.output_item.done', response_id: 'resp_metadata' },
        { type: 'response.completed', response: { id: 'resp_metadata', model: 'responses-model', status: 'completed', output_text: text } },
      ]
      response.end(events.map((event, sequence_number) => `data: ${JSON.stringify({ ...event, sequence_number })}\n\n`).join(''))
    })
    try {
      const result = await gatewayFor(local.baseUrl).generate(request, new AbortController().signal)
      expect(result.text).toBe(text)
      expect(JSON.stringify(result)).not.toContain('not visible or retained')
      expect(submissions).toBe(1)
    } finally {
      await local.close()
    }
  })

  it('parses a JSON result returned to the production streaming client without resubmitting', async () => {
    let submissions = 0
    const local = await listen((_incoming, response, body) => {
      submissions++
      expect(JSON.parse(body)).toMatchObject({ stream: true, max_output_tokens: 64 })
      response.writeHead(200, { 'content-type': 'application/json' })
      response.write('{"status":"completed","output_text":"JSON on stream",')
      response.end('"usage":{"input_tokens":2,"output_tokens":3,"total_tokens":5}}')
    })
    try {
      const client = new FetchProviderHttpClient({ compatibleContentTypes: { binary: ['application/json'] } })
      await expect(
        gatewayFor(local.baseUrl, client).generate(request, new AbortController().signal),
      ).resolves.toMatchObject({
        text: 'JSON on stream',
        usageCompleteness: 'complete',
        usage: { input_tokens: 2, output_tokens: 3, total_tokens: 5 },
      })
      expect(submissions).toBe(1)
    } finally {
      await local.close()
    }
  })
  it('sends a real Responses JSON request with mutually exclusive token fields', async () => {
    let submitted: Record<string, unknown> | undefined
    let submittedPath: string | undefined
    const local = await listen(async (incoming, response, body) => {
      submittedPath = incoming.url
      submitted = JSON.parse(body) as Record<string, unknown>
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(
        JSON.stringify({
          id: 'resp_local_json',
          model: 'responses-model',
          status: 'completed',
          output: [
            {
              type: 'message',
              role: 'assistant',
              content: [{ type: 'output_text', text: 'Local JSON title' }],
            },
          ],
          usage: { input_tokens: 5, output_tokens: 3, total_tokens: 8 },
        }),
      )
    })
    try {
      const result = await gatewayFor(local.baseUrl, jsonOnlyHttpClient()).generate(
        request,
        new AbortController().signal,
      )
      expect(result).toMatchObject({
        text: 'Local JSON title',
        model: 'responses-model',
        usage: { input_tokens: 5, output_tokens: 3, total_tokens: 8 },
        effectiveConfiguration: {
          protocol: 'responses',
          tokenParameter: 'max_output_tokens',
          maxTokens: 64,
        },
      })
      expect(submitted).toMatchObject({
        model: 'responses-model',
        max_output_tokens: 64,
        input: [
          { role: 'system', content: [{ type: 'input_text', text: 'You are concise.' }] },
          { role: 'user', content: [{ type: 'input_text', text: 'Write a title.' }] },
        ],
      })
      expect(submitted).not.toHaveProperty('max_tokens')
      expect(submitted).not.toHaveProperty('max_completion_tokens')
      expect(submitted).not.toHaveProperty('messages')
      expect(submittedPath).toBe('/v1/responses')
    } finally {
      await local.close()
    }
  })

  it('streams Responses deltas through the real local HTTP client and requires completion', async () => {
    const submissions: { path: string | undefined; body: Record<string, unknown> }[] = []
    const local = await listen(async (incoming, response, body) => {
      submissions.push({ path: incoming.url, body: JSON.parse(body) as Record<string, unknown> })
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.write(`data: ${JSON.stringify({ type: 'response.created', response: { status: 'in_progress' } })}\n\n`)
      response.write(`data: ${JSON.stringify({ type: 'response.output_text.delta', delta: 'Local ' })}\n\n`)
      response.write(`data: ${JSON.stringify({ type: 'response.output_text.delta', delta: 'SSE title' })}\n\n`)
      response.write(
        `data: ${JSON.stringify({
          type: 'response.completed',
          response: {
            model: 'responses-model',
            status: 'completed',
            usage: { input_tokens: 4, output_tokens: 4, total_tokens: 8 },
          },
        })}\n\n`,
      )
      response.end()
    })
    try {
      await expect(gatewayFor(local.baseUrl).generate(request, new AbortController().signal)).resolves.toMatchObject({
        text: 'Local SSE title',
        usage: { input_tokens: 4, output_tokens: 4, total_tokens: 8 },
      })
      expect(submissions).toHaveLength(1)
      expect(submissions[0]).toMatchObject({
        path: '/v1/responses',
        body: { model: request.model, stream: true, store: false, max_output_tokens: 64 },
      })
      expect(submissions[0]?.body).not.toHaveProperty('max_completion_tokens')
    } finally {
      await local.close()
    }
  })

  it.each([
    [{ status: 'incomplete', output_text: 'partial', usage: { input_tokens: 2 } }, 'responses_incomplete'],
    [{ status: 'failed', error: { message: 'private fixture error' } }, 'responses_provider_error'],
    [{ status: 'in_progress', output_text: 'partial' }, 'responses_status_unknown'],
    [{ status: 'completed', output: [] }, 'responses_no_visible_content'],
    [
      { status: 'completed', output: [{ type: 'message', content: [{ type: 'image' }] }] },
      'responses_output_unsupported',
    ],
  ])('rejects a JSON result without retrying a different protocol', async (payload, code) => {
    const paths: string[] = []
    const local = await listen((incoming, response) => {
      paths.push(incoming.url ?? '')
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify(payload))
    })
    try {
      await expect(
        gatewayFor(local.baseUrl, jsonOnlyHttpClient()).generate(request, new AbortController().signal),
      ).rejects.toMatchObject({ code })
      expect(paths).toEqual(['/v1/responses'])
    } finally {
      await local.close()
    }
  })

  it.each([400, 401, 403, 404, 422, 429, 500])(
    'returns safe HTTP %s rejection without protocol or route retries',
    async (status) => {
      const paths: string[] = []
      const local = await listen((incoming, response) => {
        paths.push(incoming.url ?? '')
        response.writeHead(status, { 'content-type': 'application/json', 'x-request-id': 'fixture-rejection' })
        response.end(JSON.stringify({ error: { message: 'private upstream detail', code: 'private-code' } }))
      })
      try {
        let failure: unknown
        try {
          await gatewayFor(local.baseUrl).generate(request, new AbortController().signal)
        } catch (error) {
          failure = error
        }
        expect(failure).toMatchObject({ code: 'http', status, requestId: 'fixture-rejection' })
        expect(String(failure)).not.toContain('private')
        expect(paths).toEqual(['/v1/responses'])
      } finally {
        await local.close()
      }
    },
  )

  it.each([
    ['', 'responses_stream_incomplete'],
    ['data: {"type":"error","message":"private fixture error"}\n\n', 'responses_stream_provider_error'],
    [
      'data: {"type":"response.failed","response":{"status":"failed","usage":{"input_tokens":2}}}\n\n',
      'responses_stream_provider_error',
    ],
    [
      'data: {"type":"response.incomplete","response":{"status":"incomplete","usage":{"output_tokens":1}}}\n\n',
      'responses_incomplete',
    ],
    [
      'data: {"type":"response.completed","response":{"status":"completed"}}\n\ndata: {"type":"response.output_text.delta","delta":"late"}\n\n',
      'responses_stream_trailing_data',
    ],
    ['data: {"type":"response.future_event"}\n\n', 'responses_stream_unknown_event'],
  ])(
    'preserves a stream failure through the real HttpClient without saving partial output or retrying',
    async (tail, code) => {
      const paths: string[] = []
      const receipts: CanonicalUsageReceipt[] = []
      const uninstall = installCanonicalUsageReceiptWriter(async (receipt) => {
        receipts.push(receipt)
      })
      const local = await listen((incoming, response) => {
        paths.push(incoming.url ?? '')
        response.writeHead(200, { 'content-type': 'text/event-stream' })
        response.write('data: {"type":"response.output_text.delta","delta":"private partial text"}\n\n')
        response.end(tail)
      })
      try {
        await expect(gatewayFor(local.baseUrl).generate(request, new AbortController().signal)).rejects.toMatchObject({
          code,
        })
        expect(paths).toEqual(['/v1/responses'])
        expect(
          receipts.flatMap((receipt) => receipt.metrics).every((metric) => metric.completeness === 'partial'),
        ).toBe(true)
        expect(JSON.stringify(receipts)).not.toContain('private')
      } finally {
        uninstall()
        await local.close()
      }
    },
  )

  it.each([
    [{ total_tokens: 7 }, { total_tokens: 7 }, ['total_tokens']],
    [
      { input_tokens: 0, output_tokens: 5, total_tokens: 5, secret: 999 },
      { input_tokens: 0, output_tokens: 5, total_tokens: 5 },
      ['input_tokens', 'output_tokens', 'total_tokens'],
    ],
    [undefined, undefined, []],
  ])(
    'normalizes only reported Responses counters and does not infer a missing total',
    async (usage, expectedUsage, names) => {
      const receipts: CanonicalUsageReceipt[] = []
      const uninstall = installCanonicalUsageReceiptWriter(async (receipt) => {
        receipts.push(receipt)
      })
      const local = await listen((_incoming, response) => {
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ status: 'completed', output_text: 'usage result', usage }))
      })
      try {
        const result = await gatewayFor(local.baseUrl, jsonOnlyHttpClient()).generate(
          request,
          new AbortController().signal,
        )
        expect(result.usage).toEqual(expectedUsage)
        expect(receipts.flatMap((receipt) => receipt.metrics).map((metric) => metric.name)).toEqual(names)
        expect(JSON.stringify(receipts)).not.toContain('secret')
      } finally {
        uninstall()
        await local.close()
      }
    },
  )

  it.each(['cancel', 'timeout'] as const)('bounds %s after partial SSE with one submission', async (action) => {
    let entered!: () => void
    const received = new Promise<void>((resolve) => {
      entered = resolve
    })
    const paths: string[] = []
    const local = await listen((incoming, response) => {
      paths.push(incoming.url ?? '')
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.write('data: {"type":"response.output_text.delta","delta":"partial"}\n\n')
      entered()
      // The fixture intentionally keeps the response open until its caller
      // cancels or the actual transport's bounded request timeout expires.
    })
    try {
      const controller = new AbortController()
      const result = expect(
        gatewayFor(local.baseUrl, new FetchProviderHttpClient(), {
          timeoutMs: action === 'timeout' ? 300 : 2_000,
        }).generate(request, controller.signal),
      ).rejects.toMatchObject({ code: action === 'timeout' ? 'PROVIDER_TIMEOUT' : 'CANCELED' })
      await received
      if (action === 'cancel') controller.abort()
      await result
      expect(paths).toEqual(['/v1/responses'])
    } finally {
      await local.close()
    }
  })
})
