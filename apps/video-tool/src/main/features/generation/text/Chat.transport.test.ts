import { FetchProviderHttpClient } from '@hoodmagic/provider-adapters'
import { describe, expect, it } from 'vitest'
import {
  type CanonicalUsageReceipt,
  installCanonicalUsageReceiptWriter,
} from '../../../usage/CanonicalUsageReceiptEvents'
import { OpenAiTextProviderGateway } from './TextProviderGateway'
import { listenTextProvider } from './testSupport/LocalTextProvider'

const request = {
  runId: 'chat-local-run',
  providerId: 'fixture-profile',
  model: 'Fixture/Unlisted-New-Text',
  runtimeBinding: {
    modelConfigId: 'fixture-model',
    providerProfileId: 'fixture-profile',
    providerConnectionId: 'fixture-connection',
    adapterId: 'openai.chat-completions' as const,
    contractVersion: 1 as const,
    upstreamModel: 'Fixture/Unlisted-New-Text',
  },
  messages: [
    { role: 'system' as const, content: 'Local system input' },
    { role: 'user' as const, content: 'Local user input' },
  ],
  maxTokens: 83,
  effectiveConfiguration: {},
}
const gatewayFor = (
  baseUrl: string,
  tokenParameter: 'max_tokens' | 'max_completion_tokens' = 'max_completion_tokens',
  timeoutMs = 2_000,
) =>
  new OpenAiTextProviderGateway({
    // Same content compatibility as the production Main text client.
    httpClient: new FetchProviderHttpClient({
      compatibleContentTypes: { json: ['text/event-stream'], binary: ['application/json'] },
    }),
    timeoutMs,
    resolveBinding: async () => ({
      baseUrl,
      apiKey: 'fixture-only-key',
      accountScope: 'fixture-account',
      adapterId: 'openai.chat-completions',
      contractVersion: 1,
      capabilities: { protocol: 'chat-completions', tokenParameter, supportsTemperature: false },
    }),
  })
const frame = (payload: unknown) => `data: ${JSON.stringify(payload)}\r\n\r\n`
const visible = frame({
  model: request.model,
  choices: [{ index: 0, delta: { content: '本地文本', reasoning_content: 'private reasoning' } }],
})

describe('generic OpenAI Chat actual JSON/SSE response contracts', () => {
  it.each([
    ['json', 'max_tokens'],
    ['json', 'max_completion_tokens'],
    ['sse', 'max_tokens'],
    ['sse', 'max_completion_tokens'],
  ] as const)(
    'parses %s with exclusive %s budget using the production streaming transport',
    async (format, tokenParameter) => {
      const receipts: CanonicalUsageReceipt[] = []
      const uninstall = installCanonicalUsageReceiptWriter(async (receipt) => {
        receipts.push(receipt)
      })
      const submissions: { path: string | undefined; body: Record<string, unknown> }[] = []
      const usage = { prompt_tokens: 0, completion_tokens: 7, total_tokens: 7 }
      const local = await listenTextProvider((incoming, response, body) => {
        submissions.push({ path: incoming.url, body: JSON.parse(body) })
        response.writeHead(200, {
          'content-type': format === 'sse' ? 'text/event-stream; charset=utf-8' : 'application/json',
        })
        if (format === 'sse') {
          const bytes = Buffer.from(
            visible +
              frame({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }) +
              frame({ choices: [], usage }) +
              'data: [DONE]\r\n\r\n',
          )
          const split = bytes.indexOf(Buffer.from('本')) + 1
          response.write(bytes.subarray(0, split))
          response.end(bytes.subarray(split))
        } else {
          response.end(
            JSON.stringify({
              model: request.model,
              choices: [{ message: { content: '本地文本' }, finish_reason: 'stop' }],
              usage,
            }),
          )
        }
      })
      try {
        const result = await gatewayFor(local.baseUrl, tokenParameter).generate(request, new AbortController().signal)
        expect(result).toMatchObject({
          text: '本地文本',
          model: request.model,
          usage,
          usageCompleteness: 'complete',
          effectiveConfiguration: { tokenParameter, maxTokens: 83 },
        })
        expect(submissions).toHaveLength(1)
        expect(submissions[0]?.path).toBe('/v1/chat/completions')
        expect(submissions[0]?.body).toEqual({ model: request.model, messages: request.messages, [tokenParameter]: 83, stream: true })
        expect(receipts.flatMap((receipt) => receipt.metrics)).toMatchObject([
          { name: 'input_tokens', value: 0, evidence: { sourcePath: 'usage.prompt_tokens' } },
          { name: 'output_tokens', value: 7, evidence: { sourcePath: 'usage.completion_tokens' } },
          { name: 'total_tokens', value: 7, evidence: { sourcePath: 'usage.total_tokens' } },
        ])
        expect(JSON.stringify(result)).not.toContain('private')
      } finally {
        uninstall()
        await local.close()
      }
    },
  )

  it.each([
    ['', 'text_stream_incomplete', 'unknown'],
    ['data: broken\r\n\r\n', 'text_stream_invalid_frame', 'unknown'],
    [
      frame({ choices: [{ index: 0, delta: {}, finish_reason: 'length' }] }) + 'data: [DONE]\n\n',
      'chat_finish_incomplete',
      'failed',
    ],
    [
      frame({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] }) + 'data: [DONE]\n\n',
      'chat_finish_unsupported',
      'failed',
    ],
    [frame({ error: { message: 'private failure' } }), 'text_stream_provider_error', 'failed'],
    ['data: [DONE]\n\n' + visible, 'text_stream_trailing_data', 'unknown'],
  ] as const)('rejects non-completed SSE %# without publishing partial content', async (tail, code, outcome) => {
    let submissions = 0
    const local = await listenTextProvider((_incoming, response) => {
      submissions++
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.end(visible + tail)
    })
    try {
      await expect(gatewayFor(local.baseUrl).generate(request, new AbortController().signal)).rejects.toMatchObject({
        code,
        textExecutionOutcome: outcome,
      })
      expect(submissions).toBe(1)
    } finally {
      await local.close()
    }
  })

  it.each(['length', 'content_filter', 'tool_calls', 'future_reason'])(
    'rejects explicit JSON finish_reason=%s instead of publishing partial content',
    async (finish_reason) => {
      let submissions = 0
      const local = await listenTextProvider((_incoming, response) => {
        submissions++
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ choices: [{ message: { content: 'partial' }, finish_reason }] }))
      })
      try {
        await expect(gatewayFor(local.baseUrl).generate(request, new AbortController().signal)).rejects.toMatchObject({
          code: finish_reason === 'length' ? 'chat_finish_incomplete' : 'chat_finish_unsupported',
          textExecutionOutcome: 'failed',
        })
        expect(submissions).toBe(1)
      } finally {
        await local.close()
      }
    },
  )

  it.each(['cancel', 'timeout'] as const)(
    'bounds a buffered generic Chat SSE %s with one submission',
    async (action) => {
      let entered!: () => void
      const received = new Promise<void>((resolve) => {
        entered = resolve
      })
      let submissions = 0
      const local = await listenTextProvider((_incoming, response) => {
        submissions++
        response.writeHead(200, { 'content-type': 'text/event-stream' })
        response.write(visible)
        entered()
      })
      try {
        const controller = new AbortController()
        const result = expect(
          gatewayFor(local.baseUrl, 'max_completion_tokens', action === 'timeout' ? 300 : 2_000).generate(
            request,
            controller.signal,
          ),
        ).rejects.toMatchObject({
          code: action === 'timeout' ? 'PROVIDER_TIMEOUT' : 'CANCELED',
          textExecutionOutcome: action === 'timeout' ? 'unknown' : 'cancelled',
        })
        await received
        if (action === 'cancel') controller.abort()
        await result
        expect(submissions).toBe(1)
      } finally {
        await local.close()
      }
    },
  )
})
